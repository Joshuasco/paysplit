"""Admin portal routes: overview, user management, KYC audit details, and test salary pay-in (FR-29..FR-33)."""

from datetime import UTC, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.rate_limit import ADMIN_MONEY_ACTION, limiter
from app.api.deps import get_current_admin
from app.api.routes.destinations import _build_beneficiary_out, _build_wallet_out
from app.api.routes.splits import _to_execution_out, _to_rule_out
from app.core.enums import (
    KycStatus,
    SplitExecutionTrigger,
    TransactionStatus,
    TransactionType,
    UserRole,
    VirtualAccountStatus,
)
from app.core.config import get_settings
from app.core.security import mask_last4, mask_phone
from app.db.base import get_db
from app.db.models import (
    AdminPayInRequest,
    AdminUser,
    Beneficiary,
    KycVerification,
    LedgerTransaction,
    SalaryAccount,
    SplitExecution,
    SplitRule,
    User,
    Wallet,
)
from app.schemas.auth import AdminOut
from app.schemas.finance import (
    AdminOverviewOut,
    AdminPaySalaryRequest,
    AdminUserSummaryOut,
    ProfileUpdateRequest,
    TransactionOut,
)
from app.services.audit import record_audit_log

router = APIRouter(prefix="/admin", tags=["admin"])




def _to_tx_out(tx: LedgerTransaction) -> TransactionOut:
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


async def _to_admin_user_summary(session: AsyncSession, user: User) -> AdminUserSummaryOut:
    sa = user.salary_account
    if sa is None:
        sa = (await session.execute(select(SalaryAccount).where(SalaryAccount.user_id == user.id))).scalar_one_or_none()
    salary_paid = int(
        (
            await session.execute(
                select(func.coalesce(func.sum(LedgerTransaction.amount_minor), 0)).where(
                    LedgerTransaction.user_id == user.id,
                    LedgerTransaction.tx_type == TransactionType.SALARY_RECEIVED,
                    LedgerTransaction.status == TransactionStatus.SUCCESS,
                )
            )
        ).scalar_one()
        or 0
    )
    sa_active = bool(sa is not None and sa.status == VirtualAccountStatus.ACTIVE and sa.account_number)
    eligible = user.kyc_status == KycStatus.APPROVED and sa_active
    return AdminUserSummaryOut(
        id=user.id,
        first_name=user.first_name,
        last_name=user.last_name,
        email=user.email,
        country=user.country,
        kyc_status=user.kyc_status,
        salary_account_number_masked=mask_last4(sa.account_number) if sa else None,
        salary_bank_name=sa.bank_name if sa else None,
        salary_account_active=sa_active,
        eligible_for_pay_in=eligible,
        total_salary_paid_minor=salary_paid,
        expected_salary_day=user.expected_salary_day,
        monthly_salary_minor=user.monthly_salary_minor,
        created_at=user.created_at,
    )


@router.get("/overview", response_model=AdminOverviewOut)
async def admin_overview(
    _admin: AdminUser = Depends(get_current_admin),
    session: AsyncSession = Depends(get_db),
) -> AdminOverviewOut:
    """Admin dashboard KPIs, recent users, and recent salary payments (FR-30)."""
    total_users = int((await session.execute(select(func.count(User.id)))).scalar_one() or 0)
    verified_users = int(
        (await session.execute(select(func.count(User.id)).where(User.kyc_status == KycStatus.APPROVED))).scalar_one()
        or 0
    )
    pending_verification_users = int(
        (
            await session.execute(
                select(func.count(User.id)).where(
                    User.kyc_status.in_(
                        [KycStatus.IN_PROGRESS, KycStatus.PENDING_REVIEW, KycStatus.ACTION_REQUIRED]
                    )
                )
            )
        ).scalar_one()
        or 0
    )
    unverified_users = total_users - verified_users
    total_salary_paid_minor = int(
        (
            await session.execute(
                select(func.coalesce(func.sum(LedgerTransaction.amount_minor), 0)).where(
                    LedgerTransaction.tx_type == TransactionType.SALARY_RECEIVED,
                    LedgerTransaction.status == TransactionStatus.SUCCESS,
                )
            )
        ).scalar_one()
        or 0
    )

    recent_user_rows = (
        await session.execute(
            select(User).options(selectinload(User.salary_account)).order_by(User.created_at.desc()).limit(10)
        )
    ).scalars().all()
    recent_users = [await _to_admin_user_summary(session, u) for u in recent_user_rows]

    recent_salary_rows = (
        await session.execute(
            select(LedgerTransaction)
            .where(LedgerTransaction.tx_type == TransactionType.SALARY_RECEIVED)
            .order_by(LedgerTransaction.created_at.desc())
            .limit(10)
        )
    ).scalars().all()

    return AdminOverviewOut(
        total_users=total_users,
        verified_users=verified_users,
        unverified_users=unverified_users,
        pending_verification_users=pending_verification_users,
        total_salary_paid_minor=total_salary_paid_minor,
        recent_users=recent_users,
        recent_salary_payments=[_to_tx_out(tx) for tx in recent_salary_rows],
    )


