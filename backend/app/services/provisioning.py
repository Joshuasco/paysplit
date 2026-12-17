"""Dedicated salary collection account provisioning service (FR-07)."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.enums import KycStatus, LedgerAccountType, VirtualAccountStatus
from app.db.models import SalaryAccount, User
from app.integrations.base import PaymentProvider
from app.integrations.hepaid import HePaidApiError
from app.integrations.monnify import MonnifyApiError
from app.integrations.provider_factory import get_payment_provider
from app.services.ledger import get_or_create_ledger_account


async def ensure_salary_ledger_account(session: AsyncSession, user: User) -> str:
    """Ensure the user's double-entry USER_SALARY_COLLECTION ledger account exists."""
    acct = await get_or_create_ledger_account(
        session,
        account_type=LedgerAccountType.USER_SALARY_COLLECTION,
        currency=user.default_currency,
        name=f"Salary Account - {user.first_name} {user.last_name}",
        user_id=user.id,
    )
    return acct.id


async def provision_salary_account_for_user(
    session: AsyncSession,
    *,
    user: User,
    identity_type: str | None = None,
    identity_number: str | None = None,
    payment_provider: PaymentProvider | None = None,
) -> SalaryAccount:
    """Provision a dedicated virtual collection account once KYC is approved (FR-07)."""
    if user.kyc_status != KycStatus.APPROVED:
        raise ValueError("Cannot provision salary account before KYC approval")

    await ensure_salary_ledger_account(session, user)

    existing = (await session.execute(select(SalaryAccount).where(SalaryAccount.user_id == user.id))).scalar_one_or_none()
    if existing is not None and existing.status == VirtualAccountStatus.ACTIVE and existing.account_number:
        return existing

    provider = payment_provider or get_payment_provider()
    va_ref = f"paysplit-va-{user.id}"

    if existing is None:
        existing = SalaryAccount(
            user_id=user.id,
            provider_name=provider.provider_name,
            provider_reference=va_ref,
            currency=user.default_currency,
            status=VirtualAccountStatus.PENDING,
        )
        session.add(existing)
        await session.flush()

    if not identity_type or not identity_number:
        existing.status = VirtualAccountStatus.PENDING
        existing.failure_reason = "Awaiting identity pass-through for virtual account reservation."
        await session.flush()
        return existing

    try:
        res = await provider.provision_virtual_account(
            reference=va_ref,
            external_id=f"user-{user.id}",
            email=user.email,
            name=f"{user.first_name} {user.last_name}",
            currency=user.default_currency,
            identity_type=identity_type,
            identity_number=identity_number,
        )
        existing.provider_name = provider.provider_name
        existing.status = res.status
        existing.account_number = res.account_number
        existing.account_name = res.account_name
        existing.bank_name = res.bank_name
        existing.bank_code = res.bank_code
        existing.failure_reason = None
    except (HePaidApiError, MonnifyApiError, Exception) as exc:
        existing.status = VirtualAccountStatus.FAILED
        existing.failure_reason = str(exc)

    await session.flush()
    return existing
