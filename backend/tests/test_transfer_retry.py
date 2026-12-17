"""FR-28: transfers are reconciled before any retry and can never pay a beneficiary twice."""

from collections.abc import AsyncIterator

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.enums import (
    AllocationMethod,
    BeneficiaryCategory,
    DestinationType,
    KycStatus,
    LedgerAccountType,
    SplitItemStatus,
    SplitRuleStatus,
    TransactionStatus,
)
from app.db.base import Base
from app.db.models import Beneficiary, SplitExecutionItem, SplitRule, User
from app.integrations.base import PaymentProvider, TransferResult
from app.integrations.monnify import MonnifyApiError
from app.services.execution import (
    MAX_TRANSFER_RESUBMISSIONS,
    reconcile_or_retry_transfer,
    record_salary_pay_in,
)
from app.services.ledger import get_account_balance_minor, get_or_create_ledger_account

SALARY = 100_000_00
TRANSFER = 30_000_00


class ScriptedProvider(PaymentProvider):
    """Fake payment rail whose transfer/status behaviour is scripted per test."""

    provider_name = "scripted"

    def __init__(self, *, transfer: list, status: list) -> None:
        self.transfer_script = list(transfer)
        self.status_script = list(status)
        self.transfer_calls: list[tuple[str, str]] = []

    async def _next(self, script: list, reference: str, amount: int = 0) -> TransferResult:
        outcome = script.pop(0) if script else TransactionStatus.PENDING
        if isinstance(outcome, Exception):
            raise outcome
        return TransferResult(provider_reference=reference, status=outcome, amount_minor=amount, fee_minor=0)

    async def initiate_transfer(self, *, reference: str, idempotency_key: str, amount_minor: int, **_kw) -> TransferResult:
        self.transfer_calls.append((reference, idempotency_key))
        return await self._next(self.transfer_script, reference, amount_minor)

    async def get_transfer_status(self, *, reference: str) -> TransferResult:
        return await self._next(self.status_script, reference)

    async def provision_virtual_account(self, **_kw):  # pragma: no cover - unused
        raise NotImplementedError

    async def list_banks(self):  # pragma: no cover - unused
        return []

    async def resolve_bank_account(self, **_kw):  # pragma: no cover - unused
        raise NotImplementedError

    def verify_webhook_signature(self, raw_body: bytes, signature_header: str) -> bool:  # pragma: no cover
        return False


def _err(code: int) -> MonnifyApiError:
    return MonnifyApiError(code, str(code), f"HTTP {code}")


@pytest_asyncio.fixture
async def session(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[AsyncSession]:
    async def _no_email(**_kw) -> bool:
        return True

    monkeypatch.setattr("app.services.notifications.send_email", _no_email)
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with async_sessionmaker(engine, expire_on_commit=False)() as s:
        yield s
    await engine.dispose()


async def _setup(session: AsyncSession) -> User:
    user = User(first_name="Ada", last_name="Obi", email="ada@example.com", email_verified=True, kyc_status=KycStatus.APPROVED)
    session.add(user)
    await session.flush()
    ben = Beneficiary(
        user_id=user.id, name="Mum", category=BeneficiaryCategory.FAMILY, bank_code="058",
        bank_name="GTBank", account_number="0123456789", account_name="MUM OBI",
    )
    session.add(ben)
    await session.flush()
    session.add(SplitRule(
        user_id=user.id, name="Mum allowance", destination_type=DestinationType.BENEFICIARY,
        beneficiary_id=ben.id, allocation_method=AllocationMethod.FIXED, allocation_value=TRANSFER,
        priority=1, status=SplitRuleStatus.ACTIVE,
    ))
    await session.flush()
    return user


async def _salary_balance(session: AsyncSession, user: User) -> int:
    acct = await get_or_create_ledger_account(
        session, account_type=LedgerAccountType.USER_SALARY_COLLECTION, currency="NGN", name="x", user_id=user.id
    )
    return await get_account_balance_minor(session, acct.id)


async def _item(session: AsyncSession) -> SplitExecutionItem:
    return (await session.execute(select(SplitExecutionItem))).scalar_one()


@pytest.mark.asyncio
async def test_definite_rejection_reverses_funds(session: AsyncSession) -> None:
    user = await _setup(session)
    provider = ScriptedProvider(transfer=[_err(400)], status=[])
    await record_salary_pay_in(session, user=user, amount_minor=SALARY, currency="NGN", provider_reference="SAL-1", payment_provider=provider)
    item = await _item(session)
    assert item.status == SplitItemStatus.FAILED
    assert await _salary_balance(session, user) == SALARY  # nothing lost or created


@pytest.mark.asyncio
async def test_uncertain_then_not_found_resubmits_with_same_reference(session: AsyncSession) -> None:
    user = await _setup(session)
    provider = ScriptedProvider(transfer=[_err(503), TransactionStatus.SUCCESS], status=[_err(404)])
    await record_salary_pay_in(session, user=user, amount_minor=SALARY, currency="NGN", provider_reference="SAL-2", payment_provider=provider)
    item = await _item(session)
    assert item.status == SplitItemStatus.RETRYING
    assert await _salary_balance(session, user) == SALARY - TRANSFER  # committed in clearing, not double-spendable

    await reconcile_or_retry_transfer(session, item=item, provider=provider)
    assert item.status == SplitItemStatus.SUCCESS
    assert item.retry_count == 1
    # Same reference AND idempotency key on the re-submission: the rail can dedupe it.
    assert provider.transfer_calls[0] == provider.transfer_calls[1]
    assert await _salary_balance(session, user) == SALARY - TRANSFER


@pytest.mark.asyncio
async def test_provider_unreachable_never_resubmits(session: AsyncSession) -> None:
    user = await _setup(session)
    provider = ScriptedProvider(transfer=[_err(504)], status=[_err(503), TransactionStatus.SUCCESS])
    await record_salary_pay_in(session, user=user, amount_minor=SALARY, currency="NGN", provider_reference="SAL-3", payment_provider=provider)
    item = await _item(session)

    await reconcile_or_retry_transfer(session, item=item, provider=provider)  # status check fails -> wait
    assert item.status == SplitItemStatus.RETRYING
    assert len(provider.transfer_calls) == 1  # no blind retry

    await reconcile_or_retry_transfer(session, item=item, provider=provider)  # provider says it settled
    assert item.status == SplitItemStatus.SUCCESS
    assert len(provider.transfer_calls) == 1


@pytest.mark.asyncio
async def test_retry_cap_fails_and_returns_funds(session: AsyncSession) -> None:
    user = await _setup(session)
    attempts = MAX_TRANSFER_RESUBMISSIONS
    provider = ScriptedProvider(
        transfer=[_err(503)] * (attempts + 1),
        status=[_err(404)] * (attempts + 1),
    )
    await record_salary_pay_in(session, user=user, amount_minor=SALARY, currency="NGN", provider_reference="SAL-4", payment_provider=provider)
    item = await _item(session)
    for _ in range(attempts + 1):
        await reconcile_or_retry_transfer(session, item=item, provider=provider)
    assert item.status == SplitItemStatus.FAILED
    assert item.retry_count == attempts
    assert await _salary_balance(session, user) == SALARY
