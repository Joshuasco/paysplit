"""Pydantic v2 schemas for Wallets, Beneficiaries, Split Rules, Dashboard, Transactions, and Admin."""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.core.enums import (
    AllocationMethod,
    BeneficiaryCategory,
    DestinationType,
    KycStatus,
    SplitExecutionStatus,
    SplitExecutionTrigger,
    SplitItemStatus,
    SplitRuleStatus,
    TransactionStatus,
    TransactionType,
    VirtualAccountStatus,
    WalletCategory,
)


class WalletCreate(BaseModel):
    """Create a purpose-based Wallet (FR-09 & Figma Create New Wallet modal)."""

    name: str = Field(min_length=1, max_length=100)
    category: WalletCategory
    target_amount_minor: int | None = Field(default=None, gt=0)
    accent_color: str = Field(default="Green", max_length=32)
    description: str | None = Field(default=None, max_length=500)


class WalletUpdate(BaseModel):
    """Edit Wallet details or target amount (FR-09/FR-10)."""

    name: str | None = Field(default=None, min_length=1, max_length=100)
    category: WalletCategory | None = None
    target_amount_minor: int | None = Field(default=None, gt=0)
    clear_target: bool = False
    accent_color: str | None = Field(default=None, max_length=32)
    description: str | None = Field(default=None, max_length=500)


class MoveToSalaryRequest(BaseModel):
    """Internal Wallet -> Salary Account transfer (FR-11)."""

    amount_minor: int = Field(gt=0)


class LinkedRuleSummary(BaseModel):
    """Compact rule summary shown on Wallet/Beneficiary detail views."""

    id: str
    name: str
    allocation_method: AllocationMethod
    allocation_value: int
    priority: int
    status: SplitRuleStatus
    updated_at: datetime


class WalletOut(BaseModel):
    """Wallet view with derived ledger balances and optional goal target progress."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    category: WalletCategory
    currency: str
    target_amount_minor: int | None
    accent_color: str
    description: str | None
    available_balance_minor: int = 0
    total_allocated_minor: int = 0
    total_moved_back_minor: int = 0
    progress_percent: int | None = None
    linked_rule: LinkedRuleSummary | None = None
    created_at: datetime


class BeneficiaryCreate(BaseModel):
    """Save an external Beneficiary with bank details (FR-12 & Figma Add Recipient)."""

    name: str = Field(min_length=1, max_length=120)
    category: BeneficiaryCategory
    bank_code: str = Field(min_length=2, max_length=32)
    bank_name: str = Field(min_length=2, max_length=128)
    account_number: str = Field(min_length=10, max_length=10, pattern=r"^\d{10}$")
    account_name: str = Field(min_length=2, max_length=150)
    narration: str | None = Field(default=None, max_length=100)


class BeneficiaryUpdate(BaseModel):
    """Edit saved Beneficiary details."""

    name: str | None = Field(default=None, min_length=1, max_length=120)
    category: BeneficiaryCategory | None = None
    bank_code: str | None = Field(default=None, min_length=2, max_length=32)
    bank_name: str | None = Field(default=None, min_length=2, max_length=128)
    account_number: str | None = Field(default=None, min_length=10, max_length=10, pattern=r"^\d{10}$")
    account_name: str | None = Field(default=None, min_length=2, max_length=150)
    narration: str | None = Field(default=None, max_length=100)


class BeneficiaryOut(BaseModel):
    """Beneficiary view with masked account number by default (FR-13)."""

    id: str
    name: str
    category: BeneficiaryCategory
    bank_code: str
    bank_name: str
    masked_account_number: str
    account_name: str
    narration: str | None
    total_allocated_minor: int = 0
    linked_rule: LinkedRuleSummary | None = None
    created_at: datetime


class SplitRuleCreate(BaseModel):
    """Create a split rule (1 rule max per Wallet or Beneficiary, FR-14/15)."""

    name: str = Field(min_length=1, max_length=120)
    destination_type: DestinationType
    destination_id: str = Field(min_length=1, max_length=36)
    allocation_method: AllocationMethod
    allocation_value: int = Field(gt=0)
    priority: int = Field(ge=1, le=10)
    activate: bool = True


class SplitRuleUpdate(BaseModel):
    """Update or pause/resume an existing split rule (FR-17)."""

    name: str | None = Field(default=None, min_length=1, max_length=120)
    allocation_method: AllocationMethod | None = None
    allocation_value: int | None = Field(default=None, gt=0)
    priority: int | None = Field(default=None, ge=1, le=10)
    status: SplitRuleStatus | None = None


class SplitRuleOut(BaseModel):
    """Split rule view."""

    id: str
    name: str
    destination_type: DestinationType
    destination_id: str
    destination_label: str
    allocation_method: AllocationMethod
    allocation_value: int
    priority: int
    status: SplitRuleStatus
    allocated_this_month_minor: int = 0
    created_at: datetime
    updated_at: datetime


class SplitPreviewItemOut(BaseModel):
    """Single item in a Run Now preview or execution breakdown."""

    rule_id: str | None
    rule_name: str
    destination_type: DestinationType
    destination_label: str
    priority: int
    allocation_method: AllocationMethod
    allocation_value: int
    requested_amount_minor: int
    allocated_amount_minor: int
    available_before_minor: int
    status: SplitItemStatus
    skip_reason: str | None = None


class SplitPreviewOut(BaseModel):
    """Manual Run Now preview before confirmation (FR-18)."""

    currency: str
    available_salary_minor: int
    total_wallets_minor: int
    total_beneficiaries_minor: int
    remaining_after_minor: int
    items: list[SplitPreviewItemOut]


class SplitExecutionOut(BaseModel):
    """Split execution record and itemized breakdown (FR-20)."""

    id: str
    reference: str
    source_payment_ref: str
    trigger_type: SplitExecutionTrigger
    currency: str
    salary_amount_minor: int
    total_allocated_wallets_minor: int
    total_transferred_beneficiaries_minor: int
    remaining_salary_minor: int
    status: SplitExecutionStatus
    created_at: datetime
    completed_at: datetime | None
    items: list[SplitPreviewItemOut]


class TransactionOut(BaseModel):
    """Transaction history & detail record (FR-22, FR-23)."""

    id: str
    reference: str
    tx_type: TransactionType
    status: TransactionStatus
    currency: str
    amount_minor: int
    fee_minor: int
    source_label: str
    destination_label: str
    category_label: str
    provider_reference: str | None
    split_execution_id: str | None
    split_rule_id: str | None
    failure_reason: str | None
    created_at: datetime


class SalarySourceUpdate(BaseModel):
    """Update employer, expected monthly salary baseline, and expected payday day (1-31)."""

    employer_name: str | None = Field(default=None, max_length=150)
    monthly_salary_minor: int | None = Field(default=None, gt=0)
    expected_salary_day: int = Field(ge=1, le=31)


class ProfileUpdateRequest(BaseModel):
    """Update personal details from Profile & Settings (FR-25)."""

    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(min_length=1, max_length=100)
    phone_number: str | None = Field(default=None, max_length=32)


class NotificationPrefUpdate(BaseModel):
    """Update notification channel preferences (FR-24)."""

    email_enabled: bool | None = None
    push_enabled: bool | None = None
    sms_enabled: bool | None = None
    salary_alerts: bool | None = None
    split_summaries: bool | None = None
    failure_alerts: bool | None = None


class NotificationOut(BaseModel):
    """In-app notification item."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    event_type: str
    title: str
    body: str
    is_read: bool
    created_at: datetime


