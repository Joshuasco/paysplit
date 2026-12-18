"""End-to-end salary pay-in, split execution, transfer dispatch, and webhook reconciliation."""

from datetime import UTC, datetime
import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.enums import (
    DestinationType,
    KycStatus,
    LedgerAccountType,
    LedgerEntryDirection,
    SplitExecutionStatus,
    SplitExecutionTrigger,
    SplitItemStatus,
    SplitRuleStatus,
    TransactionStatus,
    TransactionType,
)
from app.db.models import (
    AdminPayInRequest,
    Beneficiary,
    LedgerTransaction,
    SplitExecution,
    SplitExecutionItem,
    SplitRule,
    User,
    Wallet,
)
from app.integrations.base import PaymentProvider
from app.integrations.hepaid import HePaidApiError
from app.integrations.monnify import MonnifyApiError
from app.integrations.provider_factory import get_payment_provider
from app.services.allocation import RuleInput, plan_salary_split
from app.services.ledger import (
    LedgerPostingLeg,
    get_account_balance_minor,
    get_or_create_ledger_account,
    lock_ledger_account,
    post_balanced_transaction,
)
from app.services.notifications import dispatch_notification


def _derive_execution_status(items: list[SplitExecutionItem]) -> SplitExecutionStatus:
    """Compute aggregate SplitExecutionStatus per PRD FR-19."""
    if not items:
        return SplitExecutionStatus.SUCCESSFUL
    statuses = {item.status for item in items}
    if SplitItemStatus.PENDING in statuses or SplitItemStatus.RETRYING in statuses:
        return SplitExecutionStatus.PENDING
    success_count = sum(1 for i in items if i.status == SplitItemStatus.SUCCESS)
    if success_count == len(items):
        return SplitExecutionStatus.SUCCESSFUL
    if success_count > 0:
        return SplitExecutionStatus.PARTIALLY_COMPLETED
    return SplitExecutionStatus.FAILED


