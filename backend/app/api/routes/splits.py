"""Split rule configuration, manual Run Now preview/execution, and execution history routes."""

from datetime import UTC, datetime
from typing import Literal
import uuid

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.rate_limit import MONEY_ACTION, limiter
from app.api.deps import require_email_verified, require_kyc_approved
from app.core.enums import (
    AllocationMethod,
    KycStatus,
    DestinationType,
    LedgerAccountType,
    SplitExecutionStatus,
    SplitExecutionTrigger,
    SplitRuleStatus,
    TransactionStatus,
    TransactionType,
    UserRole,
)
from app.db.base import get_db
from app.db.models import (
    Beneficiary,
    LedgerTransaction,
    SplitExecution,
    SplitRule,
    User,
    Wallet,
)
from app.integrations.base import PaymentProvider
from app.integrations.provider_factory import get_payment_provider
from app.schemas.finance import (
    SplitExecutionOut,
    SplitPreviewItemOut,
    SplitPreviewOut,
    SplitRuleCreate,
    SplitRuleOut,
    SplitRuleUpdate,
)
from app.services.allocation import RuleInput, plan_salary_split
from app.services.audit import record_audit_log
from app.services.execution import execute_salary_split
from app.services.ledger import (
    get_account_balance_minor,
    get_or_create_ledger_account,
    lock_ledger_account,
)

router = APIRouter(prefix="/splits", tags=["splits"])


def get_active_payment_provider() -> PaymentProvider:
    """Dependency providing the active PaymentProvider adapter (overridable in tests)."""
    return get_payment_provider()


async def _destination_label_for_rule(session: AsyncSession, rule: SplitRule) -> str:
    if rule.destination_type == DestinationType.WALLET and rule.wallet_id:
        wallet = (await session.execute(select(Wallet).where(Wallet.id == rule.wallet_id))).scalar_one_or_none()
        return f"{wallet.name} (Wallet)" if wallet else "Deleted Wallet"
    if rule.destination_type == DestinationType.BENEFICIARY and rule.beneficiary_id:
        ben = (await session.execute(select(Beneficiary).where(Beneficiary.id == rule.beneficiary_id))).scalar_one_or_none()
        return f"{ben.name} ({ben.bank_name})" if ben else "Deleted Beneficiary"
    return "Unknown Destination"


