"""Normalized domain enums derived strictly from PRD v1.2, Scope v0.1, and HePaid API."""

from enum import StrEnum


class UserRole(StrEnum):
    """Account role separating customers and platform administrators."""

    CUSTOMER = "customer"
    ADMIN = "admin"


class KycRegion(StrEnum):
    """Supported KYC verification regions."""

    NIGERIA = "nigeria"
    INTERNATIONAL = "international"


class NigeriaIdType(StrEnum):
    """Nigerian identity document types (FR-04)."""

    BVN = "bvn"
    NIN = "nin"


class KycStatus(StrEnum):
    """Normalized KYC verification statuses (FR-05 & Scope Appendix B)."""

    NOT_STARTED = "not_started"
    IN_PROGRESS = "in_progress"
    PENDING_REVIEW = "pending_review"
    ACTION_REQUIRED = "action_required"
    APPROVED = "approved"
    REJECTED = "rejected"
    RE_VERIFICATION_REQUIRED = "re_verification_required"


class VirtualAccountStatus(StrEnum):
    """Provisioning lifecycle for dedicated salary collection accounts."""

    PENDING = "pending"
    ACTIVE = "active"
    FAILED = "failed"
    DEALLOCATED = "deallocated"


class WalletCategory(StrEnum):
    """Supported Wallet categories (PRD FR-09 & Figma)."""

    SAVINGS = "Savings"
    EMERGENCY = "Emergency"
    RENT = "Rent"
    BILLS = "Bills"
    EDUCATION = "Education"
    TRAVEL = "Travel"
    VACATION = "Vacation"
    INVESTMENT = "Investment"
    OTHER = "Other"


class BeneficiaryCategory(StrEnum):
    """Supported Beneficiary categories (PRD FR-12 & Figma)."""

    FAMILY = "Family"
    PERSONAL = "Personal"
    RENT = "Rent"
    UTILITIES = "Utilities"
    EDUCATION = "Education"
    BILLS = "Bills"
    FOOD_AND_DRINKS = "Food & Drinks"
    FAMILY_SUPPORT = "Family Support"
    OTHER = "Other"


class DestinationType(StrEnum):
    """Split rule destination target type."""

    WALLET = "wallet"
    BENEFICIARY = "beneficiary"


class AllocationMethod(StrEnum):
    """Split rule allocation calculation method (PRD FR-14/FR-15)."""

    FIXED = "fixed"
    PERCENTAGE = "percentage"


class SplitRuleStatus(StrEnum):
    """Split rule lifecycle state (PRD FR-17)."""

    DRAFT = "draft"
    ACTIVE = "active"
    PAUSED = "paused"


class SplitExecutionTrigger(StrEnum):
    """Origin of a split execution run (PRD FR-18)."""

    AUTOMATIC = "automatic"
    MANUAL = "manual"
    ADMIN_TEST = "admin_test"


class SplitExecutionStatus(StrEnum):
    """Aggregate status for a split execution run (PRD FR-19)."""

    PENDING = "pending"
    SUCCESSFUL = "successful"
    PARTIALLY_COMPLETED = "partially_completed"
    FAILED = "failed"


class SplitItemStatus(StrEnum):
    """Per-rule outcome within a split execution (PRD FR-19/FR-20)."""

    PENDING = "pending"
    SUCCESS = "success"
    FAILED = "failed"
    RETRYING = "retrying"
    SKIPPED_INSUFFICIENT_FUNDS = "skipped_insufficient_funds"


class LedgerAccountType(StrEnum):
    """Double-entry ledger account classification (PRD FR-27)."""

    USER_SALARY_COLLECTION = "user_salary_collection"
    USER_WALLET = "user_wallet"
    EXTERNAL_CLEARING = "external_clearing"
    EXTERNAL_PAYOUT = "external_payout"
    PROVIDER_SETTLEMENT = "provider_settlement"
    FEE_EXPENSE = "fee_expense"


class LedgerEntryDirection(StrEnum):
    """Accounting entry side."""

    DEBIT = "debit"
    CREDIT = "credit"


class TransactionType(StrEnum):
    """User-facing financial transaction classification (PRD FR-22)."""

    SALARY_RECEIVED = "salary_received"
    WALLET_ALLOCATION = "wallet_allocation"
    BENEFICIARY_TRANSFER = "beneficiary_transfer"
    WALLET_TO_SALARY = "wallet_to_salary"
    FEE = "fee"
    REFUND_REVERSAL = "refund_reversal"


class TransactionStatus(StrEnum):
    """Normalized transaction & transfer status (Scope Appendix B & PRD FR-22)."""

    PENDING = "pending"
    SUCCESS = "success"
    FAILED = "failed"
    RETRYING = "retrying"
    REVERSED = "reversed"


class NotificationChannel(StrEnum):
    """Notification delivery channels (PRD FR-24)."""

    IN_APP = "in_app"
    EMAIL = "email"
    PUSH = "push"
    SMS = "sms"
