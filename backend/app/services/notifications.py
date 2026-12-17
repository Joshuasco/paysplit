"""In-app and deduplicated transactional email notifications (PRD FR-24)."""

from datetime import UTC, datetime
import html

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.enums import NotificationChannel
from app.db.models import AuditLog, Notification, NotificationPreference, User
from app.services.email import send_email

# Optional email categories the user can switch off in Notification Preferences (FR-24).
# Events not listed here (KYC results, security alerts, receipts) are governed by `email_enabled`
# alone, and `mandatory=True` notices are always sent.
_PREFERENCE_FOR_EVENT = {
    "salary_received": "salary_alerts",
    "split_executed": "split_summaries",
    "monthly_split_summary": "split_summaries",
    "upcoming_split": "split_summaries",
    "transfer_failed": "failure_alerts",
    "transfer_retrying": "failure_alerts",
    "insufficient_funds": "failure_alerts",
}


async def get_or_create_preferences(session: AsyncSession, user_id: str) -> NotificationPreference:
    """Return user's notification preferences, creating defaults if missing."""
    pref = (
        await session.execute(select(NotificationPreference).where(NotificationPreference.user_id == user_id))
    ).scalar_one_or_none()
    if pref is None:
        pref = NotificationPreference(user_id=user_id)
        session.add(pref)
        await session.flush()
    return pref


async def dispatch_notification(
    session: AsyncSession,
    *,
    user: User,
    event_type: str,
    title: str,
    body: str,
    dedup_key: str,
    mandatory: bool = False,
) -> None:
    """Persist an in-app notification and optionally send email without duplicating events."""
    in_app_key = f"inapp:{dedup_key}"
    existing = (
        await session.execute(select(Notification).where(Notification.dedup_key == in_app_key))
    ).scalar_one_or_none()
    if existing is None:
        session.add(
            Notification(
                user_id=user.id,
                channel=NotificationChannel.IN_APP,
                event_type=event_type,
                title=title,
                body=body,
                dedup_key=in_app_key,
                sent_at=datetime.now(UTC),
            )
        )

    prefs = await get_or_create_preferences(session, user.id)
    category = _PREFERENCE_FOR_EVENT.get(event_type)
    category_on = getattr(prefs, category) if category else True
    should_email = mandatory or (prefs.email_enabled and category_on)
    if should_email:
        email_key = f"email:{dedup_key}"
        existing_email = (
            await session.execute(select(Notification).where(Notification.dedup_key == email_key))
        ).scalar_one_or_none()
        if existing_email is None:
            sent = await send_email(
                to_email=user.email,
                subject=title,
                # Escape user-supplied values (names, narrations) so they cannot inject markup.
                html_body=f"<p>Hi {html.escape(user.first_name)},</p><p>{html.escape(body)}</p>",
                text_body=f"Hi {user.first_name},\n\n{body}",
            )
            session.add(
                Notification(
                    user_id=user.id,
                    channel=NotificationChannel.EMAIL,
                    event_type=event_type,
                    title=title,
                    body=body,
                    dedup_key=email_key,
                    sent_at=datetime.now(UTC) if sent else None,
                )
            )
    await session.flush()


async def notify_if_new_login(session: AsyncSession, *, user: User, ip_address: str | None) -> None:
    """Send a security alert when a user signs in from an IP not seen in their login history.

    Must be called BEFORE the current login's audit row is written. The first-ever login is not
    alerted. Never raises: a notification failure must not block authentication.
    """
    if not ip_address:
        return
    try:
        login_actions = ("user.login", "user.otp_login")
        previous = (
            await session.execute(
                select(AuditLog.ip_address).where(AuditLog.actor_id == user.id, AuditLog.action.in_(login_actions))
            )
        ).scalars().all()
        if not previous or ip_address in previous:
            return
        stamp = datetime.now(UTC)
        async with session.begin_nested():  # SAVEPOINT: a failure here cannot poison the login commit
            await dispatch_notification(
                session,
                user=user,
                event_type="security_new_login",
                title="New sign-in to your PaySplit account",
                body=(
                    f"Your account was signed in to from a new network on {stamp:%d %b %Y at %H:%M} UTC. "
                    "If this was not you, reset your password immediately."
                ),
                dedup_key=f"new-login:{user.id}:{ip_address}",
                mandatory=True,
            )
    except Exception:  # noqa: BLE001 - alerts are best-effort, never block login
        return
