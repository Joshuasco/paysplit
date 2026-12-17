"""Customer authentication, OTP verification, and password management endpoints."""

from datetime import UTC, datetime
import secrets

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import CREDENTIAL, OTP_SEND, TOKEN_REFRESH, limiter
from app.api.deps import get_current_user
from app.core.enums import UserRole
from app.core.security import hash_password, verify_password
from app.db.base import get_db
from app.db.models import RefreshToken, User
from app.schemas.auth import (
    AuthTokenResponse,
    ChangePasswordRequest,
    ForgotPasswordRequest,
    LoginRequest,
    OtpLoginVerifyRequest,
    RefreshTokenRequest,
    ResendOtpRequest,
    ResetPasswordRequest,
    SetInitialPasswordRequest,
    SignUpRequest,
    UserOut,
    VerifyEmailRequest,
)
from app.services.audit import record_audit_log
from app.services.auth_tokens import issue_otp, issue_token_pair, sha256_hex, verify_latest_otp
from app.services.email import send_otp_email
from app.services.notifications import dispatch_notification, notify_if_new_login

router = APIRouter(prefix="/auth", tags=["auth"])


def _to_user_out(user: User) -> UserOut:
    return UserOut(
        id=user.id,
        first_name=user.first_name,
        last_name=user.last_name,
        email=user.email,
        email_verified=user.email_verified,
        country=user.country,
        phone_number=user.phone_number,
        kyc_status=user.kyc_status,
        employer_name=user.employer_name,
        monthly_salary_minor=user.monthly_salary_minor,
        expected_salary_day=user.expected_salary_day,
        default_currency=user.default_currency,
        has_password=bool(user.password_hash),
        created_at=user.created_at,
    )


@router.post("/signup", status_code=status.HTTP_201_CREATED)
@limiter.limit(OTP_SEND)
async def signup(payload: SignUpRequest, request: Request, db: AsyncSession = Depends(get_db)) -> dict:
    """Register a customer (Figma Create an account: First Name, Last Name, Email) and send 6-digit OTP."""
    email = payload.email.lower()
    existing = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    pw_hash = hash_password(payload.password) if payload.password else None
    if existing is not None:
        if existing.email_verified:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An account with this email already exists. Please sign in.",
            )
        existing.first_name = payload.first_name.strip()
        existing.last_name = payload.last_name.strip()
        if pw_hash is not None:
            existing.password_hash = pw_hash
        user = existing
    else:
        user = User(
            first_name=payload.first_name.strip(),
            last_name=payload.last_name.strip(),
            email=email,
            password_hash=pw_hash,
            email_verified=False,
        )
        db.add(user)
        await db.flush()

    code = await issue_otp(db, email=email, purpose="email_verify", user_id=user.id)
    await record_audit_log(
        db,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="user.signup",
        resource_type="user",
        resource_id=user.id,
        ip_address=request.client.host if request.client else None,
    )
    await db.commit()
    await send_otp_email(to_email=email, first_name=user.first_name, code=code, purpose="email_verify")
    return {"message": "Verification code sent to email.", "email": email}


@router.post("/verify-email", response_model=AuthTokenResponse)
@limiter.limit(CREDENTIAL)
async def verify_email(payload: VerifyEmailRequest, request: Request, db: AsyncSession = Depends(get_db)) -> AuthTokenResponse:
    """Verify 6-digit email OTP and issue session tokens."""
    email = payload.email.lower()
    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired verification code")

    record = await verify_latest_otp(db, email=email, purpose="email_verify", code=payload.code)
    if record is None:
        await db.commit()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired verification code")

    user.email_verified = True
    access_token, refresh_token = await issue_token_pair(db, subject_id=user.id, role=UserRole.CUSTOMER)
    await record_audit_log(
        db,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="user.email_verified",
        resource_type="user",
        resource_id=user.id,
        ip_address=request.client.host if request.client else None,
    )
    await dispatch_notification(
        db,
        user=user,
        event_type="welcome",
        title="Welcome to PaySplit",
        body="Your email is verified. Complete KYC to unlock your dedicated salary account and automated splits.",
        dedup_key=f"welcome:{user.id}",
        mandatory=True,
    )
    await db.commit()
    return AuthTokenResponse(access_token=access_token, refresh_token=refresh_token, user=_to_user_out(user))


