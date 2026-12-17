"""Isolated Administrator authentication and profile settings endpoints (FR-29, FR-33)."""

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import CREDENTIAL, OTP_SEND, limiter
from app.api.deps import get_current_admin
from app.core.enums import UserRole
from app.core.security import hash_password, verify_password
from app.db.base import get_db
from app.db.models import AdminUser
from app.schemas.auth import (
    AdminOut,
    AuthTokenResponse,
    ChangePasswordRequest,
    ForgotPasswordRequest,
    LoginRequest,
    ResetPasswordRequest,
)
from app.services.audit import record_audit_log
from app.services.auth_tokens import issue_otp, issue_token_pair, verify_latest_otp
from app.services.email import send_otp_email

router = APIRouter(prefix="/admin/auth", tags=["admin-auth"])


class AdminProfileUpdateRequest(BaseModel):
    """Admin personal details update (FR-33)."""

    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    phone_number: str | None = Field(default=None, max_length=32)


@router.post("/login", response_model=AuthTokenResponse)
@limiter.limit(CREDENTIAL)
async def admin_login(payload: LoginRequest, request: Request, db: AsyncSession = Depends(get_db)) -> AuthTokenResponse:
    """Authenticate an authorized administrator."""
    email = payload.email.lower()
    admin = (await db.execute(select(AdminUser).where(AdminUser.email == email))).scalar_one_or_none()
    if admin is None or not admin.is_active or not verify_password(payload.password, admin.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid admin credentials")

    access_token, refresh_token = await issue_token_pair(
        db, subject_id=admin.id, role=UserRole.ADMIN, remember_me=payload.remember_me
    )
    await record_audit_log(
        db,
        actor_id=admin.id,
        actor_role=UserRole.ADMIN.value,
        action="admin.login",
        resource_type="admin_user",
        resource_id=admin.id,
        ip_address=request.client.host if request.client else None,
    )
    await db.commit()
    return AuthTokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        admin=AdminOut.model_validate(admin),
    )


@router.post("/forgot-password")
@limiter.limit(OTP_SEND)
async def admin_forgot_password(request: Request, payload: ForgotPasswordRequest, db: AsyncSession = Depends(get_db)) -> dict:
    """Initiate admin forgot-password OTP flow (FR-29)."""
    email = payload.email.lower()
    admin = (await db.execute(select(AdminUser).where(AdminUser.email == email))).scalar_one_or_none()
    if admin is not None and admin.is_active:
        code = await issue_otp(db, email=email, purpose="admin_password_reset", admin_user_id=admin.id)
        await db.commit()
        await send_otp_email(to_email=email, first_name=admin.first_name, code=code, purpose="password_reset")
    return {"message": "If an admin account exists for that email, a reset code has been sent."}


@router.post("/reset-password")
@limiter.limit(CREDENTIAL)
async def admin_reset_password(payload: ResetPasswordRequest, request: Request, db: AsyncSession = Depends(get_db)) -> dict:
    """Complete admin password reset using 6-digit OTP."""
    if payload.new_password != payload.confirm_password:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Passwords do not match")
    email = payload.email.lower()
    admin = (await db.execute(select(AdminUser).where(AdminUser.email == email))).scalar_one_or_none()
    if admin is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired reset code")
    record = await verify_latest_otp(db, email=email, purpose="admin_password_reset", code=payload.code)
    if record is None:
        await db.commit()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired reset code")

    admin.password_hash = hash_password(payload.new_password)
    admin.password_updated_at = datetime.now(UTC)
    await record_audit_log(
        db,
        actor_id=admin.id,
        actor_role=UserRole.ADMIN.value,
        action="admin.password_reset",
        resource_type="admin_user",
        resource_id=admin.id,
        ip_address=request.client.host if request.client else None,
    )
    await db.commit()
    return {"message": "Admin password reset successfully."}


@router.get("/me", response_model=AdminOut)
async def get_admin_me(admin: AdminUser = Depends(get_current_admin)) -> AdminOut:
    """Return authenticated admin profile."""
    return AdminOut.model_validate(admin)


@router.patch("/profile", response_model=AdminOut)
async def update_admin_profile(
    payload: AdminProfileUpdateRequest,
    request: Request,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
) -> AdminOut:
    """Update admin first name, last name, and phone number (FR-33)."""
    admin.first_name = payload.first_name.strip()
    admin.last_name = payload.last_name.strip()
    admin.phone_number = payload.phone_number.strip() if payload.phone_number else None
    await record_audit_log(
        db,
        actor_id=admin.id,
        actor_role=UserRole.ADMIN.value,
        action="admin.profile_updated",
        resource_type="admin_user",
        resource_id=admin.id,
        ip_address=request.client.host if request.client else None,
    )
    await db.commit()
    await db.refresh(admin)
    return AdminOut.model_validate(admin)


@router.post("/change-password")
@limiter.limit(CREDENTIAL)
async def admin_change_password(
    payload: ChangePasswordRequest,
    request: Request,
    admin: AdminUser = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Change admin password (FR-33)."""
    if not verify_password(payload.current_password, admin.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Current password is incorrect")
    if payload.new_password != payload.confirm_password:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Passwords do not match")
    admin.password_hash = hash_password(payload.new_password)
    admin.password_updated_at = datetime.now(UTC)
    await record_audit_log(
        db,
        actor_id=admin.id,
        actor_role=UserRole.ADMIN.value,
        action="admin.password_changed",
        resource_type="admin_user",
        resource_id=admin.id,
        ip_address=request.client.host if request.client else None,
    )
    await db.commit()
    return {"message": "Admin password updated successfully."}
