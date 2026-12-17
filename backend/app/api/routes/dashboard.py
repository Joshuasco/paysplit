"""Customer dashboard summary, transaction ledger, CSV/PDF exports, profile, and notifications."""

from datetime import UTC, datetime
import json
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import require_email_verified
from app.api.routes.destinations import _build_wallet_out
from app.core.enums import (
    AllocationMethod,
    KycStatus,
    LedgerAccountType,
    NotificationChannel,
    SplitRuleStatus,
    TransactionStatus,
    TransactionType,
    UserRole,
)
from app.core.rate_limit import limiter
from app.core.security import mask_last4
from app.db.base import get_db
from app.db.models import (
    Beneficiary,
    KycVerification,
    LedgerAccount,
    LedgerTransaction,
    Notification,
    NotificationPreference,
    SalaryAccount,
    SplitExecution,
    SplitRule,
    User,
    Wallet,
)
from app.schemas.auth import UserOut
from app.schemas.finance import (
    DashboardOut,
    NotificationOut,
    NotificationPrefUpdate,
    ProfileUpdateRequest,
    SalarySourceUpdate,
    TransactionOut,
)
from app.services.allocation import compute_next_expected_salary_date, compute_requested_minor
from app.services.audit import record_audit_log
from app.services.ledger import get_account_balance_minor
from app.services.notifications import get_or_create_preferences
from app.services.statements import (
    generate_receipt_pdf,
    generate_statement_csv,
    generate_statement_pdf,
)

router = APIRouter(tags=["dashboard"])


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


