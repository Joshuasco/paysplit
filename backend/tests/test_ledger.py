"""Integration tests for double-entry ledger invariants and derived balances (FR-27)."""

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.enums import (
    LedgerAccountType,
    LedgerEntryDirection,
    TransactionStatus,
    TransactionType,
)
from app.db.base import Base
from app.services.ledger import (
    LedgerImbalanceError,
    LedgerPostingLeg,
    get_account_balance_minor,
    get_or_create_ledger_account,
    post_balanced_transaction,
)


@pytest.mark.asyncio
async def test_double_entry_ledger_balances_and_rejects_imbalance() -> None:
    """Ledger rejects unbalanced postings and derives accurate balances across movements."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    async with session_factory() as session:
        provider_acct = await get_or_create_ledger_account(
            session,
            account_type=LedgerAccountType.PROVIDER_SETTLEMENT,
            currency="NGN",
            name="HePaid Settlement",
        )
        salary_acct = await get_or_create_ledger_account(
            session,
            account_type=LedgerAccountType.USER_SALARY_COLLECTION,
            currency="NGN",
            name="User Salary Account",
            user_id="user-1",
        )
        wallet_acct = await get_or_create_ledger_account(
            session,
            account_type=LedgerAccountType.USER_WALLET,
            currency="NGN",
            name="Emergency Wallet",
            user_id="user-1",
            wallet_id="wallet-1",
        )

        # Unbalanced posting must raise before persisting
        with pytest.raises(LedgerImbalanceError):
            await post_balanced_transaction(
                session,
                reference="bad-tx-1",
                tx_type=TransactionType.SALARY_RECEIVED,
                status=TransactionStatus.SUCCESS,
                currency="NGN",
                amount_minor=100_000,
                source_label="Employer",
                destination_label="Salary Account",
                category_label="Salary",
                legs=[
                    LedgerPostingLeg(provider_acct.id, LedgerEntryDirection.DEBIT, 100_000),
                    LedgerPostingLeg(salary_acct.id, LedgerEntryDirection.CREDIT, 90_000),
                ],
            )

        # 1. Salary received: +850,000 NGN
        await post_balanced_transaction(
            session,
            user_id="user-1",
            reference="sal-001",
            tx_type=TransactionType.SALARY_RECEIVED,
            status=TransactionStatus.SUCCESS,
            currency="NGN",
            amount_minor=85_000_000,
            source_label="Talent Nation",
            destination_label="Salary Collection",
            category_label="Salary",
            legs=[
                LedgerPostingLeg(provider_acct.id, LedgerEntryDirection.DEBIT, 85_000_000),
                LedgerPostingLeg(salary_acct.id, LedgerEntryDirection.CREDIT, 85_000_000),
            ],
        )

        # 2. Wallet allocation: 200,000 NGN from salary -> wallet
        await post_balanced_transaction(
            session,
            user_id="user-1",
            reference="alloc-001",
            tx_type=TransactionType.WALLET_ALLOCATION,
            status=TransactionStatus.SUCCESS,
            currency="NGN",
            amount_minor=20_000_000,
            source_label="Salary Collection",
            destination_label="Emergency Wallet",
            category_label="Emergency",
            legs=[
                LedgerPostingLeg(salary_acct.id, LedgerEntryDirection.DEBIT, 20_000_000),
                LedgerPostingLeg(wallet_acct.id, LedgerEntryDirection.CREDIT, 20_000_000),
            ],
        )

        # 3. Wallet move back to salary (FR-11): 50,000 NGN
        await post_balanced_transaction(
            session,
            user_id="user-1",
            reference="move-001",
            tx_type=TransactionType.WALLET_TO_SALARY,
            status=TransactionStatus.SUCCESS,
            currency="NGN",
            amount_minor=5_000_000,
            source_label="Emergency Wallet",
            destination_label="Salary Collection",
            category_label="Internal Transfer",
            legs=[
                LedgerPostingLeg(wallet_acct.id, LedgerEntryDirection.DEBIT, 5_000_000),
                LedgerPostingLeg(salary_acct.id, LedgerEntryDirection.CREDIT, 5_000_000),
            ],
        )

        await session.commit()

        assert await get_account_balance_minor(session, salary_acct.id) == 70_000_000
        assert await get_account_balance_minor(session, wallet_acct.id) == 15_000_000
        assert await get_account_balance_minor(session, provider_acct.id) == -85_000_000

    await engine.dispose()
