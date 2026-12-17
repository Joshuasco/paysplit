"""Destination management routes: Bank Lookup, Wallets, Move-to-Salary, and Beneficiaries."""

from datetime import UTC, datetime
import hashlib
import uuid

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rate_limit import NAME_ENQUIRY, limiter
from app.api.deps import require_email_verified, require_kyc_approved
from app.core.enums import (
    LedgerAccountType,
    LedgerEntryDirection,
    TransactionStatus,
    TransactionType,
    UserRole,
)
from app.core.security import mask_last4
from app.db.base import get_db
from app.db.models import (
    Beneficiary,
    LedgerAccount,
    LedgerEntry,
    LedgerTransaction,
    SplitRule,
    User,
    Wallet,
)
from app.integrations.base import PaymentProvider
from app.integrations.hepaid import HePaidApiError
from app.integrations.monnify import MonnifyApiError
from app.integrations.provider_factory import get_payment_provider
from app.schemas.finance import (
    BeneficiaryCreate,
    BeneficiaryOut,
    BeneficiaryUpdate,
    LinkedRuleSummary,
    MoveToSalaryRequest,
    TransactionOut,
    WalletCreate,
    WalletOut,
    WalletUpdate,
)
from app.services.audit import record_audit_log
from app.services.ledger import (
    LedgerPostingLeg,
    get_account_balance_minor,
    get_or_create_ledger_account,
    lock_ledger_account,
    post_balanced_transaction,
)
from app.services.notifications import dispatch_notification

router = APIRouter(prefix="/destinations", tags=["destinations"])


def get_active_payment_provider() -> PaymentProvider:
    """Dependency providing the active PaymentProvider adapter (overridable in tests)."""
    return get_payment_provider()


def _to_linked_rule(rule: SplitRule | None) -> LinkedRuleSummary | None:
    if rule is None:
        return None
    return LinkedRuleSummary(
        id=rule.id,
        name=rule.name,
        allocation_method=rule.allocation_method,
        allocation_value=rule.allocation_value,
        priority=rule.priority,
        status=rule.status,
        updated_at=rule.updated_at,
    )