async def record_salary_pay_in(
    session: AsyncSession,
    *,
    user: User,
    amount_minor: int,
    currency: str,
    provider_reference: str,
    sender_name: str = "Employer Payroll",
    trigger_type: SplitExecutionTrigger = SplitExecutionTrigger.AUTOMATIC,
    pay_cycle_key: str | None = None,
    initiated_by_admin_id: str | None = None,
    payment_provider: PaymentProvider | None = None,
) -> tuple[LedgerTransaction, SplitExecution | None]:
    """Idempotently credit user's salary account on confirmed pay-in and run active split rules."""
    existing_tx = (
        await session.execute(select(LedgerTransaction).where(LedgerTransaction.reference == provider_reference))
    ).scalar_one_or_none()
    if existing_tx is not None:
        existing_exec = (
            await session.execute(
                select(SplitExecution).where(SplitExecution.source_payment_ref == provider_reference)
            )
        ).scalar_one_or_none()
        return existing_tx, existing_exec

    # FR-32: a credit that answers an open admin test pay-in request becomes an admin test run.
    # It is still confirmed only by the provider event that called us (webhook / reconciliation).
    admin_request = None
    if trigger_type == SplitExecutionTrigger.AUTOMATIC:
        admin_request = (
            await session.execute(
                select(AdminPayInRequest)
                .where(
                    AdminPayInRequest.user_id == user.id,
                    AdminPayInRequest.status == "awaiting_payment",
                    AdminPayInRequest.expires_at > datetime.now(UTC),
                    AdminPayInRequest.currency == currency,
                )
                .order_by(AdminPayInRequest.created_at.asc())
                .limit(1)
                .with_for_update()
            )
        ).scalar_one_or_none()
        if admin_request is not None:
            trigger_type = SplitExecutionTrigger.ADMIN_TEST
            initiated_by_admin_id = admin_request.admin_id
            # split_executions.pay_cycle_key is VARCHAR(32): "test:" + 27 hex chars of the request id.
            pay_cycle_key = f"test:{admin_request.id.replace('-', '')[:27]}"

    provider_acct = await get_or_create_ledger_account(
        session,
        account_type=LedgerAccountType.PROVIDER_SETTLEMENT,
        currency=currency,
        name="HePaid Provider Settlement",
    )
    salary_acct = await get_or_create_ledger_account(
        session,
        account_type=LedgerAccountType.USER_SALARY_COLLECTION,
        currency=currency,
        name=f"Salary Account - {user.first_name} {user.last_name}",
        user_id=user.id,
    )

    salary_tx = await post_balanced_transaction(
        session,
        user_id=user.id,
        reference=provider_reference,
        tx_type=TransactionType.SALARY_RECEIVED,
        status=TransactionStatus.SUCCESS,
        currency=currency,
        amount_minor=amount_minor,
        source_label=sender_name,
        destination_label="Salary Collection Account",
        category_label="Salary (Test pay-in)" if admin_request else "Salary",
        provider_reference=provider_reference,
        metadata_json=(
            {"admin_test": True, "admin_payin_request_id": admin_request.id, "admin_id": admin_request.admin_id}
            if admin_request
            else None
        ),
        legs=[
            LedgerPostingLeg(provider_acct.id, LedgerEntryDirection.DEBIT, amount_minor),
            LedgerPostingLeg(salary_acct.id, LedgerEntryDirection.CREDIT, amount_minor),
        ],
    )

    await dispatch_notification(
        session,
        user=user,
        event_type="salary_received",
        title="Salary Received",
        body=f"Confirmed salary pay-in of {currency} {amount_minor / 100:,.2f} received in your collection account.",
        dedup_key=f"salary-received:{provider_reference}",
    )

    execution = await execute_salary_split(
        session,
        user=user,
        source_payment_ref=provider_reference,
        original_salary_minor=amount_minor,
        trigger_type=trigger_type,
        pay_cycle_key=pay_cycle_key,
        initiated_by_admin_id=initiated_by_admin_id,
        payment_provider=payment_provider,
    )
    if admin_request is not None:
        admin_request.status = "confirmed"
        admin_request.received_amount_minor = amount_minor
        admin_request.provider_payment_reference = provider_reference
        admin_request.split_execution_id = execution.id if execution else None
        admin_request.confirmed_at = datetime.now(UTC)
        await session.flush()
    return salary_tx, execution


