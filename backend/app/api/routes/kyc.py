"""KYC onboarding routes: Profile Basics, Nigeria BVN/NIN, International ID, and Liveness."""

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Request, status
import phonenumbers
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import KYC_SUBMIT, limiter
from app.api.deps import require_email_verified
from app.core.enums import KycRegion, KycStatus, UserRole
from app.core.security import mask_last4
from app.db.base import get_db
from app.db.models import KycVerification, SalaryAccount, User
from app.integrations.base import VerificationProvider
from app.integrations.kyc_dojah import KycProviderError
from app.integrations.kyc_router import get_verification_provider, resolve_region_for_country
from app.schemas.kyc import (
    InternationalKycRequest,
    KycStatusOut,
    LivenessRequest,
    NigeriaKycRequest,
    ProfileBasicsRequest,
    SalaryAccountSummary,
)
from app.services.audit import record_audit_log
from app.services.auth_tokens import sha256_hex
from app.services.notifications import dispatch_notification
from app.services.provisioning import provision_salary_account_for_user
from app.services.storage import decode_base64_image, upload_bytes_to_storage

router = APIRouter(prefix="/kyc", tags=["kyc"])

# Country name -> ISO 3166-1 alpha-2 region hint for phonenumbers
_COUNTRY_ISO_MAP = {
    "nigeria": "NG",
    "ng": "NG",
    "united states": "US",
    "usa": "US",
    "us": "US",
    "united kingdom": "GB",
    "uk": "GB",
    "gb": "GB",
    "ghana": "GH",
    "gh": "GH",
    "kenya": "KE",
    "ke": "KE",
    "south africa": "ZA",
    "za": "ZA",
    "canada": "CA",
    "ca": "CA",
}


def _validate_phone_for_country(country: str, raw_phone: str) -> str:
    region_code = _COUNTRY_ISO_MAP.get(country.strip().lower()) or (
        country.strip().upper() if len(country.strip()) == 2 else None
    )
    try:
        parsed = phonenumbers.parse(raw_phone, region_code)
    except phonenumbers.NumberParseException as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid phone number format for selected country.",
        ) from exc
    if not phonenumbers.is_valid_number(parsed):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Phone number is not valid for the selected country.",
        )
    return phonenumbers.format_number(parsed, phonenumbers.PhoneNumberFormat.E164)


def _compute_next_step(user: User, kyc: KycVerification | None) -> str:
    if not user.country or not user.phone_number:
        return "profile_basics"
    if kyc is None or kyc.status == KycStatus.NOT_STARTED:
        return "identity_verification"
    if kyc.liveness_status != KycStatus.APPROVED and user.kyc_status != KycStatus.APPROVED:
        if user.kyc_status == KycStatus.PENDING_REVIEW:
            return "pending_review"
        return "biometric_liveness"
    if user.kyc_status == KycStatus.APPROVED:
        return "completed"
    return "identity_verification"


def _build_status_out(
    user: User,
    kyc: KycVerification | None,
    salary_account: SalaryAccount | None,
) -> KycStatusOut:
    region = kyc.region if kyc else (resolve_region_for_country(user.country) if user.country else None)
    return KycStatusOut(
        kyc_status=user.kyc_status,
        region=region,
        profile_basics_done=bool(user.country and user.phone_number),
        identity_done=bool(kyc and kyc.provider_reference),
        liveness_done=bool(kyc and kyc.liveness_status == KycStatus.APPROVED),
        id_type=kyc.id_type if kyc else None,
        masked_id_number=kyc.masked_id_number if kyc else None,
        liveness_status=kyc.liveness_status if kyc else None,
        failure_reason=kyc.failure_reason if kyc else None,
        next_step=_compute_next_step(user, kyc),
        submitted_at=kyc.submitted_at if kyc else None,
        verified_at=kyc.verified_at if kyc else None,
        salary_account=SalaryAccountSummary(
            provider_name=salary_account.provider_name,
            status=salary_account.status,
            account_number=salary_account.account_number,
            account_name=salary_account.account_name,
            bank_name=salary_account.bank_name,
            bank_code=salary_account.bank_code,
            currency=salary_account.currency,
        )
        if salary_account
        else None,
    )


def get_ng_provider() -> VerificationProvider:
    """FastAPI dependency for Nigeria KYC provider (overridable in tests)."""
    return get_verification_provider(KycRegion.NIGERIA)


