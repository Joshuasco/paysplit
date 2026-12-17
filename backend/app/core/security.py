"""Password hashing, JWT token helpers, and PII masking utilities."""

from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
from pwdlib import PasswordHash

from app.core.config import get_settings
from app.core.enums import UserRole

_password_hasher = PasswordHash.recommended()


def hash_password(password: str) -> str:
    """Hash a plaintext password using Argon2."""
    return _password_hasher.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plaintext password against its Argon2 hash."""
    return _password_hasher.verify(plain_password, hashed_password)


def create_access_token(
    subject: str,
    role: UserRole,
    expires_delta: timedelta | None = None,
    extra_claims: dict[str, Any] | None = None,
) -> str:
    """Sign a short-lived JWT access token with role-isolated secret key."""
    settings = get_settings()
    secret = settings.admin_jwt_secret_key if role == UserRole.ADMIN else settings.jwt_secret_key
    expire = datetime.now(UTC) + (expires_delta or timedelta(minutes=settings.jwt_access_token_expire_minutes))
    payload: dict[str, Any] = {
        "sub": subject,
        "role": role.value,
        "type": "access",
        "exp": expire,
        "iat": datetime.now(UTC),
    }
    if extra_claims:
        payload.update(extra_claims)
    return jwt.encode(payload, secret, algorithm="HS256")


def decode_access_token(token: str, expected_role: UserRole) -> dict[str, Any]:
    """Decode and validate an access token using the role-specific signing key."""
    settings = get_settings()
    secret = settings.admin_jwt_secret_key if expected_role == UserRole.ADMIN else settings.jwt_secret_key
    payload = jwt.decode(token, secret, algorithms=["HS256"])
    if payload.get("role") != expected_role.value or payload.get("type") != "access":
        raise jwt.InvalidTokenError("Token role or type mismatch")
    return payload


def mask_last4(value: str | None) -> str | None:
    """Mask sensitive numeric identifiers (BVN, NIN, account numbers) keeping last 4 chars."""
    if not value:
        return value
    cleaned = value.strip()
    if len(cleaned) <= 4:
        return "*" * len(cleaned)
    return "*" * (len(cleaned) - 4) + cleaned[-4:]


def mask_phone(phone: str | None) -> str | None:
    """Mask middle digits of a phone number while keeping prefix and last 4 digits."""
    if not phone:
        return phone
    cleaned = phone.strip()
    if len(cleaned) <= 6:
        return mask_last4(cleaned)
    return f"{cleaned[:4]} *** {cleaned[-4:]}"