class DashboardOut(BaseModel):
    """Customer dashboard summary (FR-21 & Figma Dashboard)."""

    currency: str
    salary_account_balance_minor: int
    split_allocation_minor: int
    active_split_rules_count: int
    allocation_percent_of_salary: int
    total_in_wallets_minor: int
    active_wallets_count: int
    target_wallets_count: int
    expected_next_split_date: date | None
    funds_available_for_split: bool
    salary_received_this_month_minor: int
    salary_remaining_minor: int
    wallets_allocated_minor: int
    beneficiaries_allocated_minor: int
    onboarding_progress_percent: int
    kyc_status: KycStatus
    salary_account: dict | None
    wallets: list[WalletOut]
    recent_transactions: list[TransactionOut]
    recent_notifications: list[NotificationOut]


class AdminUserSummaryOut(BaseModel):
    """Admin Manage Users table row (FR-30)."""

    id: str
    first_name: str
    last_name: str
    email: str
    country: str | None
    kyc_status: KycStatus
    salary_account_number_masked: str | None
    salary_bank_name: str | None
    salary_account_active: bool
    eligible_for_pay_in: bool
    total_salary_paid_minor: int
    expected_salary_day: int | None
    monthly_salary_minor: int | None
    created_at: datetime


class AdminOverviewOut(BaseModel):
    """Admin Overview KPIs and recent tables (FR-30)."""

    total_users: int
    verified_users: int
    unverified_users: int
    pending_verification_users: int
    total_salary_paid_minor: int
    recent_users: list[AdminUserSummaryOut]
    recent_salary_payments: list[TransactionOut]


class AdminPaySalaryRequest(BaseModel):
    """Admin-initiated test salary pay-in to a verified user (FR-32)."""

    amount_minor: int = Field(ge=100, le=10_000_000_000)
    currency: Literal["NGN", "USD", "GHS", "KES", "ZAR"] = "NGN"
    sender_name: str = Field(default="Talent Nation Payroll (Test)", min_length=2, max_length=120)