async def _to_rule_out(session: AsyncSession, rule: SplitRule) -> SplitRuleOut:
    month_start = datetime.now(UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    allocated_month = int(
        (
            await session.execute(
                select(func.coalesce(func.sum(LedgerTransaction.amount_minor), 0)).where(
                    LedgerTransaction.split_rule_id == rule.id,
                    LedgerTransaction.status == TransactionStatus.SUCCESS,
                    LedgerTransaction.created_at >= month_start,
                )
            )
        ).scalar_one()
        or 0
    )
    return SplitRuleOut(
        id=rule.id,
        name=rule.name,
        destination_type=rule.destination_type,
        destination_id=rule.wallet_id or rule.beneficiary_id or "",
        destination_label=await _destination_label_for_rule(session, rule),
        allocation_method=rule.allocation_method,
        allocation_value=rule.allocation_value,
        priority=rule.priority,
        status=rule.status,
        allocated_this_month_minor=allocated_month,
        created_at=rule.created_at,
        updated_at=rule.updated_at,
    )


def _to_execution_out(execution: SplitExecution) -> SplitExecutionOut:
    return SplitExecutionOut(
        id=execution.id,
        reference=execution.reference,
        source_payment_ref=execution.source_payment_ref,
        trigger_type=execution.trigger_type,
        currency=execution.currency,
        salary_amount_minor=execution.salary_amount_minor,
        total_allocated_wallets_minor=execution.total_allocated_wallets_minor,
        total_transferred_beneficiaries_minor=execution.total_transferred_beneficiaries_minor,
        remaining_salary_minor=execution.remaining_salary_minor,
        status=execution.status,
        created_at=execution.created_at,
        completed_at=execution.completed_at,
        items=[
            SplitPreviewItemOut(
                rule_id=item.split_rule_id,
                rule_name=item.rule_name_snapshot,
                destination_type=item.destination_type,
                destination_label=item.destination_label_snapshot,
                priority=item.priority_snapshot,
                allocation_method=item.allocation_method_snapshot,
                allocation_value=item.allocation_value_snapshot,
                requested_amount_minor=item.requested_amount_minor,
                allocated_amount_minor=item.allocated_amount_minor,
                available_before_minor=item.available_before_minor,
                status=item.status,
                skip_reason=item.skip_reason,
            )
            for item in execution.items
        ],
    )


@router.get("/rules", response_model=list[SplitRuleOut])
async def list_split_rules(
    status_filter: Literal["all", "active", "paused"] = Query(default="all"),
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> list[SplitRuleOut]:
    """List customer Split Rules filtered by All | Active | Paused."""
    stmt = select(SplitRule).where(SplitRule.user_id == user.id)
    if status_filter == "active":
        stmt = stmt.where(SplitRule.status == SplitRuleStatus.ACTIVE)
    elif status_filter == "paused":
        stmt = stmt.where(SplitRule.status == SplitRuleStatus.PAUSED)
    stmt = stmt.order_by(SplitRule.priority.asc(), SplitRule.created_at.asc())

    rules = (await session.execute(stmt)).scalars().all()
    return [await _to_rule_out(session, r) for r in rules]


@router.post("/rules", response_model=SplitRuleOut, status_code=status.HTTP_201_CREATED)
async def create_split_rule(
    body: SplitRuleCreate,
    request: Request,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> SplitRuleOut:
    """Create a Split Rule enforcing max 1 rule per destination (FR-14, FR-15)."""
    if body.allocation_method == AllocationMethod.PERCENTAGE and body.allocation_value > 10_000:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Percentage allocation cannot exceed 100.00% (10000 basis points).",
        )

    wallet_id: str | None = None
    beneficiary_id: str | None = None

    if body.destination_type == DestinationType.WALLET:
        wallet = (
            await session.execute(
                select(Wallet).where(
                    Wallet.id == body.destination_id,
                    Wallet.user_id == user.id,
                    Wallet.is_deleted.is_(False),
                )
            )
        ).scalar_one_or_none()
        if wallet is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target wallet not found.")
        existing = (await session.execute(select(SplitRule).where(SplitRule.wallet_id == wallet.id))).scalar_one_or_none()
        if existing is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This Wallet already has a split rule configured.",
            )
        wallet_id = wallet.id
    else:
        ben = (
            await session.execute(
                select(Beneficiary).where(
                    Beneficiary.id == body.destination_id,
                    Beneficiary.user_id == user.id,
                    Beneficiary.is_deleted.is_(False),
                )
            )
        ).scalar_one_or_none()
        if ben is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target beneficiary not found.")
        existing = (
            await session.execute(select(SplitRule).where(SplitRule.beneficiary_id == ben.id))
        ).scalar_one_or_none()
        if existing is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This Beneficiary already has a split rule configured.",
            )
        beneficiary_id = ben.id

    rule = SplitRule(
        user_id=user.id,
        name=body.name.strip(),
        destination_type=body.destination_type,
        wallet_id=wallet_id,
        beneficiary_id=beneficiary_id,
        allocation_method=body.allocation_method,
        allocation_value=body.allocation_value,
        priority=body.priority,
        # FR-06/FR-16: only KYC-approved users may activate; otherwise the rule is kept as a draft.
        status=(
            SplitRuleStatus.ACTIVE
            if body.activate and user.kyc_status == KycStatus.APPROVED
            else SplitRuleStatus.DRAFT
        ),
    )
    session.add(rule)
    try:
        await session.flush()
    except IntegrityError as exc:
        await session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Destination already has an assigned split rule.",
        ) from exc

    await record_audit_log(
        session,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="split_rule.create",
        resource_type="split_rule",
        resource_id=rule.id,
        details={"priority": rule.priority, "status": rule.status.value},
        ip_address=request.client.host if request.client else None,
    )
    await session.commit()
    await session.refresh(rule)
    return await _to_rule_out(session, rule)