@router.post("/resend-otp")
@limiter.limit(OTP_SEND)
async def resend_otp(request: Request, payload: ResendOtpRequest, db: AsyncSession = Depends(get_db)) -> dict:
    """Resend email verification OTP."""
    email = payload.email.lower()
    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if user is not None and not user.email_verified:
        code = await issue_otp(db, email=email, purpose="email_verify", user_id=user.id)
        await db.commit()
        await send_otp_email(to_email=email, first_name=user.first_name, code=code, purpose="email_verify")
    return {"message": "If your account requires verification, a new code has been sent."}


@router.post("/login", response_model=AuthTokenResponse)
@limiter.limit(CREDENTIAL)
async def login(payload: LoginRequest, request: Request, db: AsyncSession = Depends(get_db)) -> AuthTokenResponse:
    """Authenticate customer via email and password."""
    email = payload.email.lower()
    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if user is None or not user.password_hash or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password")
    if not user.email_verified:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Please verify your email first")

    access_token, refresh_token = await issue_token_pair(
        db, subject_id=user.id, role=UserRole.CUSTOMER, remember_me=payload.remember_me
    )
    await notify_if_new_login(db, user=user, ip_address=request.client.host if request.client else None)
    await record_audit_log(
        db,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="user.login",
        resource_type="user",
        resource_id=user.id,
        ip_address=request.client.host if request.client else None,
    )
    await db.commit()
    return AuthTokenResponse(access_token=access_token, refresh_token=refresh_token, user=_to_user_out(user))


@router.post("/otp-login/request")
@limiter.limit(OTP_SEND)
async def request_otp_login(request: Request, payload: ResendOtpRequest, db: AsyncSession = Depends(get_db)) -> dict:
    """Request a 6-digit OTP to sign in (for OTP-onboarded users without a password yet)."""
    email = payload.email.lower()
    user = (await db.execute(select(User).where(User.email == email, User.email_verified.is_(True)))).scalar_one_or_none()
    if user is not None:
        code = await issue_otp(db, email=email, purpose="otp_login", user_id=user.id)
        await db.commit()
        await send_otp_email(to_email=email, first_name=user.first_name, code=code, purpose="otp_login")
    return {"message": "If an account exists for that email, a sign-in code has been sent."}


@router.post("/otp-login/verify", response_model=AuthTokenResponse)
@limiter.limit(CREDENTIAL)
async def verify_otp_login(payload: OtpLoginVerifyRequest, request: Request, db: AsyncSession = Depends(get_db)) -> AuthTokenResponse:
    """Verify 6-digit sign-in OTP and issue tokens."""
    email = payload.email.lower()
    user = (await db.execute(select(User).where(User.email == email, User.email_verified.is_(True)))).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired sign-in code")
    record = await verify_latest_otp(db, email=email, purpose="otp_login", code=payload.code)
    if record is None:
        await db.commit()
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired sign-in code")

    access_token, refresh_token = await issue_token_pair(
        db, subject_id=user.id, role=UserRole.CUSTOMER, remember_me=payload.remember_me
    )
    await notify_if_new_login(db, user=user, ip_address=request.client.host if request.client else None)
    await record_audit_log(
        db,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="user.otp_login",
        resource_type="user",
        resource_id=user.id,
        ip_address=request.client.host if request.client else None,
    )
    await db.commit()
    return AuthTokenResponse(access_token=access_token, refresh_token=refresh_token, user=_to_user_out(user))


@router.post("/forgot-password")
@limiter.limit(OTP_SEND)
async def forgot_password(request: Request, payload: ForgotPasswordRequest, db: AsyncSession = Depends(get_db)) -> dict:
    """Initiate customer password reset OTP."""
    email = payload.email.lower()
    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if user is not None:
        code = await issue_otp(db, email=email, purpose="password_reset", user_id=user.id)
        await db.commit()
        await send_otp_email(to_email=email, first_name=user.first_name, code=code, purpose="password_reset")
    return {"message": "If an account exists for that email, a reset code has been sent."}


