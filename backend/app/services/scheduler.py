"""Background scheduler for expected-salary reminders and transfer reconciliation."""

from datetime import UTC, datetime, timedelta

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from sqlalchemy import select
import structlog

from app.core.enums import SplitItemStatus, TransactionStatus
from app.db.base import AsyncSessionLocal
from app.db.models import SplitExecutionItem, User
from app.integrations.provider_factory import get_payment_provider
from app.services.allocation import compute_next_expected_salary_date
from app.services.execution import reconcile_transfer_event
from app.services.notifications import dispatch_notification

logger = structlog.get_logger(__name__)
scheduler = AsyncIOScheduler(timezone="UTC")


async def upcoming_split_reminder_job() -> None:
    """Notify users 24h before their expected monthly salary date (Scope §6)."""
    async with AsyncSessionLocal() as session:
        users = (
            await session.execute(select(User).where(User.expected_salary_day.is_not(None), User.is_active.is_(True)))
        ).scalars().all()
        tomorrow = (datetime.now(UTC) + timedelta(days=1)).date()
        for user in users:
            if user.expected_salary_day is None:
                continue
            next_date = compute_next_expected_salary_date(user.expected_salary_day)
            if next_date == tomorrow:
                await dispatch_notification(
                    session,
                    user=user,
                    event_type="upcoming_split",
                    title="Upcoming Expected Salary Split",
                    body=(
                        f"Your expected salary date ({next_date.isoformat()}) is tomorrow. "
                        "Active split rules will run automatically once your salary arrives."
                    ),
                    dedup_key=f"upcoming-split:{user.id}:{next_date.isoformat()}",
                )
        await session.commit()


async def reconcile_pending_transfers_job() -> None:
    """Actively reconcile any pending/retrying external transfers against the payment provider (FR-28)."""
    provider = get_payment_provider()
    async with AsyncSessionLocal() as session:
        items = (
            await session.execute(
                select(SplitExecutionItem).where(
                    SplitExecutionItem.status.in_([SplitItemStatus.PENDING, SplitItemStatus.RETRYING]),
                    SplitExecutionItem.provider_transfer_ref.is_not(None),
                )
            )
        ).scalars().all()
        for item in items:
            if not item.provider_transfer_ref:
                continue
            try:
                status_res = await provider.get_transfer_status(reference=item.provider_transfer_ref)
                if status_res.status != TransactionStatus.PENDING:
                    await reconcile_transfer_event(
                        session,
                        transfer_reference=item.provider_transfer_ref,
                        new_status=status_res.status,
                        failure_reason=status_res.failure_reason,
                    )
            except Exception as exc:
                logger.warning("transfer_reconciliation_error", ref=item.provider_transfer_ref, error=str(exc))
        await session.commit()


def start_scheduler() -> None:
    """Register periodic jobs and start APScheduler safely."""
    if scheduler.running:
        return
    scheduler.add_job(upcoming_split_reminder_job, "cron", hour=8, minute=0, id="upcoming_split_reminder", replace_existing=True)
    scheduler.add_job(reconcile_pending_transfers_job, "interval", minutes=5, id="reconcile_transfers", replace_existing=True)
    scheduler.start()


def stop_scheduler() -> None:
    """Shutdown APScheduler gracefully."""
    if scheduler.running:
        scheduler.shutdown(wait=False)