async def execute_salary_split(
    session: AsyncSession,
    *,
    user: User,
    source_payment_ref: str,
    original_salary_minor: int | None = None,
    trigger_type: SplitExecutionTrigger = SplitExecutionTrigger.MANUAL,
    pay_cycle_key: str | None = None,
    initiated_by_admin_id: str | None = None,
    payment_provider: PaymentProvider | None = None,
) -> SplitExecution:
    """Execute user's active split rules in priority order against available salary funds."""
    if user.kyc_status != KycStatus.APPROVED:
        raise PermissionError("User KYC must be approved before executing salary splits.")

    salary_acct = await get_or_create_ledger_account(
        session,
        account_type=LedgerAccountType.USER_SALARY_COLLECTION,
        currency=user.default_currency,
        name=f"Salary Account - {user.first_name} {user.last_name}",
        user_id=user.id,
    )
    # Serialise all executions for this user BEFORE duplicate checks and balance reads, so a
    # concurrent Run Now / webhook / missed-run sweep waits and then sees committed state.
    await lock_ledger_account(session, salary_acct.id)

    # Guard against duplicate split execution for the same payment or pay cycle (FR-18, FR-28).
    existing_by_source = (
        await session.execute(select(SplitExecution).where(SplitExecution.source_payment_ref == source_payment_ref))
    ).scalar_one_or_none()
    if existing_by_source is not None:
        return existing_by_source

    if pay_cycle_key:
        existing_by_cycle = (
            await session.execute(
                select(SplitExecution).where(
                    SplitExecution.user_id == user.id,
                    SplitExecution.pay_cycle_key == pay_cycle_key,
                )
            )
        ).scalar_one_or_none()
        if existing_by_cycle is not None:
            return existing_by_cycle

    available_minor = await get_account_balance_minor(session, salary_acct.id)
    if available_minor <= 0:
        raise ValueError("No available salary funds to split.")

    salary_base = original_salary_minor or available_minor

    # Load active rules
    rules = (
        await session.execute(
            select(SplitRule).where(SplitRule.user_id == user.id, SplitRule.status == SplitRuleStatus.ACTIVE)
        )
    ).scalars().all()

    wallet_map: dict[str, Wallet] = {
        w.id: w
        for w in (await session.execute(select(Wallet).where(Wallet.user_id == user.id, Wallet.is_deleted.is_(False))))
        .scalars()
        .all()
    }
    ben_map: dict[str, Beneficiary] = {
        b.id: b
        for b in (
            await session.execute(select(Beneficiary).where(Beneficiary.user_id == user.id, Beneficiary.is_deleted.is_(False)))
        )
        .scalars()
        .all()
    }

    rule_inputs: list[RuleInput] = []
    for r in rules:
        if r.destination_type == DestinationType.WALLET and r.wallet_id in wallet_map:
            w = wallet_map[r.wallet_id]
            rule_inputs.append(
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
        elif r.destination_type == DestinationType.BENEFICIARY and r.beneficiary_id in ben_map:
            b = ben_map[r.beneficiary_id]
            rule_inputs.append(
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

    plan = plan_salary_split(
        original_salary_minor=salary_base,
        available_funds_minor=available_minor,
        rules=rule_inputs,
    )

    exec_ref = f"SPLIT-{uuid.uuid4().hex[:12].upper()}"
    execution = SplitExecution(
        user_id=user.id,
        reference=exec_ref,
        source_payment_ref=source_payment_ref,
        pay_cycle_key=pay_cycle_key,
        trigger_type=trigger_type,
        initiated_by_admin_id=initiated_by_admin_id,
        currency=user.default_currency,
        salary_amount_minor=salary_base,
        remaining_salary_minor=available_minor,
        status=SplitExecutionStatus.PENDING,
    )
    session.add(execution)
    await session.flush()

    clearing_acct = await get_or_create_ledger_account(
        session,
        account_type=LedgerAccountType.EXTERNAL_CLEARING,
        currency=user.default_currency,
        name="External Transfer Clearing",
    )
    payout_acct = await get_or_create_ledger_account(
        session,
        account_type=LedgerAccountType.EXTERNAL_PAYOUT,
        currency=user.default_currency,
        name="External Beneficiary Payouts",
    )

    provider = payment_provider or get_payment_provider()
    items_created: list[SplitExecutionItem] = []
    wallet_allocated = 0
    ben_allocated = 0

    for idx, planned in enumerate(plan.items):
        idem_key = f"{exec_ref}-R{idx}-{planned.rule.rule_id}"
        item = SplitExecutionItem(
            split_execution_id=execution.id,
            split_rule_id=planned.rule.rule_id,
            rule_name_snapshot=planned.rule.rule_name,
            destination_type=planned.rule.destination_type,
            destination_id=planned.rule.destination_id,
            destination_label_snapshot=planned.rule.destination_label,
            priority_snapshot=planned.rule.priority,
            allocation_method_snapshot=planned.rule.allocation_method,
            allocation_value_snapshot=planned.rule.allocation_value,
            requested_amount_minor=planned.requested_amount_minor,
            allocated_amount_minor=planned.allocated_amount_minor,
            available_before_minor=planned.available_before_minor,
            status=planned.status,
            skip_reason=planned.skip_reason,
            idempotency_key=idem_key,
        )
        session.add(item)
        await session.flush()
        items_created.append(item)

        if planned.status == SplitItemStatus.SKIPPED_INSUFFICIENT_FUNDS:
            continue

        amt = planned.allocated_amount_minor
        if planned.rule.destination_type == DestinationType.WALLET:
            wallet = wallet_map[planned.rule.destination_id]
            w_acct = await get_or_create_ledger_account(
                session,
                account_type=LedgerAccountType.USER_WALLET,
                currency=wallet.currency,
                name=wallet.name,
                user_id=user.id,
                wallet_id=wallet.id,
            )
            tx = await post_balanced_transaction(
                session,
                user_id=user.id,
                reference=f"PAY-{exec_ref}-{idx+1:02d}",
                tx_type=TransactionType.WALLET_ALLOCATION,
                status=TransactionStatus.SUCCESS,
                currency=wallet.currency,
                amount_minor=amt,
                source_label="Salary Collection Account",
                destination_label=wallet.name,
                category_label=wallet.category.value,
                split_execution_id=execution.id,
                split_rule_id=planned.rule.rule_id,
                legs=[
                    LedgerPostingLeg(salary_acct.id, LedgerEntryDirection.DEBIT, amt),
                    LedgerPostingLeg(w_acct.id, LedgerEntryDirection.CREDIT, amt),
                ],
            )
            item.ledger_transaction_id = tx.id
            item.status = SplitItemStatus.SUCCESS
            wallet_allocated += amt
        else:
            ben = ben_map[planned.rule.destination_id]
            tx_ref = f"PAY-{exec_ref}-{idx+1:02d}"
            # Commit funds to clearing first so they cannot be double-spent
            tx = await post_balanced_transaction(
                session,
                user_id=user.id,
                reference=tx_ref,
                tx_type=TransactionType.BENEFICIARY_TRANSFER,
                status=TransactionStatus.PENDING,
                currency=user.default_currency,
                amount_minor=amt,
                source_label="Salary Collection Account",
                destination_label=f"Transfer to {ben.name}",
                category_label=ben.category.value,
                provider_reference=tx_ref,
                split_execution_id=execution.id,
                split_rule_id=planned.rule.rule_id,
                legs=[
                    LedgerPostingLeg(salary_acct.id, LedgerEntryDirection.DEBIT, amt),
                    LedgerPostingLeg(clearing_acct.id, LedgerEntryDirection.CREDIT, amt),
                ],
            )
            item.ledger_transaction_id = tx.id
            item.provider_transfer_ref = tx_ref

            try:
                tr_res = await provider.initiate_transfer(
                    reference=tx_ref,
                    idempotency_key=idem_key,
                    amount_minor=amt,
                    currency=user.default_currency,
                    bank_code=ben.bank_code,
                    account_number=ben.account_number,
                    account_name=ben.account_name,
                    narration=ben.narration or f"PaySplit: {planned.rule.rule_name}",
                    metadata={"splitExecutionId": execution.id, "ruleId": planned.rule.rule_id},
                )
                tx.fee_minor = tr_res.fee_minor
                if tr_res.status == TransactionStatus.SUCCESS:
                    await post_balanced_transaction(
                        session,
                        user_id=user.id,
                        reference=f"{tx_ref}-SETTLE",
                        tx_type=TransactionType.BENEFICIARY_TRANSFER,
                        status=TransactionStatus.SUCCESS,
                        currency=user.default_currency,
                        amount_minor=amt,
                        source_label="External Transfer Clearing",
                        destination_label=ben.name,
                        category_label=ben.category.value,
                        provider_reference=tx_ref,
                        split_execution_id=execution.id,
                        split_rule_id=planned.rule.rule_id,
                        legs=[
                            LedgerPostingLeg(clearing_acct.id, LedgerEntryDirection.DEBIT, amt),
                            LedgerPostingLeg(payout_acct.id, LedgerEntryDirection.CREDIT, amt),
                        ],
                    )
                    tx.status = TransactionStatus.SUCCESS
                    item.status = SplitItemStatus.SUCCESS
                    ben_allocated += amt
                    await dispatch_notification(
                        session,
                        user=user,
                        event_type="disbursement_receipt",
                        title="Transfer Completed",
                        body=f"Your transfer of {user.default_currency} {amt / 100:,.2f} to {ben.name} succeeded. Reference: {tx_ref}.",
                        dedup_key=f"transfer-success:{tx_ref}",
                    )
                elif tr_res.status == TransactionStatus.FAILED:
                    await _reverse_failed_clearing_tx(session, user=user, tx=tx, clearing_acct_id=clearing_acct.id, salary_acct_id=salary_acct.id, reason=tr_res.failure_reason)
                    item.status = SplitItemStatus.FAILED
                    item.allocated_amount_minor = 0
                    item.skip_reason = tr_res.failure_reason
                else:
                    item.status = SplitItemStatus.PENDING
            except Exception as exc:  # noqa: BLE001 - provider adapters raise varied errors
                if is_definite_provider_rejection(exc):
                    # Provider definitively refused the instruction: nothing was sent, reverse cleanly.
                    await _reverse_failed_clearing_tx(session, user=user, tx=tx, clearing_acct_id=clearing_acct.id, salary_acct_id=salary_acct.id, reason=str(exc))
                    item.status = SplitItemStatus.FAILED
                    item.allocated_amount_minor = 0
                    item.skip_reason = str(exc)
                else:
                    # Timeout / 5xx / rate-limit: outcome unknown. Funds stay committed in clearing and the
                    # reconciliation job resolves it before any retry (FR-28: never pay twice).
                    item.status = SplitItemStatus.RETRYING
                    item.skip_reason = "Awaiting provider confirmation"
                    tx.status = TransactionStatus.RETRYING
                    await dispatch_notification(
                        session,
                        user=user,
                        event_type="transfer_retrying",
                        title="Transfer Awaiting Confirmation",
                        body=(
                            f"Your transfer {tx_ref} to {ben.name} is awaiting confirmation from the payment provider. "
                            "It will not be sent twice; we will update you once it settles."
                        ),
                        dedup_key=f"transfer-retrying:{tx_ref}",
                    )

    skipped = [i for i in items_created if i.status == SplitItemStatus.SKIPPED_INSUFFICIENT_FUNDS]
    if skipped:
        cur = user.default_currency
        details = "; ".join(
            f"{i.rule_name_snapshot} (requested {cur} {i.requested_amount_minor / 100:,.2f}, "
            f"available {cur} {i.available_before_minor / 100:,.2f})"
            for i in skipped
        )
        await dispatch_notification(
            session,
            user=user,
            event_type="insufficient_funds",
            title="Some split rules were skipped",
            body=f"Split run {exec_ref} skipped {len(skipped)} rule(s) for insufficient funds: {details}.",
            dedup_key=f"insufficient-funds:{execution.id}",
        )

    execution.total_allocated_wallets_minor = wallet_allocated
    execution.total_transferred_beneficiaries_minor = ben_allocated
    execution.remaining_salary_minor = await get_account_balance_minor(session, salary_acct.id)
    execution.status = _derive_execution_status(items_created)
    if execution.status != SplitExecutionStatus.PENDING:
        execution.completed_at = datetime.now(UTC)

    await dispatch_notification(
        session,
        user=user,
        event_type="split_executed",
        title=f"Salary Split {execution.status.value.replace('_', ' ').title()}",
        body=(
            f"Split run {execution.reference}: {user.default_currency} {wallet_allocated / 100:,.2f} to wallets, "
            f"{user.default_currency} {ben_allocated / 100:,.2f} to beneficiaries, "
            f"{user.default_currency} {execution.remaining_salary_minor / 100:,.2f} remaining."
        ),
        dedup_key=f"split-summary:{execution.id}",
    )
    await session.flush()
    return execution


async def _reverse_failed_clearing_tx(
    session: AsyncSession,
    *,
    user: User,
    tx: LedgerTransaction,
    clearing_acct_id: str,
    salary_acct_id: str,
    reason: str | None,
) -> None:
    """Return committed clearing funds back to salary collection account via compensating ledger entry."""
    tx.status = TransactionStatus.FAILED
    tx.failure_reason = reason
    await post_balanced_transaction(
        session,
        user_id=user.id,
        reference=f"{tx.reference}-REV",
        tx_type=TransactionType.REFUND_REVERSAL,
        status=TransactionStatus.REVERSED,
        currency=tx.currency,
        amount_minor=tx.amount_minor,
        source_label="External Transfer Clearing",
        destination_label="Salary Collection Account",
        category_label="Reversal",
        provider_reference=tx.provider_reference,
        split_execution_id=tx.split_execution_id,
        split_rule_id=tx.split_rule_id,
        failure_reason=reason,
        legs=[
            LedgerPostingLeg(clearing_acct_id, LedgerEntryDirection.DEBIT, tx.amount_minor),
            LedgerPostingLeg(salary_acct_id, LedgerEntryDirection.CREDIT, tx.amount_minor),
        ],
    )
    await dispatch_notification(
        session,
        user=user,
        event_type="transfer_failed",
        title="Beneficiary Transfer Failed",
        body=f"Transfer {tx.reference} failed ({reason or 'provider rejected'}) and funds were returned to your salary account.",
        dedup_key=f"transfer-failed:{tx.reference}",
    )


async def reconcile_transfer_event(
    session: AsyncSession,
    *,
    transfer_reference: str,
    new_status: TransactionStatus,
    failure_reason: str | None = None,
) -> SplitExecutionItem | None:
    """Reconcile an asynchronous HePaid transfer webhook against SplitExecutionItem & Ledger."""
    item = (
        await session.execute(
            select(SplitExecutionItem).where(SplitExecutionItem.provider_transfer_ref == transfer_reference)
        )
    ).scalar_one_or_none()
    if item is None or item.status in {SplitItemStatus.SUCCESS, SplitItemStatus.FAILED}:
        return item

    execution = (
        await session.execute(select(SplitExecution).where(SplitExecution.id == item.split_execution_id))
    ).scalar_one()
    user = (await session.execute(select(User).where(User.id == execution.user_id))).scalar_one()
    tx = (
        await session.execute(select(LedgerTransaction).where(LedgerTransaction.id == item.ledger_transaction_id))
    ).scalar_one()

    clearing_acct = await get_or_create_ledger_account(
        session, account_type=LedgerAccountType.EXTERNAL_CLEARING, currency=tx.currency, name="External Transfer Clearing"
    )
    salary_acct = await get_or_create_ledger_account(
        session,
        account_type=LedgerAccountType.USER_SALARY_COLLECTION,
        currency=tx.currency,
        name=f"Salary Account - {user.first_name} {user.last_name}",
        user_id=user.id,
    )
    payout_acct = await get_or_create_ledger_account(
        session, account_type=LedgerAccountType.EXTERNAL_PAYOUT, currency=tx.currency, name="External Beneficiary Payouts"
    )

    if new_status == TransactionStatus.SUCCESS:
        await post_balanced_transaction(
            session,
            user_id=user.id,
            reference=f"{tx.reference}-SETTLE",
            tx_type=TransactionType.BENEFICIARY_TRANSFER,
            status=TransactionStatus.SUCCESS,
            currency=tx.currency,
            amount_minor=tx.amount_minor,
            source_label="External Transfer Clearing",
            destination_label=item.destination_label_snapshot,
            category_label=tx.category_label,
            provider_reference=transfer_reference,
            split_execution_id=execution.id,
            split_rule_id=item.split_rule_id,
            legs=[
                LedgerPostingLeg(clearing_acct.id, LedgerEntryDirection.DEBIT, tx.amount_minor),
                LedgerPostingLeg(payout_acct.id, LedgerEntryDirection.CREDIT, tx.amount_minor),
            ],
        )
        tx.status = TransactionStatus.SUCCESS
        item.status = SplitItemStatus.SUCCESS
        execution.total_transferred_beneficiaries_minor += tx.amount_minor
        await dispatch_notification(
            session,
            user=user,
            event_type="disbursement_receipt",
            title="Transfer Completed",
            body=f"Your transfer of {tx.currency} {tx.amount_minor / 100:,.2f} to {item.destination_label_snapshot} succeeded.",
            dedup_key=f"transfer-success:{tx.reference}",
        )
    elif new_status in {TransactionStatus.FAILED, TransactionStatus.REVERSED}:
        await _reverse_failed_clearing_tx(
            session,
            user=user,
            tx=tx,
            clearing_acct_id=clearing_acct.id,
            salary_acct_id=salary_acct.id,
            reason=failure_reason,
        )
        item.status = SplitItemStatus.FAILED
        item.allocated_amount_minor = 0
        item.skip_reason = failure_reason

    all_items = (
        await session.execute(select(SplitExecutionItem).where(SplitExecutionItem.split_execution_id == execution.id))
    ).scalars().all()
    execution.remaining_salary_minor = await get_account_balance_minor(session, salary_acct.id)
    execution.status = _derive_execution_status(list(all_items))
    if execution.status != SplitExecutionStatus.PENDING:
        execution.completed_at = datetime.now(UTC)
    await session.flush()
    return item


# HTTP statuses that do NOT prove the provider rejected the instruction (timeouts, duplicates, throttling).
_UNCERTAIN_4XX = frozenset({408, 409, 425, 429})
MAX_TRANSFER_RESUBMISSIONS = 3


def is_definite_provider_rejection(exc: Exception) -> bool:
    """True only when the payment provider definitively refused the request (non-retryable 4xx)."""
    code = getattr(exc, "status_code", None)
    return (
        isinstance(exc, (HePaidApiError, MonnifyApiError))
        and isinstance(code, int)
        and 400 <= code < 500
        and code not in _UNCERTAIN_4XX
    )


def _is_provider_not_found(exc: Exception) -> bool:
    return isinstance(exc, (HePaidApiError, MonnifyApiError)) and getattr(exc, "status_code", None) == 404


async def reconcile_or_retry_transfer(
    session: AsyncSession,
    *,
    item: SplitExecutionItem,
    provider: PaymentProvider,
) -> None:
    """Resolve an uncertain beneficiary transfer against the provider's record of truth (FR-28).

    1. Ask the provider for the transfer's status first. Never retry blindly.
    2. A final status (success / failed / reversed) is applied through `reconcile_transfer_event`.
    3. Only if the provider confirms it has NO record of the reference is it re-submitted, with the
       SAME reference and idempotency key, so a beneficiary can never be paid twice.
    4. After `MAX_TRANSFER_RESUBMISSIONS` the transfer is failed and funds return to the salary account.
    """
    ref = item.provider_transfer_ref
    if not ref:
        return
    try:
        result = await provider.get_transfer_status(reference=ref)
    except Exception as exc:  # noqa: BLE001
        if not _is_provider_not_found(exc):
            return  # provider unreachable: leave as-is, the next sweep tries again
        if item.retry_count >= MAX_TRANSFER_RESUBMISSIONS:
            await reconcile_transfer_event(
                session,
                transfer_reference=ref,
                new_status=TransactionStatus.FAILED,
                failure_reason=f"Transfer could not be confirmed after {item.retry_count} re-submissions",
            )
            return
        execution = await session.get(SplitExecution, item.split_execution_id)
        ben = await session.get(Beneficiary, item.destination_id)
        if execution is None or ben is None:
            return
        item.retry_count += 1
        try:
            result = await provider.initiate_transfer(
                reference=ref,
                idempotency_key=item.idempotency_key,
                amount_minor=item.allocated_amount_minor,
                currency=execution.currency,
                bank_code=ben.bank_code,
                account_number=ben.account_number,
                account_name=ben.account_name,
                narration=ben.narration or f"PaySplit: {item.rule_name_snapshot}",
                metadata={"splitExecutionId": execution.id, "ruleId": item.split_rule_id, "retry": item.retry_count},
            )
        except Exception as resubmit_exc:  # noqa: BLE001
            if is_definite_provider_rejection(resubmit_exc):
                await reconcile_transfer_event(
                    session, transfer_reference=ref, new_status=TransactionStatus.FAILED, failure_reason=str(resubmit_exc)
                )
            await session.flush()
            return
    if result.status != TransactionStatus.PENDING:
        await reconcile_transfer_event(
            session,
            transfer_reference=ref,
            new_status=result.status,
            failure_reason=result.failure_reason,
        )
    await session.flush()