@router.get("/users", response_model=list[AdminUserSummaryOut])
async def admin_list_users(
    filter_status: Literal["all", "verified", "unverified"] = Query(default="all"),
    search: str | None = Query(default=None, max_length=100),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _admin: AdminUser = Depends(get_current_admin),
    session: AsyncSession = Depends(get_db),
) -> list[AdminUserSummaryOut]:
    """List platform customers with verification filters (FR-30)."""
    stmt = select(User).options(selectinload(User.salary_account))
    if filter_status == "verified":
        stmt = stmt.where(User.kyc_status == KycStatus.APPROVED)
    elif filter_status == "unverified":
        stmt = stmt.where(User.kyc_status != KycStatus.APPROVED)

    if search:
        term = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(
                User.first_name.ilike(term),
                User.last_name.ilike(term),
                User.email.ilike(term),
            )
        )

    stmt = stmt.order_by(User.created_at.desc()).offset(offset).limit(limit)
    users = (await session.execute(stmt)).scalars().all()
    return [await _to_admin_user_summary(session, u) for u in users]


@router.get("/users/{user_id}")
async def admin_get_user_detail(
    user_id: str,
    _admin: AdminUser = Depends(get_current_admin),
    session: AsyncSession = Depends(get_db),
) -> dict:
    """Return full masked user profile, KYC checklist, wallets, beneficiaries, rules, and transactions (FR-31)."""
    user = (
        await session.execute(select(User).options(selectinload(User.salary_account)).where(User.id == user_id))
    ).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    summary = await _to_admin_user_summary(session, user)
    kyc_records = (
        await session.execute(
            select(KycVerification)
            .where(KycVerification.user_id == user.id)
            .order_by(KycVerification.submitted_at.desc())
        )
    ).scalars().all()
    wallets = (
        await session.execute(
            select(Wallet).where(Wallet.user_id == user.id, Wallet.is_deleted.is_(False)).order_by(Wallet.created_at.desc())
        )
    ).scalars().all()
    beneficiaries = (
        await session.execute(
            select(Beneficiary)
            .where(Beneficiary.user_id == user.id, Beneficiary.is_deleted.is_(False))
            .order_by(Beneficiary.created_at.desc())
        )
    ).scalars().all()
    rules = (
        await session.execute(
            select(SplitRule).where(SplitRule.user_id == user.id).order_by(SplitRule.priority.asc())
        )
    ).scalars().all()
    txs = (
        await session.execute(
            select(LedgerTransaction)
            .where(LedgerTransaction.user_id == user.id)
            .order_by(LedgerTransaction.created_at.desc())
            .limit(100)
        )
    ).scalars().all()
    executions = (
        await session.execute(
            select(SplitExecution)
            .options(selectinload(SplitExecution.items))
            .where(SplitExecution.user_id == user.id)
            .order_by(SplitExecution.created_at.desc())
            .limit(20)
        )
    ).scalars().all()

    return {
        "summary": summary.model_dump(),
        "profile": {
            "id": user.id,
            "first_name": user.first_name,
            "last_name": user.last_name,
            "email": user.email,
            "email_verified": user.email_verified,
            "country": user.country,
            "masked_phone_number": mask_phone(user.phone_number),
            "employer_name": user.employer_name,
            "monthly_salary_minor": user.monthly_salary_minor,
            "expected_salary_day": user.expected_salary_day,
            "kyc_status": user.kyc_status.value,
        },
        "kyc_verifications": [
            {
                "id": k.id,
                "region": k.region.value,
                "provider_name": k.provider_name,
                "id_type": k.id_type,
                "masked_id_number": k.masked_id_number,
                "liveness_status": k.liveness_status.value,
                "status": k.status.value,
                "failure_reason": k.failure_reason,
                "submitted_at": k.submitted_at.isoformat(),
                "verified_at": k.verified_at.isoformat() if k.verified_at else None,
            }
            for k in kyc_records
        ],
        "salary_account": (
            {
                "account_number_masked": mask_last4(user.salary_account.account_number),
                "account_name": user.salary_account.account_name,
                "bank_name": user.salary_account.bank_name,
                "currency": user.salary_account.currency,
                "status": user.salary_account.status.value,
            }
            if user.salary_account
            else None
        ),
        "wallets": [w.model_dump() for w in [await _build_wallet_out(session, user, w) for w in wallets]],
        "beneficiaries": [b.model_dump() for b in [await _build_beneficiary_out(session, b) for b in beneficiaries]],
        "split_rules": [r.model_dump() for r in [await _to_rule_out(session, r) for r in rules]],
        "transactions": [_to_tx_out(tx).model_dump() for tx in txs],
        "executions": [_to_execution_out(ex).model_dump() for ex in executions],
    }