@router.get("/dashboard", response_model=DashboardOut)
async def get_dashboard(
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> DashboardOut:
    """Aggregate live ledger balances, split breakdown, wallets, transactions, and notifications (FR-21)."""
    salary_ledger = (
        await session.execute(
            select(LedgerAccount).where(
                LedgerAccount.user_id == user.id,
                LedgerAccount.account_type == LedgerAccountType.USER_SALARY_COLLECTION,
                LedgerAccount.currency == user.default_currency,
            )
        )
    ).scalar_one_or_none()
    salary_balance_minor = (
        await get_account_balance_minor(session, salary_ledger.id) if salary_ledger is not None else 0
    )

    wallets = (
        await session.execute(
            select(Wallet)
            .where(Wallet.user_id == user.id, Wallet.is_deleted.is_(False))
            .order_by(Wallet.created_at.desc())
        )
    ).scalars().all()
    wallet_outs = [await _build_wallet_out(session, user, w) for w in wallets]
    total_in_wallets_minor = sum(w.available_balance_minor for w in wallet_outs)
    target_wallets_count = sum(1 for w in wallet_outs if w.target_amount_minor is not None)

    active_rules = (
        await session.execute(
            select(SplitRule).where(
                SplitRule.user_id == user.id,
                SplitRule.status == SplitRuleStatus.ACTIVE,
            )
        )
    ).scalars().all()

    month_start = datetime.now(UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    salary_received_this_month_minor = int(
        (
            await session.execute(
                select(func.coalesce(func.sum(LedgerTransaction.amount_minor), 0)).where(
                    LedgerTransaction.user_id == user.id,
                    LedgerTransaction.tx_type == TransactionType.SALARY_RECEIVED,
                    LedgerTransaction.status == TransactionStatus.SUCCESS,
                    LedgerTransaction.created_at >= month_start,
                )
            )
        ).scalar_one()
        or 0
    )
    wallets_allocated_minor = int(
        (
            await session.execute(
                select(func.coalesce(func.sum(LedgerTransaction.amount_minor), 0)).where(
                    LedgerTransaction.user_id == user.id,
                    LedgerTransaction.tx_type == TransactionType.WALLET_ALLOCATION,
                    LedgerTransaction.status == TransactionStatus.SUCCESS,
                    LedgerTransaction.created_at >= month_start,
                )
            )
        ).scalar_one()
        or 0
    )
    beneficiaries_allocated_minor = int(
        (
            await session.execute(
                select(func.coalesce(func.sum(LedgerTransaction.amount_minor), 0)).where(
                    LedgerTransaction.user_id == user.id,
                    LedgerTransaction.tx_type == TransactionType.BENEFICIARY_TRANSFER,
                    LedgerTransaction.status.in_([TransactionStatus.SUCCESS, TransactionStatus.PENDING]),
                    LedgerTransaction.created_at >= month_start,
                )
            )
        ).scalar_one()
        or 0
    )

    salary_baseline = user.monthly_salary_minor or salary_received_this_month_minor or salary_balance_minor
    planned_allocation_minor = 0
    if salary_baseline > 0:
        for rule in active_rules:
            planned_allocation_minor += compute_requested_minor(
                original_salary_minor=salary_baseline,
                method=rule.allocation_method,
                value=rule.allocation_value,
            )
        allocation_percent = min(100, int((planned_allocation_minor * 100) // salary_baseline))
    else:
        planned_allocation_minor = sum(
            r.allocation_value for r in active_rules if r.allocation_method == AllocationMethod.FIXED
        )
        allocation_percent = 0

    beneficiary_count = int(
        (
            await session.execute(
                select(func.count(Beneficiary.id)).where(
                    Beneficiary.user_id == user.id,
                    Beneficiary.is_deleted.is_(False),
                )
            )
        ).scalar_one()
        or 0
    )

    # 6 equal onboarding milestones matching Figma onboarding checklist
    completed_steps = 1 if user.email_verified else 0
    if user.country and user.phone_number:
        completed_steps += 1
    if user.kyc_status == KycStatus.APPROVED:
        completed_steps += 1
    if user.monthly_salary_minor or user.expected_salary_day:
        completed_steps += 1
    if wallet_outs or beneficiary_count > 0:
        completed_steps += 1
    if active_rules:
        completed_steps += 1
    onboarding_progress = min(100, round((completed_steps / 6) * 100))

    sa = (
        await session.execute(select(SalaryAccount).where(SalaryAccount.user_id == user.id))
    ).scalar_one_or_none()
    salary_account_dict = (
        {
            "id": sa.id,
            "account_number": sa.account_number,
            "masked_account_number": mask_last4(sa.account_number),
            "account_name": sa.account_name,
            "bank_name": sa.bank_name,
            "bank_code": sa.bank_code,
            "currency": sa.currency,
            "status": sa.status.value,
        }
        if sa is not None
        else None
    )

    recent_txs = (
        await session.execute(
            select(LedgerTransaction)
            .where(LedgerTransaction.user_id == user.id)
            .order_by(LedgerTransaction.created_at.desc())
            .limit(10)
        )
    ).scalars().all()

    recent_notifs = (
        await session.execute(
            select(Notification)
            .where(Notification.user_id == user.id, Notification.channel == NotificationChannel.IN_APP)
            .order_by(Notification.created_at.desc())
            .limit(10)
        )
    ).scalars().all()

    next_split_date = (
        compute_next_expected_salary_date(user.expected_salary_day)
        if user.expected_salary_day
        else None
    )

    return DashboardOut(
        currency=user.default_currency,
        salary_account_balance_minor=salary_balance_minor,
        split_allocation_minor=planned_allocation_minor,
        active_split_rules_count=len(active_rules),
        allocation_percent_of_salary=allocation_percent,
        total_in_wallets_minor=total_in_wallets_minor,
        active_wallets_count=len(wallet_outs),
        target_wallets_count=target_wallets_count,
        expected_next_split_date=next_split_date,
        funds_available_for_split=(salary_balance_minor > 0 and user.kyc_status == KycStatus.APPROVED),
        salary_received_this_month_minor=salary_received_this_month_minor,
        salary_remaining_minor=max(0, salary_balance_minor),
        wallets_allocated_minor=wallets_allocated_minor,
        beneficiaries_allocated_minor=beneficiaries_allocated_minor,
        onboarding_progress_percent=onboarding_progress,
        kyc_status=user.kyc_status,
        salary_account=salary_account_dict,
        wallets=wallet_outs,
        recent_transactions=[_to_tx_out(tx) for tx in recent_txs],
        recent_notifications=[NotificationOut.model_validate(n) for n in recent_notifs],
    )


async def _query_user_transactions(
    session: AsyncSession,
    *,
    user_id: str,
    destination_filter: Literal["all", "wallet", "beneficiary"] = "all",
    status_filter: TransactionStatus | None = None,
    search: str | None = None,
    wallet_id: str | None = None,
    beneficiary_id: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> list[LedgerTransaction]:
    stmt = select(LedgerTransaction).where(LedgerTransaction.user_id == user_id)

    if destination_filter == "wallet":
        stmt = stmt.where(
            LedgerTransaction.tx_type.in_([TransactionType.WALLET_ALLOCATION, TransactionType.WALLET_TO_SALARY])
        )
    elif destination_filter == "beneficiary":
        stmt = stmt.where(
            LedgerTransaction.tx_type.in_([TransactionType.BENEFICIARY_TRANSFER, TransactionType.REFUND_REVERSAL])
        )

    if status_filter is not None:
        stmt = stmt.where(LedgerTransaction.status == status_filter)

    if wallet_id:
        rule = (await session.execute(select(SplitRule).where(SplitRule.wallet_id == wallet_id))).scalar_one_or_none()
        wallet = (await session.execute(select(Wallet).where(Wallet.id == wallet_id))).scalar_one_or_none()
        conditions = []
        if rule is not None:
            conditions.append(LedgerTransaction.split_rule_id == rule.id)
        if wallet is not None:
            conditions.append(
                or_(
                    LedgerTransaction.destination_label == wallet.name,
                    LedgerTransaction.source_label == wallet.name,
                )
            )
        if conditions:
            stmt = stmt.where(or_(*conditions))

    if beneficiary_id:
        rule = (
            await session.execute(select(SplitRule).where(SplitRule.beneficiary_id == beneficiary_id))
        ).scalar_one_or_none()
        ben = (await session.execute(select(Beneficiary).where(Beneficiary.id == beneficiary_id))).scalar_one_or_none()
        conditions = []
        if rule is not None:
            conditions.append(LedgerTransaction.split_rule_id == rule.id)
        if ben is not None:
            conditions.append(LedgerTransaction.destination_label.ilike(f"%{ben.name}%"))
        if conditions:
            stmt = stmt.where(or_(*conditions))

    if search:
        term = f"%{search.strip()}%"
        stmt = stmt.where(
            or_(
                LedgerTransaction.reference.ilike(term),
                LedgerTransaction.destination_label.ilike(term),
                LedgerTransaction.source_label.ilike(term),
                LedgerTransaction.category_label.ilike(term),
            )
        )

    stmt = stmt.order_by(LedgerTransaction.created_at.desc()).offset(offset).limit(limit)
    return list((await session.execute(stmt)).scalars().all())


@router.get("/transactions", response_model=list[TransactionOut])
async def list_transactions(
    destination_filter: Literal["all", "wallet", "beneficiary"] = Query(default="all"),
    status_filter: TransactionStatus | None = Query(default=None),
    search: str | None = Query(default=None, max_length=100),
    wallet_id: str | None = Query(default=None),
    beneficiary_id: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> list[TransactionOut]:
    """List customer ledger transactions with filtering & search (FR-22)."""
    rows = await _query_user_transactions(
        session,
        user_id=user.id,
        destination_filter=destination_filter,
        status_filter=status_filter,
        search=search,
        wallet_id=wallet_id,
        beneficiary_id=beneficiary_id,
        limit=limit,
        offset=offset,
    )
    return [_to_tx_out(tx) for tx in rows]


@router.get("/transactions/statement.csv")
async def download_statement_csv(
    destination_filter: Literal["all", "wallet", "beneficiary"] = Query(default="all"),
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> Response:
    """Export filtered transaction history as UTF-8 CSV (FR-23)."""
    rows = await _query_user_transactions(session, user_id=user.id, destination_filter=destination_filter, limit=500)
    payload = generate_statement_csv(rows)
    return Response(
        content=payload,
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="paysplit-statement.csv"'},
    )


@router.get("/transactions/statement.pdf")
async def download_statement_pdf(
    destination_filter: Literal["all", "wallet", "beneficiary"] = Query(default="all"),
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> Response:
    """Export filtered transaction history as PDF statement (FR-23)."""
    rows = await _query_user_transactions(session, user_id=user.id, destination_filter=destination_filter, limit=500)
    payload = generate_statement_pdf(user, rows)
    return Response(
        content=payload,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="paysplit-statement.pdf"'},
    )


@router.get("/transactions/{transaction_id}", response_model=TransactionOut)
async def get_transaction(
    transaction_id: str,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> TransactionOut:
    """Fetch a single ledger transaction detail (FR-22)."""
    tx = (
        await session.execute(
            select(LedgerTransaction).where(
                LedgerTransaction.id == transaction_id,
                LedgerTransaction.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if tx is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found.")
    return _to_tx_out(tx)


@router.get("/transactions/{transaction_id}/receipt.pdf")
async def download_transaction_receipt(
    transaction_id: str,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> Response:
    """Generate downloadable PDF receipt for a single transaction (FR-23)."""
    tx = (
        await session.execute(
            select(LedgerTransaction).where(
                LedgerTransaction.id == transaction_id,
                LedgerTransaction.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if tx is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found.")
    payload = generate_receipt_pdf(user, tx)
    return Response(
        content=payload,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="receipt-{tx.reference}.pdf"'},
    )


@router.get("/profile", response_model=UserOut)
async def get_profile(user: User = Depends(require_email_verified)) -> UserOut:
    """Return authenticated customer profile & salary baseline."""
    return _to_user_out(user)


@router.get("/profile/export")
@limiter.limit("5/hour")
async def export_my_data(
    request: Request,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> Response:
    """Download a JSON copy of the user's own PaySplit data (Scope §6 "Data & privacy").

    Identity and bank account numbers are masked; secrets (password hash, tokens, OTPs) and raw
    provider payloads are never included.
    """
    def iso(value: datetime | None) -> str | None:
        return value.isoformat() if value else None

    kyc_rows = (
        await session.execute(select(KycVerification).where(KycVerification.user_id == user.id))
    ).scalars().all()
    salary_account = (
        await session.execute(select(SalaryAccount).where(SalaryAccount.user_id == user.id))
    ).scalar_one_or_none()
    wallets = (await session.execute(select(Wallet).where(Wallet.user_id == user.id))).scalars().all()
    beneficiaries = (await session.execute(select(Beneficiary).where(Beneficiary.user_id == user.id))).scalars().all()
    rules = (await session.execute(select(SplitRule).where(SplitRule.user_id == user.id))).scalars().all()
    executions = (
        await session.execute(
            select(SplitExecution).options(selectinload(SplitExecution.items)).where(SplitExecution.user_id == user.id)
        )
    ).scalars().all()
    transactions = (
        await session.execute(
            select(LedgerTransaction).where(LedgerTransaction.user_id == user.id).order_by(LedgerTransaction.created_at)
        )
    ).scalars().all()
    prefs = await get_or_create_preferences(session, user.id)

    export = {
        "exported_at": datetime.now(UTC).isoformat(),
        "profile": {
            "first_name": user.first_name,
            "last_name": user.last_name,
            "email": user.email,
            "country": user.country,
            "phone_number": user.phone_number,
            "kyc_status": user.kyc_status.value,
            "employer_name": user.employer_name,
            "expected_salary_day": user.expected_salary_day,
            "default_currency": user.default_currency,
            "created_at": iso(user.created_at),
        },
        "identity_verifications": [
            {
                "region": k.region.value,
                "provider": k.provider_name,
                "id_type": k.id_type,
                "masked_id_number": k.masked_id_number,
                "status": k.status.value,
                "liveness_status": k.liveness_status.value,
                "submitted_at": iso(k.submitted_at),
                "verified_at": iso(k.verified_at),
            }
            for k in kyc_rows
        ],
        "salary_account": None
        if salary_account is None
        else {
            "bank_name": salary_account.bank_name,
            "account_name": salary_account.account_name,
            "masked_account_number": mask_last4(salary_account.account_number),
            "status": salary_account.status.value,
            "currency": salary_account.currency,
        },
        "wallets": [
            {
                "name": w.name,
                "category": w.category.value,
                "target_amount_minor": w.target_amount_minor,
                "description": w.description,
                "currency": w.currency,
                "deleted": w.is_deleted,
                "created_at": iso(w.created_at),
            }
            for w in wallets
        ],
        "beneficiaries": [
            {
                "name": b.name,
                "category": b.category.value,
                "bank_name": b.bank_name,
                "masked_account_number": mask_last4(b.account_number),
                "account_name": b.account_name,
                "narration": b.narration,
                "deleted": b.is_deleted,
                "created_at": iso(b.created_at),
            }
            for b in beneficiaries
        ],
        "split_rules": [
            {
                "name": r.name,
                "destination_type": r.destination_type.value,
                "allocation_method": r.allocation_method.value,
                "allocation_value": r.allocation_value,
                "priority": r.priority,
                "status": r.status.value,
                "created_at": iso(r.created_at),
            }
            for r in rules
        ],
        "split_executions": [
            {
                "reference": e.reference,
                "trigger_type": e.trigger_type.value,
                "status": e.status.value,
                "salary_amount_minor": e.salary_amount_minor,
                "total_allocated_wallets_minor": e.total_allocated_wallets_minor,
                "total_transferred_beneficiaries_minor": e.total_transferred_beneficiaries_minor,
                "remaining_salary_minor": e.remaining_salary_minor,
                "created_at": iso(e.created_at),
                "items": [
                    {
                        "rule": i.rule_name_snapshot,
                        "destination": i.destination_label_snapshot,
                        "priority": i.priority_snapshot,
                        "requested_amount_minor": i.requested_amount_minor,
                        "allocated_amount_minor": i.allocated_amount_minor,
                        "status": i.status.value,
                        "skip_reason": i.skip_reason,
                    }
                    for i in e.items
                ],
            }
            for e in executions
        ],
        "transactions": [
            {
                "reference": t.reference,
                "type": t.tx_type.value,
                "status": t.status.value,
                "currency": t.currency,
                "amount_minor": t.amount_minor,
                "fee_minor": t.fee_minor,
                "source": t.source_label,
                "destination": t.destination_label,
                "category": t.category_label,
                "created_at": iso(t.created_at),
            }
            for t in transactions
        ],
        "notification_preferences": {
            "email_enabled": prefs.email_enabled,
            "push_enabled": prefs.push_enabled,
            "sms_enabled": prefs.sms_enabled,
            "salary_alerts": prefs.salary_alerts,
            "split_summaries": prefs.split_summaries,
            "failure_alerts": prefs.failure_alerts,
        },
    }
    await record_audit_log(
        session,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="user.data_export",
        resource_type="user",
        resource_id=user.id,
        ip_address=request.client.host if request.client else None,
    )
    await session.commit()
    return Response(
        content=json.dumps(export, indent=2),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="paysplit-data-{datetime.now(UTC):%Y%m%d}.json"'},
    )


@router.patch("/profile", response_model=UserOut)
async def update_profile(
    body: ProfileUpdateRequest,
    request: Request,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> UserOut:
    """Update customer personal details from Profile & Setting (FR-25)."""
    user.first_name = body.first_name.strip()
    user.last_name = body.last_name.strip()
    if body.phone_number is not None:
        user.phone_number = body.phone_number.strip()

    await record_audit_log(
        session,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="profile.update",
        resource_type="user",
        resource_id=user.id,
        ip_address=request.client.host if request.client else None,
    )
    await session.commit()
    await session.refresh(user)
    return _to_user_out(user)


@router.patch("/profile/salary-source", response_model=UserOut)
async def update_salary_source(
    body: SalarySourceUpdate,
    request: Request,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> UserOut:
    """Update employer name, monthly salary baseline, and expected payday day (FR-08, FR-25)."""
    user.employer_name = body.employer_name.strip() if body.employer_name else None
    user.monthly_salary_minor = body.monthly_salary_minor
    user.expected_salary_day = body.expected_salary_day

    await record_audit_log(
        session,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="profile.salary_source_update",
        resource_type="user",
        resource_id=user.id,
        details={"expected_salary_day": body.expected_salary_day},
        ip_address=request.client.host if request.client else None,
    )
    await session.commit()
    await session.refresh(user)
    return _to_user_out(user)


@router.get("/notifications", response_model=list[NotificationOut])
async def list_notifications(
    unread_only: bool = Query(default=False),
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> list[NotificationOut]:
    """List in-app notifications (FR-24)."""
    stmt = select(Notification).where(
        Notification.user_id == user.id,
        Notification.channel == NotificationChannel.IN_APP,
    )
    if unread_only:
        stmt = stmt.where(Notification.is_read.is_(False))
    stmt = stmt.order_by(Notification.created_at.desc()).limit(50)
    rows = (await session.execute(stmt)).scalars().all()
    return [NotificationOut.model_validate(r) for r in rows]


@router.post("/notifications/{notification_id}/read", response_model=NotificationOut)
async def mark_notification_read(
    notification_id: str,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> NotificationOut:
    """Mark a single notification as read."""
    notif = (
        await session.execute(
            select(Notification).where(
                Notification.id == notification_id,
                Notification.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if notif is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found.")
    notif.is_read = True
    await session.commit()
    await session.refresh(notif)
    return NotificationOut.model_validate(notif)


@router.post("/notifications/read-all")
async def mark_all_notifications_read(
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> dict:
    """Mark all in-app notifications as read."""
    rows = (
        await session.execute(
            select(Notification).where(
                Notification.user_id == user.id,
                Notification.channel == NotificationChannel.IN_APP,
                Notification.is_read.is_(False),
            )
        )
    ).scalars().all()
    for row in rows:
        row.is_read = True
    await session.commit()
    return {"marked_read": len(rows)}


@router.get("/notifications/preferences")
async def get_notification_preferences(
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> dict:
    """Get user notification preferences (FR-24)."""
    pref = await get_or_create_preferences(session, user.id)
    await session.commit()
    return {
        "email_enabled": pref.email_enabled,
        "push_enabled": pref.push_enabled,
        "sms_enabled": pref.sms_enabled,
        "salary_alerts": pref.salary_alerts,
        "split_summaries": pref.split_summaries,
        "failure_alerts": pref.failure_alerts,
    }


@router.patch("/notifications/preferences")
async def update_notification_preferences(
    body: NotificationPrefUpdate,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> dict:
    """Update user notification preferences (FR-24)."""
    pref = await get_or_create_preferences(session, user.id)
    if body.email_enabled is not None:
        pref.email_enabled = body.email_enabled
    if body.push_enabled is not None:
        pref.push_enabled = body.push_enabled
    if body.sms_enabled is not None:
        pref.sms_enabled = body.sms_enabled
    if body.salary_alerts is not None:
        pref.salary_alerts = body.salary_alerts
    if body.split_summaries is not None:
        pref.split_summaries = body.split_summaries
    if body.failure_alerts is not None:
        pref.failure_alerts = body.failure_alerts
    await session.commit()
    await session.refresh(pref)
    return {
        "email_enabled": pref.email_enabled,
        "push_enabled": pref.push_enabled,
        "sms_enabled": pref.sms_enabled,
        "salary_alerts": pref.salary_alerts,
        "split_summaries": pref.split_summaries,
        "failure_alerts": pref.failure_alerts,
    }