async def _build_wallet_out(session: AsyncSession, user: User, wallet: Wallet) -> WalletOut:
    ledger_acct = (
        await session.execute(
            select(LedgerAccount).where(
                LedgerAccount.wallet_id == wallet.id,
                LedgerAccount.account_type == LedgerAccountType.USER_WALLET,
            )
        )
    ).scalar_one_or_none()

    balance_minor = 0
    total_allocated_minor = 0
    total_moved_back_minor = 0
    if ledger_acct is not None:
        balance_minor = await get_account_balance_minor(session, ledger_acct.id)
        credits = (
            await session.execute(
                select(func.coalesce(func.sum(LedgerEntry.amount_minor), 0)).where(
                    LedgerEntry.ledger_account_id == ledger_acct.id,
                    LedgerEntry.direction == LedgerEntryDirection.CREDIT,
                )
            )
        ).scalar_one()
        debits = (
            await session.execute(
                select(func.coalesce(func.sum(LedgerEntry.amount_minor), 0)).where(
                    LedgerEntry.ledger_account_id == ledger_acct.id,
                    LedgerEntry.direction == LedgerEntryDirection.DEBIT,
                )
            )
        ).scalar_one()
        total_allocated_minor = int(credits or 0)
        total_moved_back_minor = int(debits or 0)

    progress_percent: int | None = None
    if wallet.target_amount_minor and wallet.target_amount_minor > 0:
        progress_percent = min(100, int((balance_minor * 100) // wallet.target_amount_minor))

    rule = (
        await session.execute(select(SplitRule).where(SplitRule.wallet_id == wallet.id))
    ).scalar_one_or_none()

    return WalletOut(
        id=wallet.id,
        name=wallet.name,
        category=wallet.category,
        currency=wallet.currency,
        target_amount_minor=wallet.target_amount_minor,
        accent_color=wallet.accent_color,
        description=wallet.description,
        available_balance_minor=balance_minor,
        total_allocated_minor=total_allocated_minor,
        total_moved_back_minor=total_moved_back_minor,
        progress_percent=progress_percent,
        linked_rule=_to_linked_rule(rule),
        created_at=wallet.created_at,
    )


async def _build_beneficiary_out(session: AsyncSession, ben: Beneficiary) -> BeneficiaryOut:
    rule = (
        await session.execute(select(SplitRule).where(SplitRule.beneficiary_id == ben.id))
    ).scalar_one_or_none()

    total_allocated = 0
    if rule is not None:
        total_allocated = int(
            (
                await session.execute(
                    select(func.coalesce(func.sum(LedgerTransaction.amount_minor), 0)).where(
                        LedgerTransaction.split_rule_id == rule.id,
                        LedgerTransaction.tx_type == TransactionType.BENEFICIARY_TRANSFER,
                        LedgerTransaction.status == TransactionStatus.SUCCESS,
                    )
                )
            ).scalar_one()
            or 0
        )

    return BeneficiaryOut(
        id=ben.id,
        name=ben.name,
        category=ben.category,
        bank_code=ben.bank_code,
        bank_name=ben.bank_name,
        masked_account_number=mask_last4(ben.account_number) or "******",
        account_name=ben.account_name,
        narration=ben.narration,
        total_allocated_minor=total_allocated,
        linked_rule=_to_linked_rule(rule),
        created_at=ben.created_at,
    )


@router.get("/banks")
async def list_banks(
    _user: User = Depends(require_email_verified),
    provider: PaymentProvider = Depends(get_active_payment_provider),
) -> list[dict]:
    """List supported payout banks via HePaid GET /v1/banks."""
    try:
        banks = await provider.list_banks()
    except (HePaidApiError, MonnifyApiError) as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Bank list lookup failed: {exc.message}",
        ) from exc
    return [{"code": b.code, "name": b.name, "logo_url": b.logo_url} for b in banks]


@router.get("/banks/resolve")
@limiter.limit(NAME_ENQUIRY)
async def resolve_bank_account(
    request: Request,
    bank_code: str = Query(min_length=2, max_length=32),
    account_number: str = Query(min_length=10, max_length=10, pattern=r"^\d{10}$"),
    _user: User = Depends(require_email_verified),
    provider: PaymentProvider = Depends(get_active_payment_provider),
) -> dict:
    """Resolve recipient account holder name via HePaid GET /v1/banks/resolve."""
    try:
        resolved = await provider.resolve_bank_account(bank_code=bank_code, account_number=account_number)
    except (HePaidApiError, MonnifyApiError) as exc:
        code = status.HTTP_404_NOT_FOUND if exc.status_code == 404 else status.HTTP_400_BAD_REQUEST
        raise HTTPException(status_code=code, detail=exc.message) from exc
    return {
        "bank_code": resolved.bank_code,
        "account_number": resolved.account_number,
        "account_name": resolved.account_name,
    }


@router.get("/wallets", response_model=list[WalletOut])
async def list_wallets(
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> list[WalletOut]:
    """List current customer's purpose-based Wallets."""
    wallets = (
        await session.execute(
            select(Wallet)
            .where(Wallet.user_id == user.id, Wallet.is_deleted.is_(False))
            .order_by(Wallet.created_at.desc())
        )
    ).scalars().all()
    return [await _build_wallet_out(session, user, w) for w in wallets]


@router.post("/wallets", response_model=WalletOut, status_code=status.HTTP_201_CREATED)
async def create_wallet(
    body: WalletCreate,
    request: Request,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> WalletOut:
    """Create a new Wallet and provision its double-entry LedgerAccount (FR-09)."""
    wallet = Wallet(
        user_id=user.id,
        name=body.name.strip(),
        category=body.category,
        currency=user.default_currency,
        target_amount_minor=body.target_amount_minor,
        accent_color=body.accent_color.strip() or "Green",
        description=body.description.strip() if body.description else None,
    )
    session.add(wallet)
    await session.flush()

    await get_or_create_ledger_account(
        session,
        account_type=LedgerAccountType.USER_WALLET,
        currency=wallet.currency,
        name=wallet.name,
        user_id=user.id,
        wallet_id=wallet.id,
    )
    await record_audit_log(
        session,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="wallet.create",
        resource_type="wallet",
        resource_id=wallet.id,
        details={"name": wallet.name, "category": wallet.category.value},
        ip_address=request.client.host if request.client else None,
    )
    await session.commit()
    await session.refresh(wallet)
    return await _build_wallet_out(session, user, wallet)


@router.get("/wallets/{wallet_id}", response_model=WalletOut)
async def get_wallet(
    wallet_id: str,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> WalletOut:
    """Fetch a single Wallet by ID."""
    wallet = (
        await session.execute(
            select(Wallet).where(Wallet.id == wallet_id, Wallet.user_id == user.id, Wallet.is_deleted.is_(False))
        )
    ).scalar_one_or_none()
    if wallet is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Wallet not found.")
    return await _build_wallet_out(session, user, wallet)


@router.patch("/wallets/{wallet_id}", response_model=WalletOut)
async def update_wallet(
    wallet_id: str,
    body: WalletUpdate,
    request: Request,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> WalletOut:
    """Update Wallet details or goal target (FR-09/FR-10)."""
    wallet = (
        await session.execute(
            select(Wallet).where(Wallet.id == wallet_id, Wallet.user_id == user.id, Wallet.is_deleted.is_(False))
        )
    ).scalar_one_or_none()
    if wallet is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Wallet not found.")

    if body.name is not None:
        wallet.name = body.name.strip()
    if body.category is not None:
        wallet.category = body.category
    if body.clear_target:
        wallet.target_amount_minor = None
    elif body.target_amount_minor is not None:
        wallet.target_amount_minor = body.target_amount_minor
    if body.accent_color is not None:
        wallet.accent_color = body.accent_color.strip()
    if body.description is not None:
        wallet.description = body.description.strip()

    await record_audit_log(
        session,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="wallet.update",
        resource_type="wallet",
        resource_id=wallet.id,
        ip_address=request.client.host if request.client else None,
    )
    await session.commit()
    await session.refresh(wallet)
    return await _build_wallet_out(session, user, wallet)


@router.delete("/wallets/{wallet_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_wallet(
    wallet_id: str,
    request: Request,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> None:
    """Soft-delete an empty Wallet and remove any linked SplitRule."""
    wallet = (
        await session.execute(
            select(Wallet).where(Wallet.id == wallet_id, Wallet.user_id == user.id, Wallet.is_deleted.is_(False))
        )
    ).scalar_one_or_none()
    if wallet is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Wallet not found.")

    ledger_acct = (
        await session.execute(
            select(LedgerAccount).where(
                LedgerAccount.wallet_id == wallet.id,
                LedgerAccount.account_type == LedgerAccountType.USER_WALLET,
            )
        )
    ).scalar_one_or_none()
    if ledger_acct is not None and await get_account_balance_minor(session, ledger_acct.id) > 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Move remaining Wallet funds back to your Salary Account before deleting.",
        )

    linked_rule = (await session.execute(select(SplitRule).where(SplitRule.wallet_id == wallet.id))).scalar_one_or_none()
    if linked_rule is not None:
        await session.delete(linked_rule)

    wallet.is_deleted = True
    await record_audit_log(
        session,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="wallet.delete",
        resource_type="wallet",
        resource_id=wallet.id,
        ip_address=request.client.host if request.client else None,
    )
    await session.commit()


@router.post("/wallets/{wallet_id}/move-to-salary", response_model=TransactionOut)
async def move_wallet_to_salary(
    wallet_id: str,
    body: MoveToSalaryRequest,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key", max_length=128),
    user: User = Depends(require_kyc_approved),
    session: AsyncSession = Depends(get_db),
) -> TransactionOut:
    """Move funds back from a Wallet into the Salary Collection Account (FR-11)."""
    wallet = (
        await session.execute(
            select(Wallet).where(Wallet.id == wallet_id, Wallet.user_id == user.id, Wallet.is_deleted.is_(False))
        )
    ).scalar_one_or_none()
    if wallet is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Wallet not found.")

    wallet_acct = await get_or_create_ledger_account(
        session,
        account_type=LedgerAccountType.USER_WALLET,
        currency=wallet.currency,
        name=wallet.name,
        user_id=user.id,
        wallet_id=wallet.id,
    )
    # Lock the Wallet ledger account so concurrent moves cannot overdraw it (FR-11).
    await lock_ledger_account(session, wallet_acct.id)
    available_minor = await get_account_balance_minor(session, wallet_acct.id)
    if body.amount_minor > available_minor:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Insufficient Wallet balance for requested transfer.",
        )

    salary_acct = await get_or_create_ledger_account(
        session,
        account_type=LedgerAccountType.USER_SALARY_COLLECTION,
        currency=user.default_currency,
        name=f"Salary Account - {user.first_name} {user.last_name}",
        user_id=user.id,
    )

    if idempotency_key:
        # Deterministic reference: a replayed request hits the unique reference constraint (FR-11).
        digest = hashlib.sha256(f"{user.id}:{idempotency_key}".encode()).hexdigest()[:16].upper()
        ref = f"PAY-MTS-{digest}"
        if (
            await session.execute(select(LedgerTransaction.id).where(LedgerTransaction.reference == ref))
        ).scalar_one_or_none() is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This move request was already processed.",
            )
    else:
        ref = f"PAY-MTS-{uuid.uuid4().hex[:10].upper()}"
    tx = await post_balanced_transaction(
        session,
        user_id=user.id,
        reference=ref,
        tx_type=TransactionType.WALLET_TO_SALARY,
        status=TransactionStatus.SUCCESS,
        currency=wallet.currency,
        amount_minor=body.amount_minor,
        source_label=wallet.name,
        destination_label="Salary Collection Account",
        category_label=wallet.category.value,
        metadata_json={"wallet_id": wallet.id, "moved_at": datetime.now(UTC).isoformat()},
        legs=[
            LedgerPostingLeg(wallet_acct.id, LedgerEntryDirection.DEBIT, body.amount_minor),
            LedgerPostingLeg(salary_acct.id, LedgerEntryDirection.CREDIT, body.amount_minor),
        ],
    )

    await record_audit_log(
        session,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="wallet.move_to_salary",
        resource_type="wallet",
        resource_id=wallet.id,
        details={"amount_minor": body.amount_minor, "reference": ref},
        ip_address=request.client.host if request.client else None,
    )
    await dispatch_notification(
        session,
        user=user,
        event_type="wallet_to_salary",
        title="Funds moved back to Salary Account",
        body=f"{wallet.currency} {body.amount_minor / 100:,.2f} moved from {wallet.name} to Salary Account.",
        dedup_key=f"mts:{ref}",
        mandatory=False,
    )
    await session.commit()
    await session.refresh(tx)
    return TransactionOut(
        id=tx.id,
        reference=tx.reference,
        tx_type=tx.tx_type,
        status=tx.status,
        currency=tx.currency,
        amount_minor=tx.amount_minor,
        fee_minor=tx.fee_minor,
        source_label=tx.source_label,
        destination_label=tx.destination_label,
        category_label=tx.category_label,
        provider_reference=tx.provider_reference,
        split_execution_id=tx.split_execution_id,
        split_rule_id=tx.split_rule_id,
        failure_reason=tx.failure_reason,
        created_at=tx.created_at,
    )


@router.get("/beneficiaries", response_model=list[BeneficiaryOut])
async def list_beneficiaries(
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> list[BeneficiaryOut]:
    """List current customer's external Beneficiaries with masked account numbers (FR-13)."""
    beneficiaries = (
        await session.execute(
            select(Beneficiary)
            .where(Beneficiary.user_id == user.id, Beneficiary.is_deleted.is_(False))
            .order_by(Beneficiary.created_at.desc())
        )
    ).scalars().all()
    return [await _build_beneficiary_out(session, b) for b in beneficiaries]


@router.post("/beneficiaries", response_model=BeneficiaryOut, status_code=status.HTTP_201_CREATED)
async def create_beneficiary(
    body: BeneficiaryCreate,
    request: Request,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> BeneficiaryOut:
    """Save a verified external bank recipient as a Beneficiary (FR-12)."""
    existing = (
        await session.execute(
            select(Beneficiary).where(
                Beneficiary.user_id == user.id,
                Beneficiary.bank_code == body.bank_code,
                Beneficiary.account_number == body.account_number,
                Beneficiary.is_deleted.is_(False),
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A beneficiary with this bank and account number already exists.",
        )

    beneficiary = Beneficiary(
        user_id=user.id,
        name=body.name.strip(),
        category=body.category,
        bank_code=body.bank_code.strip(),
        bank_name=body.bank_name.strip(),
        account_number=body.account_number.strip(),
        account_name=body.account_name.strip(),
        narration=body.narration.strip() if body.narration else None,
    )
    session.add(beneficiary)
    await session.flush()

    await record_audit_log(
        session,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="beneficiary.create",
        resource_type="beneficiary",
        resource_id=beneficiary.id,
        details={"bank_code": beneficiary.bank_code, "account_masked": mask_last4(beneficiary.account_number)},
        ip_address=request.client.host if request.client else None,
    )
    await session.commit()
    await session.refresh(beneficiary)
    return await _build_beneficiary_out(session, beneficiary)


@router.get("/beneficiaries/{beneficiary_id}", response_model=BeneficiaryOut)
async def get_beneficiary(
    beneficiary_id: str,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> BeneficiaryOut:
    """Fetch a single Beneficiary by ID."""
    beneficiary = (
        await session.execute(
            select(Beneficiary).where(
                Beneficiary.id == beneficiary_id,
                Beneficiary.user_id == user.id,
                Beneficiary.is_deleted.is_(False),
            )
        )
    ).scalar_one_or_none()
    if beneficiary is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Beneficiary not found.")
    return await _build_beneficiary_out(session, beneficiary)


@router.patch("/beneficiaries/{beneficiary_id}", response_model=BeneficiaryOut)
async def update_beneficiary(
    beneficiary_id: str,
    body: BeneficiaryUpdate,
    request: Request,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> BeneficiaryOut:
    """Update saved Beneficiary fields."""
    beneficiary = (
        await session.execute(
            select(Beneficiary).where(
                Beneficiary.id == beneficiary_id,
                Beneficiary.user_id == user.id,
                Beneficiary.is_deleted.is_(False),
            )
        )
    ).scalar_one_or_none()
    if beneficiary is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Beneficiary not found.")

    if body.name is not None:
        beneficiary.name = body.name.strip()
    if body.category is not None:
        beneficiary.category = body.category
    if body.bank_code is not None:
        beneficiary.bank_code = body.bank_code.strip()
    if body.bank_name is not None:
        beneficiary.bank_name = body.bank_name.strip()
    if body.account_number is not None:
        beneficiary.account_number = body.account_number.strip()
    if body.account_name is not None:
        beneficiary.account_name = body.account_name.strip()
    if body.narration is not None:
        beneficiary.narration = body.narration.strip()

    await record_audit_log(
        session,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="beneficiary.update",
        resource_type="beneficiary",
        resource_id=beneficiary.id,
        ip_address=request.client.host if request.client else None,
    )
    await session.commit()
    await session.refresh(beneficiary)
    return await _build_beneficiary_out(session, beneficiary)


@router.delete("/beneficiaries/{beneficiary_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_beneficiary(
    beneficiary_id: str,
    request: Request,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> None:
    """Soft-delete a Beneficiary and delete any linked SplitRule."""
    beneficiary = (
        await session.execute(
            select(Beneficiary).where(
                Beneficiary.id == beneficiary_id,
                Beneficiary.user_id == user.id,
                Beneficiary.is_deleted.is_(False),
            )
        )
    ).scalar_one_or_none()
    if beneficiary is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Beneficiary not found.")

    linked_rule = (
        await session.execute(select(SplitRule).where(SplitRule.beneficiary_id == beneficiary.id))
    ).scalar_one_or_none()
    if linked_rule is not None:
        await session.delete(linked_rule)

    beneficiary.is_deleted = True
    await record_audit_log(
        session,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="beneficiary.delete",
        resource_type="beneficiary",
        resource_id=beneficiary.id,
        ip_address=request.client.host if request.client else None,
    )
    await session.commit()