@router.get("/transactions", response_model=list[TransactionOut])
async def admin_list_transactions(
    tx_type: TransactionType | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _admin: AdminUser = Depends(get_current_admin),
    session: AsyncSession = Depends(get_db),
) -> list[TransactionOut]:
    """List platform-wide ledger transactions for audit monitoring."""
    stmt = select(LedgerTransaction)
    if tx_type is not None:
        stmt = stmt.where(LedgerTransaction.tx_type == tx_type)
    stmt = stmt.order_by(LedgerTransaction.created_at.desc()).offset(offset).limit(limit)
    rows = (await session.execute(stmt)).scalars().all()
    return [_to_tx_out(tx) for tx in rows]


def _payin_out(req: AdminPayInRequest, sa: SalaryAccount | None, execution: SplitExecution | None) -> dict:
    settings = get_settings()
    return {
        "id": req.id,
        "user_id": req.user_id,
        "admin_id": req.admin_id,
        "status": req.status,
        "currency": req.currency,
        "expected_amount_minor": req.expected_amount_minor,
        "received_amount_minor": req.received_amount_minor,
        "provider_payment_reference": req.provider_payment_reference,
        "created_at": req.created_at.isoformat(),
        "expires_at": req.expires_at.isoformat(),
        "confirmed_at": req.confirmed_at.isoformat() if req.confirmed_at else None,
        "salary_account": None
        if sa is None
        else {
            "account_number": sa.account_number,
            "account_name": sa.account_name,
            "bank_name": sa.bank_name,
            "bank_code": sa.bank_code,
        },
        "simulator_url": settings.monnify_simulator_url if settings.payment_provider == "monnify" else None,
        "split_execution": _to_execution_out(execution).model_dump() if execution else None,
    }


async def _load_payin(session: AsyncSession, payin_id: str) -> tuple[AdminPayInRequest, SalaryAccount | None, SplitExecution | None]:
    req = await session.get(AdminPayInRequest, payin_id)
    if req is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pay-in request not found.")
    if req.status == "awaiting_payment" and _as_aware(req.expires_at) <= datetime.now(UTC):
        req.status = "expired"
        await session.commit()
    sa = await session.get(SalaryAccount, req.salary_account_id)
    execution = None
    if req.split_execution_id:
        execution = (
            await session.execute(
                select(SplitExecution)
                .options(selectinload(SplitExecution.items))
                .where(SplitExecution.id == req.split_execution_id)
            )
        ).scalar_one_or_none()
    return req, sa, execution


def _as_aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


