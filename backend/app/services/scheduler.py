"""Background jobs: pay-cycle reminders, provider reconciliation (missed runs), transfer retries,
and the monthly split summary (Scope §5 "Scheduling", §6 notifications; PRD FR-08, FR-24, FR-28).

Every job takes a Postgres transaction-scoped advisory lock first, so running several API
instances never executes the same job twice concurrently.
"""

from collections.abc import Awaitable, Callable
from datetime import UTC, date, datetime, timedelta
import zlib

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from sqlalchemy import case, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
import structlog

from app.core.config import get_settings
from app.core.enums import (
    KycStatus,
    SplitExecutionStatus,
    SplitExecutionTrigger,
    SplitItemStatus,
    TransactionStatus,
    TransactionType,
    VirtualAccountStatus,
)
from app.core.timeutils import pay_cycle_key, scheduler_zone
from app.db.base import AsyncSessionLocal
from app.db.models import LedgerTransaction, SalaryAccount, SplitExecution, SplitExecutionItem, User
from app.integrations.base import PaymentProvider
from app.integrations.provider_factory import get_payment_provider
from app.services.allocation import compute_next_expected_salary_date
from app.services.execution import reconcile_or_retry_transfer, record_salary_pay_in
from app.services.notifications import dispatch_notification

logger = structlog.get_logger(__name__)
scheduler = AsyncIOScheduler(timezone=get_settings().scheduler_timezone)


async def acquire_job_lock(session: AsyncSession, job_name: str) -> bool:
    """Try to take a Postgres advisory lock for this job, released automatically at commit.

    Returns False if another instance holds it. SQLite (tests and local dev) has a single
    writer, so it always returns True there.
    """
    if session.bind is None or session.bind.dialect.name != "postgresql":
        return True
    key = zlib.crc32(f"paysplit-job:{job_name}".encode())
    return bool((await session.execute(text("SELECT pg_try_advisory_xact_lock(:k)"), {"k": key})).scalar())


async def upcoming_split_reminder_job() -> None:
    """Notify users the day before their expected monthly salary date (Scope §6 "upcoming scheduled split")."""
    async with AsyncSessionLocal() as session:
        if not await acquire_job_lock(session, "upcoming_split_reminder"):
            return
        today_local = datetime.now(scheduler_zone()).date()
        tomorrow = today_local + timedelta(days=1)
        users = (
            await session.execute(select(User).where(User.expected_salary_day.is_not(None), User.is_active.is_(True)))
        ).scalars().all()
        for user in users:
            if user.expected_salary_day is None:
                continue
            next_date = compute_next_expected_salary_date(user.expected_salary_day, reference_date=today_local)
            if next_date == tomorrow:
                await dispatch_notification(
                    session,
                    user=user,
                    event_type="upcoming_split",
                    title="Upcoming Expected Salary Split",
                    body=(
                        f"Your expected salary date ({next_date.isoformat()}) is tomorrow. "
                        "Active split rules will run automatically once your salary is confirmed."
                    ),
                    dedup_key=f"upcoming-split:{user.id}:{next_date.isoformat()}",
                )
        await session.commit()


async def reconcile_pending_transfers_job(provider: PaymentProvider | None = None) -> None:
    """Reconcile pending/retrying beneficiary transfers with the provider before any retry (FR-28)."""
    provider = provider or get_payment_provider()
    async with AsyncSessionLocal() as session:
        if not await acquire_job_lock(session, "reconcile_transfers"):
            return
        items = (
            await session.execute(
                select(SplitExecutionItem).where(
                    SplitExecutionItem.status.in_([SplitItemStatus.PENDING, SplitItemStatus.RETRYING]),
                    SplitExecutionItem.provider_transfer_ref.is_not(None),
                )
            )
        ).scalars().all()
        for item in items:
            try:
                await reconcile_or_retry_transfer(session, item=item, provider=provider)
            except Exception as exc:  # noqa: BLE001
                logger.warning("transfer_reconciliation_error", ref=item.provider_transfer_ref, error=str(exc))
        await session.commit()


async def sweep_missed_salary_credits(session: AsyncSession, provider: PaymentProvider) -> int:
    """Missed-run handling: record and split confirmed pay-ins whose webhook never arrived.

    Compares each active salary account with the provider's record of truth. A paid collection
    without a matching ledger transaction goes through the SAME idempotent path as the webhook
    (`record_salary_pay_in`, keyed on the payment reference), so it can never be counted or split
    twice, even if the late webhook arrives afterwards. Returns the number of credits recovered.
    """
    recovered = 0
    accounts = (
        await session.execute(
            select(SalaryAccount).where(SalaryAccount.status == VirtualAccountStatus.ACTIVE)
        )
    ).scalars().all()
    for account in accounts:
        try:
            collections = await provider.list_recent_collections(account_reference=account.provider_reference)
        except Exception as exc:  # noqa: BLE001
            logger.warning("collections_sweep_provider_error", account=account.provider_reference, error=str(exc))
            continue
        if not collections:
            continue
        user = await session.get(User, account.user_id)
        if user is None or user.kyc_status != KycStatus.APPROVED:
            continue
        for record in collections:
            if record.amount_minor <= 0:
                continue
            known = (
                await session.execute(
                    select(LedgerTransaction.id).where(LedgerTransaction.reference == record.payment_reference)
                )
            ).scalar_one_or_none()
            if known is not None:
                continue
            logger.warning("missed_salary_credit_recovered", reference=record.payment_reference, user_id=user.id)
            await record_salary_pay_in(
                session,
                user=user,
                amount_minor=record.amount_minor,
                currency=record.currency,
                provider_reference=record.payment_reference,
                sender_name=record.sender_name,
                trigger_type=SplitExecutionTrigger.AUTOMATIC,
                pay_cycle_key=pay_cycle_key(),
                payment_provider=provider,
            )
            recovered += 1
    return recovered


