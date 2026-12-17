"""Authentication, OTP verification, password management, and admin auth schemas."""

from datetime import datetime
from pydantic import BaseModel, ConfigDict, EmailStr, Field

from app.core.enums import KycStatus


class SignUpRequest(BaseModel):
    """Customer sign-up (First Name, Last Name, Email, Password) followed by 6-digit OTP verification."""

    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    email: EmailStr
    password: str | None = Field(default=None, min_length=8, max_length=128)


class VerifyEmailRequest(BaseModel):
    """6-digit email OTP verification request."""

    email: EmailStr
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")


class ResendOtpRequest(BaseModel):
    """Resend email OTP request."""

    email: EmailStr


class LoginRequest(BaseModel):
    """Customer password login matching Figma Welcome back! modal."""

    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    remember_me: bool = False


class OtpLoginVerifyRequest(BaseModel):
    """Verify OTP for passwordless sign-in."""

    email: EmailStr
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")
    remember_me: bool = False


class SetInitialPasswordRequest(BaseModel):
    """Set password for OTP-onboarded customer."""

    new_password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(min_length=8, max_length=128)


class ChangePasswordRequest(BaseModel):
    """Change password for customer or admin (FR-25, FR-33)."""

    current_password: str = Field(min_length=8, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(min_length=8, max_length=128)


class ForgotPasswordRequest(BaseModel):
    """Initiate forgot-password OTP flow."""

    email: EmailStr


class ResetPasswordRequest(BaseModel):
    """Complete forgot-password flow with 6-digit OTP."""

    email: EmailStr
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")
    new_password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(min_length=8, max_length=128)


class RefreshTokenRequest(BaseModel):
    """Rotate refresh token."""

    refresh_token: str = Field(min_length=16)


class UserOut(BaseModel):
    """Public customer profile view."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    first_name: str
    last_name: str
    email: EmailStr
    email_verified: bool
    country: str | None
    phone_number: str | None
    kyc_status: KycStatus
    employer_name: str | None
    monthly_salary_minor: int | None
    expected_salary_day: int | None
    default_currency: str
    has_password: bool = False
    created_at: datetime


class AdminOut(BaseModel):
    """Public administrator profile view."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    first_name: str
    last_name: str
    email: EmailStr
    phone_number: str | None
    role_label: str
    password_updated_at: datetime | None
    created_at: datetime


class AuthTokenResponse(BaseModel):
    """JWT access + refresh token bundle."""

    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    user: UserOut | None = None
    admin: AdminOut | None = None