@router.post("/users/{user_id}/pay-salary", status_code=status.HTTP_201_CREATED)
@limiter.limit(ADMIN_MONEY_ACTION)
async def admin_pay_salary(
    user_id: str,
    body: AdminPaySalaryRequest,
    request: Request,
    admin: AdminUser = Depends(get_current_admin),
    session: AsyncSession = Depends(get_db),
) -> dict:
    """Open a test salary pay-in for a verified user with an active salary account (FR-32).

    Nothing is credited here. The admin sends the money into the user's reserved account with the
    payment provider's sandbox bank simulator. The provider's signed webhook (or the reconciliation
    sweep) confirms the credit, which then runs the user's split rules with the same engine as a
    real salary and links the result back to this request.
    """
    user = (
        await session.execute(select(User).options(selectinload(User.salary_account)).where(User.id == user_id))
    ).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    if user.kyc_status != KycStatus.APPROVED:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot initiate salary payment for an unverified user.",
        )

    sa = user.salary_account
    if sa is None or sa.status != VirtualAccountStatus.ACTIVE or not sa.account_number:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="User does not have an active provisioned virtual salary account.",
        )

    # One open test pay-in per user, so an incoming credit is never ambiguous.
    open_requests = (
        await session.execute(
            select(AdminPayInRequest).where(
                AdminPayInRequest.user_id == user.id, AdminPayInRequest.status == "awaiting_payment"
            )
        )
    ).scalars().all()
    for old in open_requests:
        old.status = "cancelled"

    req = AdminPayInRequest(
        admin_id=admin.id,
        user_id=user.id,
        salary_account_id=sa.id,
        currency=body.currency,
        expected_amount_minor=body.amount_minor,
        status="awaiting_payment",
        expires_at=datetime.now(UTC) + timedelta(hours=get_settings().admin_payin_request_ttl_hours),
    )
    session.add(req)
    await session.flush()

    await record_audit_log(
        session,
        actor_id=admin.id,
        actor_role=UserRole.ADMIN.value,
        action="admin.pay_salary_requested",
        resource_type="user",
        resource_id=user.id,
        details={
            "payin_request_id": req.id,
            "amount_minor": body.amount_minor,
            "currency": body.currency,
            "superseded": [o.id for o in open_requests],
        },
        ip_address=request.client.host if request.client else None,
    )
    await session.commit()
    return _payin_out(req, sa, None)


@router.get("/pay-ins/{payin_id}")
async def admin_get_payin(
    payin_id: str,
    _admin: AdminUser = Depends(get_current_admin),
    session: AsyncSession = Depends(get_db),
) -> dict:
    """Poll a test pay-in: awaiting payment, confirmed (with split breakdown), expired or cancelled."""
    req, sa, execution = await _load_payin(session, payin_id)
    return _payin_out(req, sa, execution)


@router.post("/pay-ins/{payin_id}/cancel")
async def admin_cancel_payin(
    payin_id: str,
    request: Request,
    admin: AdminUser = Depends(get_current_admin),
    session: AsyncSession = Depends(get_db),
) -> dict:
    """Cancel a test pay-in that has not been paid yet."""
    req, sa, execution = await _load_payin(session, payin_id)
    if req.status != "awaiting_payment":
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"Pay-in is already {req.status}.")
    req.status = "cancelled"
    await record_audit_log(
        session,
        actor_id=admin.id,
        actor_role=UserRole.ADMIN.value,
        action="admin.pay_salary_cancelled",
        resource_type="admin_payin_request",
        resource_id=req.id,
        ip_address=request.client.host if request.client else None,
    )
    await session.commit()
    return _payin_out(req, sa, execution)


@router.get("/test-runs")
async def admin_list_test_runs(
    limit: int = Query(default=50, ge=1, le=200),
    user_id: str | None = None,
    _admin: AdminUser = Depends(get_current_admin),
    session: AsyncSession = Depends(get_db),
) -> list[dict]:
    """History of admin-initiated test pay-ins and their resulting split runs (FR-32)."""
    stmt = select(AdminPayInRequest).order_by(AdminPayInRequest.created_at.desc()).limit(limit)
    if user_id:
        stmt = stmt.where(AdminPayInRequest.user_id == user_id)
    rows = (await session.execute(stmt)).scalars().all()
    out = []
    for req in rows:
        _, sa, execution = await _load_payin(session, req.id)
        out.append(_payin_out(req, sa, execution))
    return out


@router.patch("/settings/profile", response_model=AdminOut)
async def admin_update_profile(
    body: ProfileUpdateRequest,
    request: Request,
    admin: AdminUser = Depends(get_current_admin),
    session: AsyncSession = Depends(get_db),
) -> AdminOut:
    """Update administrator profile details (FR-33)."""
    admin.first_name = body.first_name.strip()
    admin.last_name = body.last_name.strip()
    if body.phone_number is not None:
        admin.phone_number = body.phone_number.strip()

    await record_audit_log(
        session,
        actor_id=admin.id,
        actor_role=UserRole.ADMIN.value,
        action="admin.profile_update",
        resource_type="admin_user",
        resource_id=admin.id,
        ip_address=request.client.host if request.client else None,
    )
    await session.commit()
    await session.refresh(admin)
    return AdminOut.model_validate(admin)