async def reconcile_collections_job(provider: PaymentProvider | None = None) -> None:
    """Scheduled wrapper for the missed-salary sweep."""
    provider = provider or get_payment_provider()
    async with AsyncSessionLocal() as session:
        if not await acquire_job_lock(session, "reconcile_collections"):
            return
        await sweep_missed_salary_credits(session, provider)
        await session.commit()


def _previous_month_bounds(today: date) -> tuple[datetime, datetime, str]:
    zone = scheduler_zone()
    first_this = datetime(today.year, today.month, 1, tzinfo=zone)
    last_prev = first_this - timedelta(days=1)
    first_prev = datetime(last_prev.year, last_prev.month, 1, tzinfo=zone)
    return first_prev.astimezone(UTC), first_this.astimezone(UTC), first_prev.strftime("%B %Y")


async def send_monthly_split_summaries(session: AsyncSession, today: date | None = None) -> int:
    """Send each user a summary of last month's split executions (Scope §6, PRD FR-24)."""
    today = today or datetime.now(scheduler_zone()).date()
    start, end, label = _previous_month_bounds(today)
    rows = (
        await session.execute(
            select(
                SplitExecution.user_id,
                func.count(SplitExecution.id),
                func.coalesce(func.sum(SplitExecution.total_allocated_wallets_minor), 0),
                func.coalesce(func.sum(SplitExecution.total_transferred_beneficiaries_minor), 0),
                func.sum(case((SplitExecution.status != SplitExecutionStatus.SUCCESSFUL, 1), else_=0)),
            )
            .where(SplitExecution.created_at >= start, SplitExecution.created_at < end)
            .group_by(SplitExecution.user_id)
        )
    ).all()
    sent = 0
    for user_id, runs, to_wallets, to_beneficiaries, not_successful in rows:
        user = await session.get(User, user_id)
        if user is None or not user.is_active:
            continue
        salary_received = int(
            (
                await session.execute(
                    select(func.coalesce(func.sum(LedgerTransaction.amount_minor), 0)).where(
                        LedgerTransaction.user_id == user_id,
                        LedgerTransaction.tx_type == TransactionType.SALARY_RECEIVED,
                        LedgerTransaction.status == TransactionStatus.SUCCESS,
                        LedgerTransaction.created_at >= start,
                        LedgerTransaction.created_at < end,
                    )
                )
            ).scalar_one()
        )
        cur = user.default_currency
        body = (
            f"Your PaySplit summary for {label}: salary received {cur} {salary_received / 100:,.2f}; "
            f"{runs} split run(s); {cur} {int(to_wallets) / 100:,.2f} allocated to Wallets and "
            f"{cur} {int(to_beneficiaries) / 100:,.2f} transferred to Beneficiaries."
        )
        if not_successful:
            body += f" {int(not_successful)} run(s) were partially completed, failed or are pending. Open Split History for details."
        await dispatch_notification(
            session,
            user=user,
            event_type="monthly_split_summary",
            title=f"Your {label} Split Summary",
            body=body,
            dedup_key=f"monthly-summary:{user.id}:{start.date().isoformat()}",
        )
        sent += 1
    return sent


async def monthly_split_summary_job() -> None:
    """Scheduled wrapper: 1st of each month, operating timezone."""
    async with AsyncSessionLocal() as session:
        if not await acquire_job_lock(session, "monthly_split_summary"):
            return
        await send_monthly_split_summaries(session)
        await session.commit()


def _add(job: Callable[[], Awaitable[None]], trigger: str, job_id: str, **kwargs) -> None:
    scheduler.add_job(job, trigger, id=job_id, replace_existing=True, coalesce=True, max_instances=1, **kwargs)


def start_scheduler() -> None:
    """Register periodic jobs and start APScheduler safely."""
    if scheduler.running:
        return
    _add(upcoming_split_reminder_job, "cron", "upcoming_split_reminder", hour=8, minute=0)
    _add(reconcile_pending_transfers_job, "interval", "reconcile_transfers", minutes=5)
    _add(reconcile_collections_job, "interval", "reconcile_collections", minutes=15)
    _add(monthly_split_summary_job, "cron", "monthly_split_summary", day=1, hour=9, minute=0)
    scheduler.start()


def stop_scheduler() -> None:
    """Shutdown APScheduler gracefully."""
    if scheduler.running:
        scheduler.shutdown(wait=False)
