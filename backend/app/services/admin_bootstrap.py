"""Create the first administrator from environment variables on server start.

Admins have no self-service sign-up (FR-29), so the first one comes from
BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD. It is created only when no admin with that
email exists yet: an existing admin (and any password they changed since) is never touched.
"""

from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
import structlog

from app.core.config import get_settings
from app.core.security import hash_password
from app.db.models import AdminUser

log = structlog.get_logger(__name__)


async def ensure_bootstrap_admin(session_factory: async_sessionmaker[AsyncSession]) -> bool:
    """Create the env-configured admin if missing. Returns True if one was created."""
    settings = get_settings()
    email = settings.bootstrap_admin_email.strip().lower()
    password = settings.bootstrap_admin_password
    if not email or not password:
        return False

    async with session_factory() as session:
        exists = (await session.execute(select(AdminUser.id).where(AdminUser.email == email))).scalar_one_or_none()
        if exists is not None:
            return False
        session.add(
            AdminUser(
                first_name=settings.bootstrap_admin_first_name.strip() or "Super",
                last_name=settings.bootstrap_admin_last_name.strip() or "Admin",
                email=email,
                password_hash=hash_password(password),
                role_label="Super Admin",
                is_active=True,
                password_updated_at=datetime.now(UTC),
            )
        )
        try:
            await session.commit()
        except IntegrityError:
            # Another worker created it at the same moment.
            await session.rollback()
            return False
    log.info("bootstrap_admin_created", email=email)
    return True
