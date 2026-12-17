"""Scheduler reconciliation, monthly summary, notification preferences, security alerts and rate limits."""

from collections.abc import AsyncIterator
from datetime import UTC, date, datetime

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.enums import (
    KycStatus,
    NotificationChannel,
    SplitExecutionStatus,
    SplitExecutionTrigger,
    TransactionType,
    VirtualAccountStatus,
)
from app.core.rate_limit import limiter
from app.db.base import Base, get_db
from app.db.models import (
    AuditLog,
    LedgerTransaction,
    Notification,
    NotificationPreference,
    SalaryAccount,
    SplitExecution,
    User,
)
from app.integrations.base import CollectionRecord, PaymentProvider
from app.main import app
from app.services.execution import record_salary_pay_in
from app.services.notifications import dispatch_notification, notify_if_new_login
from app.services.scheduler import send_monthly_split_summaries, sweep_missed_salary_credits

SENT: list[dict] = []


class CollectionsProvider(PaymentProvider):
    provider_name = "collections"

    def __init__(self, records: list[CollectionRecord]) -> None:
        self.records = records

    async def list_recent_collections(self, *, account_reference: str) -> list[CollectionRecord]:
        return self.records

    async def initiate_transfer(self, **_kw):  # pragma: no cover - no beneficiary rules here
        raise AssertionError("no transfers expected")

    async def get_transfer_status(self, **_kw):  # pragma: no cover
        raise AssertionError

    async def provision_virtual_account(self, **_kw):  # pragma: no cover
        raise NotImplementedError

    async def list_banks(self):  # pragma: no cover
        return []

    async def resolve_bank_account(self, **_kw):  # pragma: no cover
        raise NotImplementedError

    def verify_webhook_signature(self, raw_body: bytes, signature_header: str) -> bool:  # pragma: no cover
        return False


@pytest_asyncio.fixture
async def session(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[AsyncSession]:
    SENT.clear()

    async def _capture(**kw) -> bool:
        SENT.append(kw)
        return True

    monkeypatch.setattr("app.services.notifications.send_email", _capture)
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    async with async_sessionmaker(engine, expire_on_commit=False)() as s:
        yield s
    await engine.dispose()


async def _user(session: AsyncSession, **kw) -> User:
    user = User(first_name="Ada", last_name="Obi", email="ada@example.com", email_verified=True,
                kyc_status=KycStatus.APPROVED, **kw)
    session.add(user)
    await session.flush()
    return user


@pytest.mark.asyncio
async def test_missed_webhook_credit_is_recovered_once_and_late_webhook_is_idempotent(session: AsyncSession) -> None:
    user = await _user(session)
    session.add(SalaryAccount(user_id=user.id, provider_name="monnify", provider_reference="va-1",
                              account_number="9000000001", status=VirtualAccountStatus.ACTIVE))
    await session.flush()
    record = CollectionRecord(payment_reference="MNFY-PAY-1", amount_minor=50_000_00, currency="NGN", sender_name="Acme")
    provider = CollectionsProvider([record])

    assert await sweep_missed_salary_credits(session, provider) == 1
    assert await sweep_missed_salary_credits(session, provider) == 0  # already recorded

    # The late webhook for the same payment goes through the same idempotent path: no duplicate.
    await record_salary_pay_in(session, user=user, amount_minor=record.amount_minor, currency="NGN",
                               provider_reference=record.payment_reference, payment_provider=provider)
    salary_txs = (await session.execute(
        select(func.count()).select_from(LedgerTransaction).where(LedgerTransaction.tx_type == TransactionType.SALARY_RECEIVED)
    )).scalar_one()
    executions = (await session.execute(select(func.count()).select_from(SplitExecution))).scalar_one()
    assert salary_txs == 1
    assert executions == 1


@pytest.mark.asyncio
async def test_monthly_summary_sent_once_per_user_per_month(session: AsyncSession) -> None:
    user = await _user(session)
    session.add(SplitExecution(
        user_id=user.id, reference="SPLIT-1", source_payment_ref="SAL-1", trigger_type=SplitExecutionTrigger.AUTOMATIC,
        salary_amount_minor=100_000_00, total_allocated_wallets_minor=20_000_00,
        total_transferred_beneficiaries_minor=30_000_00, remaining_salary_minor=50_000_00,
        status=SplitExecutionStatus.PARTIALLY_COMPLETED, created_at=datetime(2026, 11, 26, 10, tzinfo=UTC),
    ))
    await session.flush()

    assert await send_monthly_split_summaries(session, today=date(2026, 12, 1)) == 1
    await send_monthly_split_summaries(session, today=date(2026, 12, 1))  # re-run (e.g. restart)
    summaries = (await session.execute(
        select(Notification).where(Notification.event_type == "monthly_split_summary")
    )).scalars().all()
    assert {n.channel for n in summaries} == {NotificationChannel.IN_APP, NotificationChannel.EMAIL}
    assert len(summaries) == 2  # one in-app + one email, not duplicated
    assert "November 2026" in summaries[0].title
    assert "partially completed" in summaries[0].body


@pytest.mark.asyncio
async def test_optional_category_preference_suppresses_email_but_not_mandatory(session: AsyncSession) -> None:
    user = await _user(session)
    session.add(NotificationPreference(user_id=user.id, salary_alerts=False))
    await session.flush()
    await dispatch_notification(session, user=user, event_type="salary_received", title="t", body="b", dedup_key="k1")
    assert SENT == []
    await dispatch_notification(session, user=user, event_type="kyc_approved", title="t", body="b", dedup_key="k2", mandatory=True)
    assert len(SENT) == 1


@pytest.mark.asyncio
async def test_email_html_is_escaped(session: AsyncSession) -> None:
    user = await _user(session)
    await dispatch_notification(session, user=user, event_type="x", title="t", body="to <script>x</script>", dedup_key="k3")
    assert "<script>" not in SENT[0]["html_body"]


@pytest.mark.asyncio
async def test_new_login_alert_only_for_unseen_ip(session: AsyncSession) -> None:
    user = await _user(session)
    await notify_if_new_login(session, user=user, ip_address="1.1.1.1")  # first ever login: no alert
    session.add(AuditLog(actor_id=user.id, actor_role="customer", action="user.login", resource_type="user", ip_address="1.1.1.1"))
    await session.flush()
    await notify_if_new_login(session, user=user, ip_address="1.1.1.1")  # known IP: no alert
    assert SENT == []
    await notify_if_new_login(session, user=user, ip_address="2.2.2.2")  # new IP: alert
    assert len(SENT) == 1 and "New sign-in" in SENT[0]["subject"]


@pytest.mark.asyncio
async def test_otp_send_endpoints_are_rate_limited(session: AsyncSession) -> None:
    async def _db() -> AsyncIterator[AsyncSession]:
        yield session  # isolated in-memory DB: never touches the real database

    limiter.reset()
    app.dependency_overrides[get_db] = _db
    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            codes = [
                (await client.post("/api/v1/auth/resend-otp", json={"email": "nobody@example.com"})).status_code
                for _ in range(6)
            ]
        assert all(code != 429 for code in codes[:5])
        assert codes[5] == 429
    finally:
        app.dependency_overrides.pop(get_db, None)
        limiter.reset()