def get_intl_provider() -> VerificationProvider:
    """FastAPI dependency for International KYC provider (overridable in tests)."""
    return get_verification_provider(KycRegion.INTERNATIONAL)


@router.get("/status", response_model=KycStatusOut)
async def get_kyc_status(
    user: User = Depends(require_email_verified),
    db: AsyncSession = Depends(get_db),
) -> KycStatusOut:
    """Return user's current KYC onboarding state (FR-05)."""
    kyc = (
        await db.execute(
            select(KycVerification).where(KycVerification.user_id == user.id).order_by(KycVerification.submitted_at.desc())
        )
    ).scalars().first()
    sa = (await db.execute(select(SalaryAccount).where(SalaryAccount.user_id == user.id))).scalar_one_or_none()
    return _build_status_out(user, kyc, sa)


@router.post("/profile-basics", response_model=KycStatusOut)
async def submit_profile_basics(
    payload: ProfileBasicsRequest,
    request: Request,
    user: User = Depends(require_email_verified),
    db: AsyncSession = Depends(get_db),
) -> KycStatusOut:
    """Save country and country-validated phone number (FR-03)."""
    e164_phone = _validate_phone_for_country(payload.country, payload.phone_number)
    user.country = payload.country.strip()
    user.phone_number = e164_phone
    if resolve_region_for_country(user.country) == KycRegion.NIGERIA:
        user.default_currency = "NGN"
    if user.kyc_status == KycStatus.NOT_STARTED:
        user.kyc_status = KycStatus.IN_PROGRESS

    await record_audit_log(
        db,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="kyc.profile_basics_saved",
        resource_type="user",
        resource_id=user.id,
        details={"country": user.country},
        ip_address=request.client.host if request.client else None,
    )
    await db.commit()
    return await get_kyc_status(user=user, db=db)


@router.post("/nigeria/verify", response_model=KycStatusOut)
@limiter.limit(KYC_SUBMIT)
async def submit_nigeria_kyc(
    payload: NigeriaKycRequest,
    request: Request,
    user: User = Depends(require_email_verified),
    db: AsyncSession = Depends(get_db),
    provider: VerificationProvider = Depends(get_ng_provider),
) -> KycStatusOut:
    """Verify Nigeria BVN or NIN via Dojah sandbox adapter (FR-04)."""
    if not user.country or not user.phone_number:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Complete Profile Basics first.")

    try:
        result = await provider.start_identity_check(
            user_id=user.id,
            id_type=payload.id_type.value,
            id_number=payload.id_number,
            first_name=user.first_name,
            last_name=user.last_name,
            country=user.country,
            extra={"otp": payload.otp} if payload.otp else None,
        )
    except KycProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    kyc = KycVerification(
        user_id=user.id,
        region=KycRegion.NIGERIA,
        provider_name=result.provider_name,
        provider_reference=result.provider_reference,
        id_type=payload.id_type.value,
        masked_id_number=mask_last4(payload.id_number) or "*******",
        id_hash=sha256_hex(f"{payload.id_type.value}:{payload.id_number}"),
        liveness_status=KycStatus.IN_PROGRESS,
        status=result.status,
        raw_metadata={"id_type": payload.id_type.value},
    )
    db.add(kyc)
    user.kyc_status = result.status

    await record_audit_log(
        db,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="kyc.nigeria_identity_submitted",
        resource_type="kyc_verification",
        resource_id=kyc.id,
        details={"id_type": payload.id_type.value, "masked": kyc.masked_id_number},
        ip_address=request.client.host if request.client else None,
    )
    await db.commit()
    sa = (await db.execute(select(SalaryAccount).where(SalaryAccount.user_id == user.id))).scalar_one_or_none()
    return _build_status_out(user, kyc, sa)