@router.patch("/rules/{rule_id}", response_model=SplitRuleOut)
async def update_split_rule(
    rule_id: str,
    body: SplitRuleUpdate,
    request: Request,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> SplitRuleOut:
    """Update split rule amount, percentage, priority, or status (Active/Paused, FR-17)."""
    rule = (
        await session.execute(select(SplitRule).where(SplitRule.id == rule_id, SplitRule.user_id == user.id))
    ).scalar_one_or_none()
    if rule is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Split rule not found.")

    next_method = body.allocation_method or rule.allocation_method
    next_value = body.allocation_value if body.allocation_value is not None else rule.allocation_value
    if next_method == AllocationMethod.PERCENTAGE and next_value > 10_000:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Percentage allocation cannot exceed 100.00% (10000 basis points).",
        )

    if body.name is not None:
        rule.name = body.name.strip()
    if body.allocation_method is not None:
        rule.allocation_method = body.allocation_method
    if body.allocation_value is not None:
        rule.allocation_value = body.allocation_value
    if body.priority is not None:
        rule.priority = body.priority
    if body.status is not None:
        if body.status == SplitRuleStatus.ACTIVE and user.kyc_status != KycStatus.APPROVED:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Complete identity verification (KYC) to activate split rules. Your rule is saved as a draft.",
            )
        rule.status = body.status

    await record_audit_log(
        session,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="split_rule.update",
        resource_type="split_rule",
        resource_id=rule.id,
        details={"status": rule.status.value, "priority": rule.priority},
        ip_address=request.client.host if request.client else None,
    )
    await session.commit()
    await session.refresh(rule)
    return await _to_rule_out(session, rule)