@router.post("/reset-password")
@limiter.limit(CREDENTIAL)
async def reset_password(payload: ResetPasswordRequest, request: Request, db: AsyncSession = Depends(get_db)) -> dict:
    """Complete password reset using 6-digit OTP."""
    if payload.new_password != payload.confirm_password:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Passwords do not match")
    email = payload.email.lower()
    user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired reset code")

    record = await verify_latest_otp(db, email=email, purpose="password_reset", code=payload.code)
    if record is None:
        await db.commit()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired reset code")

    user.password_hash = hash_password(payload.new_password)
    user.email_verified = True
    await record_audit_log(
        db,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="user.password_reset",
        resource_type="user",
        resource_id=user.id,
        ip_address=request.client.host if request.client else None,
    )
    await db.commit()
    return {"message": "Password reset successfully."}


@router.post("/refresh", response_model=AuthTokenResponse)
@limiter.limit(TOKEN_REFRESH)
async def refresh_tokens(request: Request, payload: RefreshTokenRequest, db: AsyncSession = Depends(get_db)) -> AuthTokenResponse:
    """Rotate customer refresh token."""
    token_hash = sha256_hex(payload.refresh_token)
    row = (
        await db.execute(
            select(RefreshToken).where(
                RefreshToken.token_hash == token_hash,
                RefreshToken.role == UserRole.CUSTOMER,
                RefreshToken.revoked_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token")
    expires_at = row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=UTC)
    if expires_at < datetime.now(UTC):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Refresh token expired")

    user = (await db.execute(select(User).where(User.id == row.subject_id))).scalar_one_or_none()
    if user is None or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account inactive")

    row.revoked_at = datetime.now(UTC)
    access_token, new_refresh = await issue_token_pair(db, subject_id=user.id, role=UserRole.CUSTOMER)
    await db.commit()
    return AuthTokenResponse(access_token=access_token, refresh_token=new_refresh, user=_to_user_out(user))


@router.post("/logout")
async def logout(payload: RefreshTokenRequest, db: AsyncSession = Depends(get_db)) -> dict:
    """Revoke refresh token on sign out."""
    row = (
        await db.execute(select(RefreshToken).where(RefreshToken.token_hash == sha256_hex(payload.refresh_token)))
    ).scalar_one_or_none()
    if row is not None and row.revoked_at is None:
        row.revoked_at = datetime.now(UTC)
        await db.commit()
    return {"message": "Signed out."}


@router.get("/me", response_model=UserOut)
async def get_me(user: User = Depends(get_current_user)) -> UserOut:
    """Return authenticated customer profile."""
    return _to_user_out(user)


@router.post("/set-password")
@limiter.limit(CREDENTIAL)
async def set_initial_password(
    payload: SetInitialPasswordRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Allow OTP-onboarded users without a password to set their initial password."""
    if user.password_hash is not None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Password already set; use change-password")
    if payload.new_password != payload.confirm_password:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Passwords do not match")
    user.password_hash = hash_password(payload.new_password)
    await record_audit_log(
        db,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="user.password_set",
        resource_type="user",
        resource_id=user.id,
        ip_address=request.client.host if request.client else None,
    )
    await db.commit()
    return {"message": "Password configured successfully."}


@router.post("/change-password")
@limiter.limit(CREDENTIAL)
async def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Change existing customer password."""
    if not user.password_hash or not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Current password is incorrect")
    if payload.new_password != payload.confirm_password:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Passwords do not match")
    if secrets.compare_digest(payload.current_password, payload.new_password):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="New password must differ from current")
    user.password_hash = hash_password(payload.new_password)
    await record_audit_log(
        db,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="user.password_changed",
        resource_type="user",
        resource_id=user.id,
        ip_address=request.client.host if request.client else None,
    )
    await db.commit()
    return {"message": "Password updated successfully."}
