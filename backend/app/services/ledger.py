"""Double-entry ledger service enforcing zero-sum invariants and derived balances (FR-27)."""

from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.enums import (
    LedgerAccountType,
    LedgerEntryDirection,
    TransactionStatus,
    TransactionType,
)
from app.db.models import LedgerAccount, LedgerEntry, LedgerTransaction


class LedgerImbalanceError(ValueError):
    """Raised when a double-entry posting does not balance to zero."""


@dataclass(frozen=True)
class LedgerPostingLeg:
    """Single debit or credit leg for an atomic double-entry transaction."""

    ledger_account_id: str
    direction: LedgerEntryDirection
    amount_minor: int


async def get_or_create_ledger_account(
    session: AsyncSession,
    *,
    account_type: LedgerAccountType,
    currency: str,
    name: str,
    user_id: str | None = None,
    wallet_id: str | None = None,
) -> LedgerAccount:
    """Fetch an existing ledger account or create it if absent."""
    stmt = select(LedgerAccount).where(
        LedgerAccount.account_type == account_type,
        LedgerAccount.currency == currency,
        LedgerAccount.user_id == user_id,
        LedgerAccount.wallet_id == wallet_id,
    )
    account = (await session.execute(stmt)).scalar_one_or_none()
    if account is None:
        account = LedgerAccount(
            user_id=user_id,
            wallet_id=wallet_id,
            account_type=account_type,
            currency=currency,
            name=name,
        )
        session.add(account)
        await session.flush()
    return account


async def lock_ledger_account(session: AsyncSession, ledger_account_id: str) -> None:
    """Take a row-level write lock (`SELECT ... FOR UPDATE`) on a ledger account.

    Serialises concurrent debits of the same account (split execution, Run Now, webhook,
    move-to-salary) until the surrounding transaction commits, so the same funds can never
    be allocated twice (FR-18, FR-28). No-op on SQLite, which serialises writers itself.
    """
    await session.execute(
        select(LedgerAccount.id).where(LedgerAccount.id == ledger_account_id).with_for_update()
    )


async def get_account_balance_minor(session: AsyncSession, ledger_account_id: str) -> int:
    """Derive an account balance strictly from immutable double-entry ledger entries."""
    stmt = select(func.coalesce(func.sum(LedgerEntry.signed_amount_minor), 0)).where(
        LedgerEntry.ledger_account_id == ledger_account_id
    )
    balance = (await session.execute(stmt)).scalar_one()
    return int(balance or 0)


async def post_balanced_transaction(
    session: AsyncSession,
    *,
    reference: str,
    tx_type: TransactionType,
    status: TransactionStatus,
    currency: str,
    amount_minor: int,
    source_label: str,
    destination_label: str,
    category_label: str,
    legs: list[LedgerPostingLeg],
    user_id: str | None = None,
    fee_minor: int = 0,
    provider_reference: str | None = None,
    split_execution_id: str | None = None,
    split_rule_id: str | None = None,
    failure_reason: str | None = None,
    metadata_json: dict | None = None,
) -> LedgerTransaction:
    """Create a LedgerTransaction and its immutable balanced LedgerEntry legs.

    Convention: CREDIT increases an account's balance (+amount_minor), DEBIT decreases (-amount_minor).
    Sum of signed_amount_minor across all legs MUST equal 0.
    """
    if len(legs) < 2:
        raise LedgerImbalanceError("A double-entry transaction requires at least 2 legs")

    signed_legs: list[tuple[LedgerPostingLeg, int]] = []
    net_sum = 0
    for leg in legs:
        if leg.amount_minor <= 0:
            raise LedgerImbalanceError("Ledger leg amount must be strictly positive")
        signed = leg.amount_minor if leg.direction == LedgerEntryDirection.CREDIT else -leg.amount_minor
        signed_legs.append((leg, signed))
        net_sum += signed

    if net_sum != 0:
        raise LedgerImbalanceError(f"Unbalanced ledger posting: net sum is {net_sum}, expected 0")

    tx = LedgerTransaction(
        user_id=user_id,
        reference=reference,
        tx_type=tx_type,
        status=status,
        currency=currency,
        amount_minor=amount_minor,
        fee_minor=fee_minor,
        source_label=source_label,
        destination_label=destination_label,
        category_label=category_label,
        provider_reference=provider_reference,
        split_execution_id=split_execution_id,
        split_rule_id=split_rule_id,
        failure_reason=failure_reason,
        metadata_json=metadata_json,
    )
    session.add(tx)
    await session.flush()

    for leg, signed in signed_legs:
        session.add(
            LedgerEntry(
                ledger_transaction_id=tx.id,
                ledger_account_id=leg.ledger_account_id,
                direction=leg.direction,
                amount_minor=leg.amount_minor,
                signed_amount_minor=signed,
            )
        )
    await session.flush()
    return tx