@router.post("/international/submit", response_model=KycStatusOut)
@limiter.limit(KYC_SUBMIT)
async def submit_international_kyc(
    payload: InternationalKycRequest,
    request: Request,
    user: User = Depends(require_email_verified),
    db: AsyncSession = Depends(get_db),
    provider: VerificationProvider = Depends(get_intl_provider),
) -> KycStatusOut:
    """Submit international identity details via Didit sandbox adapter (FR-04)."""
    if not user.country or not user.phone_number:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Complete Profile Basics first.")

    try:
        result = await provider.start_identity_check(
            user_id=user.id,
            id_type=payload.id_type,
            id_number=payload.id_number,
            first_name=user.first_name,
            last_name=user.last_name,
            country=user.country,
            extra={"date_of_birth": payload.date_of_birth, "address": payload.address},
        )
    except KycProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    doc_path: str | None = None
    if payload.document_front_base64:
        try:
            doc_bytes = decode_base64_image(payload.document_front_base64)
            doc_path = await upload_bytes_to_storage(
                object_path=f"kyc/{user.id}/id-document.jpg",
                data=doc_bytes,
                content_type="image/jpeg",
            )
        except Exception as exc:
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid document image") from exc

    kyc = KycVerification(
        user_id=user.id,
        region=KycRegion.INTERNATIONAL,
        provider_name=result.provider_name,
        provider_reference=result.provider_reference,
        id_type=payload.id_type,
        masked_id_number=mask_last4(payload.id_number) or "****",
        id_hash=sha256_hex(f"{payload.id_type}:{payload.id_number}"),
        liveness_status=KycStatus.IN_PROGRESS,
        status=result.status,
        raw_metadata={"challenge_url": result.challenge_url, "doc_path": doc_path},
    )
    db.add(kyc)
    user.kyc_status = result.status
    await record_audit_log(
        db,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="kyc.international_identity_submitted",
        resource_type="kyc_verification",
        resource_id=kyc.id,
        ip_address=request.client.host if request.client else None,
    )
    await db.commit()
    sa = (await db.execute(select(SalaryAccount).where(SalaryAccount.user_id == user.id))).scalar_one_or_none()
    return _build_status_out(user, kyc, sa)


@router.post("/liveness", response_model=KycStatusOut)
@limiter.limit(KYC_SUBMIT)
async def submit_liveness_check(
    payload: LivenessRequest,
    request: Request,
    user: User = Depends(require_email_verified),
    db: AsyncSession = Depends(get_db),
) -> KycStatusOut:
    """Upload liveness selfie to Supabase Storage, verify via regional provider, and provision salary account."""
    kyc = (
        await db.execute(
            select(KycVerification).where(KycVerification.user_id == user.id).order_by(KycVerification.submitted_at.desc())
        )
    ).scalars().first()
    if kyc is None or not kyc.provider_reference:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Submit identity verification before liveness.")

    try:
        img_bytes = decode_base64_image(payload.image_base64)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Invalid base64 liveness image") from exc

    storage_path = await upload_bytes_to_storage(
        object_path=f"kyc/{user.id}/liveness-{kyc.id}.jpg",
        data=img_bytes,
        content_type="image/jpeg",
    )

    provider = get_verification_provider(kyc.region)
    try:
        liveness_res = await provider.submit_liveness(
            user_id=user.id,
            provider_reference=kyc.provider_reference,
            image_base64=payload.image_base64,
        )
    except KycProviderError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    kyc.liveness_image_path = storage_path
    kyc.liveness_status = liveness_res.status
    kyc.status = liveness_res.status
    if liveness_res.status == KycStatus.APPROVED:
        kyc.verified_at = datetime.now(UTC)
        kyc.failure_reason = None
        user.kyc_status = KycStatus.APPROVED
        await provision_salary_account_for_user(
            db,
            user=user,
            identity_type=kyc.id_type if kyc.region == KycRegion.NIGERIA else None,
            identity_number=payload.identity_number_for_va,
        )
        await dispatch_notification(
            db,
            user=user,
            event_type="kyc_approved",
            title="Identity Verification Approved",
            body="Your KYC verification is approved. Your PaySplit account is now eligible for automated salary splitting.",
            dedup_key=f"kyc-approved:{kyc.id}",
            mandatory=True,
        )
    else:
        kyc.failure_reason = liveness_res.message
        user.kyc_status = liveness_res.status
        await dispatch_notification(
            db,
            user=user,
            event_type="kyc_status_update",
            title="KYC Verification Update",
            body=liveness_res.message or "Your KYC verification requires attention.",
            dedup_key=f"kyc-status:{kyc.id}:{liveness_res.status.value}",
            mandatory=True,
        )

    await record_audit_log(
        db,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="kyc.liveness_submitted",
        resource_type="kyc_verification",
        resource_id=kyc.id,
        details={"status": kyc.status.value},
        ip_address=request.client.host if request.client else None,
    )
    await db.commit()
    sa = (await db.execute(select(SalaryAccount).where(SalaryAccount.user_id == user.id))).scalar_one_or_none()
    return _build_status_out(user, kyc, sa)
