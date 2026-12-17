"""Shared authentication OTP and refresh-token helpers."""

from datetime import UTC, datetime, timedelta
import hashlib
import secrets

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.enums import UserRole
from app.core.security import create_access_token
from app.db.models import EmailVerification, RefreshToken


def sha256_hex(value: str) -> str:
    """Return SHA-256 hex digest for storing OTPs and refresh tokens without plaintext."""
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def generate_otp_code() -> str:
    """Generate a cryptographically random 6-digit numeric OTP code."""
    return f"{secrets.randbelow(1_000_000):06d}"


async def issue_otp(
    session: AsyncSession,
    *,
    email: str,
    purpose: str,
    user_id: str | None = None,
    admin_user_id: str | None = None,
    ttl_minutes: int = 10,
) -> str:
    """Create and persist a hashed 6-digit OTP code."""
    code = generate_otp_code()
    session.add(
        EmailVerification(
            user_id=user_id,
            admin_user_id=admin_user_id,
            email=email.lower(),
            purpose=purpose,
            code_hash=sha256_hex(code),
            expires_at=datetime.now(UTC) + timedelta(minutes=ttl_minutes),
        )
    )
    await session.flush()
    return code


async def verify_latest_otp(
    session: AsyncSession,
    *,
    email: str,
    purpose: str,
    code: str,
    max_attempts: int = 5,
) -> EmailVerification | None:
    """Validate the latest unexpired, unused OTP for `(email, purpose)`."""
    stmt = (
        select(EmailVerification)
        .where(
            EmailVerification.email == email.lower(),
            EmailVerification.purpose == purpose,
            EmailVerification.verified_at.is_(None),
        )
        .order_by(EmailVerification.created_at.desc())
        .limit(1)
    )
    record = (await session.execute(stmt)).scalar_one_or_none()
    if record is None:
        return None
    expires_at = record.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    if expires_at < datetime.now(UTC) or record.attempts >= max_attempts:
        return None

    record.attempts += 1
    if not secrets.compare_digest(record.code_hash, sha256_hex(code)):
        await session.flush()
        return None

    record.verified_at = datetime.now(UTC)
    await session.flush()
    return record


async def issue_token_pair(
    session: AsyncSession,
    *,
    subject_id: str,
    role: UserRole,
    remember_me: bool = False,
) -> tuple[str, str]:
    """Issue a JWT access token and persist a rotating refresh token."""
    settings = get_settings()
    access_token = create_access_token(subject=subject_id, role=role)
    raw_refresh = secrets.token_urlsafe(48)
    ttl_days = settings.jwt_refresh_token_expire_days if remember_me else 7
    session.add(
        RefreshToken(
            subject_id=subject_id,
            role=role,
            token_hash=sha256_hex(raw_refresh),
            expires_at=datetime.now(UTC) + timedelta(days=ttl_days),
        )
    )
    await session.flush()
    return access_token, raw_refresh
