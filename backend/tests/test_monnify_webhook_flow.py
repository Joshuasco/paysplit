"""Monnify bank-simulator credit -> signed webhook -> salary + split; admin test pay-in linking (FR-07, FR-18, FR-32)."""

from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
import hashlib
import hmac
import json

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.core.enums import (
    AllocationMethod,
    DestinationType,
    KycStatus,
    SplitRuleStatus,
    TransactionType,
    VirtualAccountStatus,
    WalletCategory,
)
from app.db.base import Base, get_db
from app.db.models import AdminPayInRequest, AdminUser, LedgerTransaction, SalaryAccount, SplitExecution, SplitRule, User, Wallet
from app.main import app

SECRET = "test-monnify-client-secret"


def _simulator_event(account_reference: str, payment_ref: str, amount_naira: float) -> dict:
    """Shape of Monnify's SUCCESSFUL_TRANSACTION webhook for a reserved-account credit."""
    return {
        "eventType": "SUCCESSFUL_TRANSACTION",
        "eventData": {
            "product": {"reference": account_reference, "type": "RESERVED_ACCOUNT"},
            "transactionReference": payment_ref,
            "paymentReference": payment_ref,
            "paidOn": "2026-12-17 12:00:00.0",
            "paymentDescription": "Salary",
            "metaData": {},
            "paymentSourceInformation": [
                {"bankCode": "", "amountPaid": amount_naira, "accountName": "Talent Nation Payroll", "accountNumber": "0065432190"}
            ],
            "destinationAccountInformation": {"bankCode": "035", "bankName": "Wema bank", "accountNumber": "9012345678"},
            "amountPaid": amount_naira,
            "totalPayable": amount_naira,
            "paymentMethod": "ACCOUNT_TRANSFER",
            "currency": "NGN",
            "settlementAmount": str(amount_naira - 10),
            "paymentStatus": "PAID",
            "customer": {"name": "Ada Obi", "email": "ada@example.com"},
        },
    }


@pytest_asyncio.fixture
async def env(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[tuple[httpx.AsyncClient, async_sessionmaker, User, AdminUser]]:
    settings = get_settings()
    monkeypatch.setattr(settings, "payment_provider", "monnify")
    monkeypatch.setattr(settings, "monnify_secret_key", SECRET)

    async def _no_email(**_kw) -> bool:
        return True

    monkeypatch.setattr("app.services.notifications.send_email", _no_email)
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)

    async with factory() as s:
        user = User(first_name="Ada", last_name="Obi", email="ada@example.com", email_verified=True, kyc_status=KycStatus.APPROVED)
        admin = AdminUser(first_name="Mia", last_name="Admin", email="mia@paysplit.ng", password_hash="x")
        s.add_all([user, admin])
        await s.flush()
        s.add(SalaryAccount(user_id=user.id, provider_name="monnify", provider_reference=f"paysplit-va-{user.id}",
                            account_number="9012345678", status=VirtualAccountStatus.ACTIVE))
        wallet = Wallet(user_id=user.id, name="Savings", category=WalletCategory.SAVINGS)
        s.add(wallet)
        await s.flush()
        s.add(SplitRule(user_id=user.id, name="Save 10%", destination_type=DestinationType.WALLET, wallet_id=wallet.id,
                        allocation_method=AllocationMethod.PERCENTAGE, allocation_value=1000, priority=1,
                        status=SplitRuleStatus.ACTIVE))
        await s.commit()

    async def _db() -> AsyncIterator[AsyncSession]:
        async with factory() as s:
            yield s

    app.dependency_overrides[get_db] = _db
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        yield client, factory, user, admin
    app.dependency_overrides.pop(get_db, None)
    await engine.dispose()


async def _post(client: httpx.AsyncClient, event: dict, *, sign: bool = True) -> httpx.Response:
    raw = json.dumps(event).encode()
    sig = hmac.new(SECRET.encode(), raw, hashlib.sha512).hexdigest() if sign else "bad"
    return await client.post("/api/v1/webhooks/monnify", content=raw,
                             headers={"monnify-signature": sig, "Content-Type": "application/json"})


@pytest.mark.asyncio
async def test_simulator_credit_records_salary_and_splits_once(env) -> None:
    client, factory, user, _admin = env
    event = _simulator_event(f"paysplit-va-{user.id}", "MNFY|20|20261217120000|000123", 500_000.00)

    assert (await _post(client, event, sign=False)).status_code == 400  # unsigned/forged rejected
    assert (await _post(client, event)).status_code == 200
    replay = await _post(client, event)  # Monnify retries deliveries
    assert replay.json().get("duplicate") is True

    async with factory() as s:
        salary = (await s.execute(select(LedgerTransaction).where(LedgerTransaction.tx_type == TransactionType.SALARY_RECEIVED))).scalars().all()
        assert len(salary) == 1
        assert salary[0].amount_minor == 50_000_000
        assert salary[0].source_label == "Talent Nation Payroll"  # payer, not the account owner
        execs = (await s.execute(select(SplitExecution))).scalars().all()
        assert len(execs) == 1 and execs[0].trigger_type.value == "automatic"
        assert execs[0].total_allocated_wallets_minor == 5_000_000


@pytest.mark.asyncio
async def test_open_admin_request_is_confirmed_by_the_simulator_webhook(env) -> None:
    client, factory, user, admin = env
    async with factory() as s:
        sa = (await s.execute(select(SalaryAccount))).scalar_one()
        req = AdminPayInRequest(admin_id=admin.id, user_id=user.id, salary_account_id=sa.id, expected_amount_minor=30_000_000,
                                expires_at=datetime.now(UTC) + timedelta(hours=1))
        s.add(req)
        await s.commit()
        req_id = req.id

    event = _simulator_event(f"paysplit-va-{user.id}", "MNFY|20|20261217130000|000456", 300_000.00)
    assert (await _post(client, event)).status_code == 200

    async with factory() as s:
        req = await s.get(AdminPayInRequest, req_id)
        assert req.status == "confirmed"
        assert req.received_amount_minor == 30_000_000
        execution = await s.get(SplitExecution, req.split_execution_id)
        assert execution.trigger_type.value == "admin_test"
        assert execution.initiated_by_admin_id == admin.id
        # Must fit split_executions.pay_cycle_key VARCHAR(32); SQLite would not enforce it.
        assert len(execution.pay_cycle_key) <= SplitExecution.__table__.c.pay_cycle_key.type.length
        tx = (await s.execute(select(LedgerTransaction).where(LedgerTransaction.reference == req.provider_payment_reference))).scalar_one()
        assert tx.metadata_json["admin_test"] is True  # D10: never shown as a live salary
        assert tx.category_label == "Salary (Test pay-in)"

    # A later ordinary salary in the same month is not swallowed by the (closed) admin request.
    event2 = _simulator_event(f"paysplit-va-{user.id}", "MNFY|20|20261217140000|000789", 100_000.00)
    assert (await _post(client, event2)).status_code == 200
    async with factory() as s:
        n = (await s.execute(select(func.count()).select_from(SplitExecution))).scalar_one()
        assert n == 2