@router.delete("/rules/{rule_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_split_rule(
    rule_id: str,
    request: Request,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> None:
    """Delete a Split Rule (historical execution snapshots remain intact)."""
    rule = (
        await session.execute(select(SplitRule).where(SplitRule.id == rule_id, SplitRule.user_id == user.id))
    ).scalar_one_or_none()
    if rule is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Split rule not found.")

    await record_audit_log(
        session,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="split_rule.delete",
        resource_type="split_rule",
        resource_id=rule.id,
        ip_address=request.client.host if request.client else None,
    )
    await session.delete(rule)
    await session.commit()


async def _latest_confirmed_salary_minor(session: AsyncSession, user_id: str) -> int | None:
    """Amount of the most recent confirmed salary pay-in: the percentage base for Run Now (FR-15)."""
    return (
        await session.execute(
            select(LedgerTransaction.amount_minor)
            .where(
                LedgerTransaction.user_id == user_id,
                LedgerTransaction.tx_type == TransactionType.SALARY_RECEIVED,
                LedgerTransaction.status == TransactionStatus.SUCCESS,
            )
            .order_by(LedgerTransaction.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


async def _build_rule_inputs(session: AsyncSession, user_id: str) -> list[RuleInput]:
    rules = (
        await session.execute(
            select(SplitRule).where(SplitRule.user_id == user_id, SplitRule.status == SplitRuleStatus.ACTIVE)
        )
    ).scalars().all()
    wallets = {
        w.id: w
        for w in (await session.execute(select(Wallet).where(Wallet.user_id == user_id, Wallet.is_deleted.is_(False))))
        .scalars()
        .all()
    }
    beneficiaries = {
        b.id: b
        for b in (
            await session.execute(
                select(Beneficiary).where(Beneficiary.user_id == user_id, Beneficiary.is_deleted.is_(False))
            )
        )
        .scalars()
        .all()
    }

    inputs: list[RuleInput] = []
    for r in rules:
        if r.destination_type == DestinationType.WALLET and r.wallet_id in wallets:
            w = wallets[r.wallet_id]
            inputs.append(
                RuleInput(
                    rule_id=r.id,
                    rule_name=r.name,
                    destination_type=DestinationType.WALLET,
                    destination_id=w.id,
                    destination_label=f"{w.name} (Wallet)",
                    allocation_method=r.allocation_method,
                    allocation_value=r.allocation_value,
                    priority=r.priority,
                    created_at=r.created_at,
                )
            )
        elif r.destination_type == DestinationType.BENEFICIARY and r.beneficiary_id in beneficiaries:
            b = beneficiaries[r.beneficiary_id]
            inputs.append(
                RuleInput(
                    rule_id=r.id,
                    rule_name=r.name,
                    destination_type=DestinationType.BENEFICIARY,
                    destination_id=b.id,
                    destination_label=f"{b.name} ({b.bank_name})",
                    allocation_method=r.allocation_method,
                    allocation_value=r.allocation_value,
                    priority=r.priority,
                    created_at=r.created_at,
                )
            )
    return inputs


@router.get("/run-now/preview", response_model=SplitPreviewOut)
async def preview_run_now(
    user: User = Depends(require_kyc_approved),
    session: AsyncSession = Depends(get_db),
) -> SplitPreviewOut:
    """Preview priority-ordered split allocation against current Salary Account balance (FR-18)."""
    salary_acct = await get_or_create_ledger_account(
        session,
        account_type=LedgerAccountType.USER_SALARY_COLLECTION,
        currency=user.default_currency,
        name=f"Salary Account - {user.first_name} {user.last_name}",
        user_id=user.id,
    )
    available_minor = await get_account_balance_minor(session, salary_acct.id)
    if available_minor <= 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No unallocated salary funds are available to split yet.",
        )
    # FR-15: percentages use the original confirmed salary payment, never a self-declared figure.
    salary_base = await _latest_confirmed_salary_minor(session, user.id) or available_minor
    rule_inputs = await _build_rule_inputs(session, user.id)

    plan = plan_salary_split(
        original_salary_minor=salary_base,
        available_funds_minor=available_minor,
        rules=rule_inputs,
    )
    return SplitPreviewOut(
        currency=user.default_currency,
        available_salary_minor=available_minor,
        total_wallets_minor=plan.total_allocated_wallets_minor,
        total_beneficiaries_minor=plan.total_allocated_beneficiaries_minor,
        remaining_after_minor=plan.remaining_salary_minor,
        items=[
            SplitPreviewItemOut(
                rule_id=item.rule.rule_id,
                rule_name=item.rule.rule_name,
                destination_type=item.rule.destination_type,
                destination_label=item.rule.destination_label,
                priority=item.rule.priority,
                allocation_method=item.rule.allocation_method,
                allocation_value=item.rule.allocation_value,
                requested_amount_minor=item.requested_amount_minor,
                allocated_amount_minor=item.allocated_amount_minor,
                available_before_minor=item.available_before_minor,
                status=item.status,
                skip_reason=item.skip_reason,
            )
            for item in plan.items
        ],
    )


@router.post("/run-now", response_model=SplitExecutionOut)
@limiter.limit(MONEY_ACTION)
async def run_split_now(
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    user: User = Depends(require_kyc_approved),
    session: AsyncSession = Depends(get_db),
    provider: PaymentProvider = Depends(get_active_payment_provider),
) -> SplitExecutionOut:
    """Manually run active Split Rules against available Salary Account balance with duplicate prevention (FR-18)."""
    # Serialise with webhook-triggered and other manual runs for this user (FR-18/FR-28).
    salary_ledger = await get_or_create_ledger_account(
        session,
        account_type=LedgerAccountType.USER_SALARY_COLLECTION,
        currency=user.default_currency,
        name=f"Salary Account - {user.first_name} {user.last_name}",
        user_id=user.id,
    )
    await lock_ledger_account(session, salary_ledger.id)
    pending_exec = (
        await session.execute(
            select(SplitExecution.id)
            .where(
                SplitExecution.user_id == user.id,
                SplitExecution.status == SplitExecutionStatus.PENDING,
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if pending_exec is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A split execution is already pending for your account.",
        )

    latest_credit = (
        await session.execute(
            select(LedgerTransaction)
            .where(
                LedgerTransaction.user_id == user.id,
                LedgerTransaction.tx_type.in_(
                    [TransactionType.SALARY_RECEIVED, TransactionType.WALLET_TO_SALARY]
                ),
                LedgerTransaction.status == TransactionStatus.SUCCESS,
            )
            .order_by(LedgerTransaction.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    if latest_credit is not None:
        source_ref = f"MANUAL-{latest_credit.reference}"
        existing_execs = (
            await session.execute(
                select(SplitExecution)
                .options(selectinload(SplitExecution.items))
                .where(
                    SplitExecution.user_id == user.id,
                    SplitExecution.source_payment_ref.in_([latest_credit.reference, source_ref]),
                )
            )
        ).scalars().all()
        if any(
            ex.source_payment_ref == source_ref or len(ex.items) > 0
            for ex in existing_execs
        ):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Split rules have already been executed for your latest salary credit.",
            )
    else:
        source_ref = f"MANUAL-{uuid.uuid4().hex[:10].upper()}"

    if idempotency_key:
        existing_idem = (
            await session.execute(
                select(SplitExecution)
                .options(selectinload(SplitExecution.items))
                .where(
                    SplitExecution.user_id == user.id,
                    SplitExecution.pay_cycle_key == f"idem:{idempotency_key}",
                )
            )
        ).scalar_one_or_none()
        if existing_idem is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Duplicate Run Now request detected for this Idempotency-Key.",
            )

    active_rule_count = (
        await session.execute(
            select(func.count(SplitRule.id)).where(
                SplitRule.user_id == user.id,
                SplitRule.status == SplitRuleStatus.ACTIVE,
            )
        )
    ).scalar_one()
    if not active_rule_count:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Activate at least one split rule before running a split.",
        )

    try:
        execution = await execute_salary_split(
            session,
            user=user,
            source_payment_ref=source_ref,
            original_salary_minor=await _latest_confirmed_salary_minor(session, user.id),
            trigger_type=SplitExecutionTrigger.MANUAL,
            pay_cycle_key=f"idem:{idempotency_key}" if idempotency_key else None,
            payment_provider=provider,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except IntegrityError as exc:
        await session.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Duplicate split execution prevented.",
        ) from exc

    await record_audit_log(
        session,
        actor_id=user.id,
        actor_role=UserRole.CUSTOMER.value,
        action="split.run_now",
        resource_type="split_execution",
        resource_id=execution.id,
        details={"reference": execution.reference, "status": execution.status.value},
        ip_address=request.client.host if request.client else None,
    )
    await session.commit()

    loaded = (
        await session.execute(
            select(SplitExecution)
            .options(selectinload(SplitExecution.items))
            .where(SplitExecution.id == execution.id)
        )
    ).scalar_one()
    return _to_execution_out(loaded)


@router.get("/executions", response_model=list[SplitExecutionOut])
async def list_split_executions(
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> list[SplitExecutionOut]:
    """List past SplitExecution records with per-rule breakdowns (FR-20)."""
    executions = (
        await session.execute(
            select(SplitExecution)
            .options(selectinload(SplitExecution.items))
            .where(SplitExecution.user_id == user.id)
            .order_by(SplitExecution.created_at.desc())
            .limit(50)
        )
    ).scalars().all()
    return [_to_execution_out(ex) for ex in executions]


@router.get("/executions/{execution_id}", response_model=SplitExecutionOut)
async def get_split_execution(
    execution_id: str,
    user: User = Depends(require_email_verified),
    session: AsyncSession = Depends(get_db),
) -> SplitExecutionOut:
    """Get itemized breakdown of a specific SplitExecution (FR-20)."""
    execution = (
        await session.execute(
            select(SplitExecution)
            .options(selectinload(SplitExecution.items))
            .where(SplitExecution.id == execution_id, SplitExecution.user_id == user.id)
        )
    ).scalar_one_or_none()
    if execution is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Split execution not found.")
    return _to_execution_out(execution)
