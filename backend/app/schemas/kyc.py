"""KYC onboarding schemas (FR-03, FR-04, FR-05)."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.core.enums import KycRegion, KycStatus, NigeriaIdType, VirtualAccountStatus


class ProfileBasicsRequest(BaseModel):
    """Profile setup step (FR-03): country and phone number."""

    country: str = Field(min_length=2, max_length=100)
    phone_number: str = Field(min_length=6, max_length=32)


class NigeriaKycRequest(BaseModel):
    """Nigeria BVN or NIN verification step (FR-04)."""

    id_type: NigeriaIdType
    id_number: str = Field(min_length=11, max_length=11, pattern=r"^\d{11}$")
    otp: str | None = Field(default=None, max_length=10)


class InternationalKycRequest(BaseModel):
    """International identity verification step (FR-04)."""

    id_type: Literal["passport", "drivers_license", "national_id"]
    id_number: str = Field(min_length=4, max_length=64)
    date_of_birth: str = Field(min_length=8, max_length=20)
    address: str = Field(min_length=5, max_length=255)
    document_front_base64: str | None = None


class LivenessRequest(BaseModel):
    """Common biometric liveness selfie submission (FR-04)."""

    image_base64: str = Field(min_length=16)
    # Raw BVN/NIN passed through once for virtual-account reservation. Sent in the body, never the
    # URL, so it cannot leak into access logs. Never persisted.
    identity_number_for_va: str | None = Field(default=None, pattern=r"^\d{11}$")


class SalaryAccountSummary(BaseModel):
    """Dedicated virtual collection account summary."""

    provider_name: str
    status: VirtualAccountStatus
    account_number: str | None
    account_name: str | None
    bank_name: str | None
    bank_code: str | None
    currency: str


class KycStatusOut(BaseModel):
    """Normalized KYC onboarding state (FR-05)."""

    kyc_status: KycStatus
    region: KycRegion | None
    profile_basics_done: bool
    identity_done: bool
    liveness_done: bool
    id_type: str | None = None
    masked_id_number: str | None = None
    liveness_status: KycStatus | None = None
    failure_reason: str | None = None
    next_step: str
    submitted_at: datetime | None = None
    verified_at: datetime | None = None
    salary_account: SalaryAccountSummary | None = None
