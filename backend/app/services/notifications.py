"""In-app and deduplicated transactional email notifications (PRD FR-24)."""

from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.enums import NotificationChannel
from app.db.models import Notification, NotificationPreference, User
from app.services.email import send_email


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
    should_email = mandatory or prefs.email_enabled
    if should_email:
        email_key = f"email:{dedup_key}"
        existing_email = (
            await session.execute(select(Notification).where(Notification.dedup_key == email_key))
        ).scalar_one_or_none()
        if existing_email is None:
            sent = await send_email(
                to_email=user.email,
                subject=title,
                html_body=f"<p>Hi {user.first_name},</p><p>{body}</p>",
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
