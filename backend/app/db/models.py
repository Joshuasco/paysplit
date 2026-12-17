"""SQLAlchemy 2.0 ORM models for PaySplit (Double-Entry Ledger, Split Engine, KYC, Admin)."""

from datetime import UTC, datetime
import uuid

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.enums import (
    AllocationMethod,
    BeneficiaryCategory,
    DestinationType,
    KycRegion,
    KycStatus,
    LedgerAccountType,
    LedgerEntryDirection,
    NotificationChannel,
    SplitExecutionStatus,
    SplitExecutionTrigger,
    SplitItemStatus,
    SplitRuleStatus,
    TransactionStatus,
    TransactionType,
    UserRole,
    VirtualAccountStatus,
    WalletCategory,
)
from app.db.base import Base


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _uuid_str() -> str:
    return str(uuid.uuid4())


class User(Base):
    """Customer user account."""

    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    first_name: Mapped[str] = mapped_column(String(100), nullable=False)
    last_name: Mapped[str] = mapped_column(String(100), nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    email_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    country: Mapped[str | None] = mapped_column(String(100), nullable=True)
    phone_number: Mapped[str | None] = mapped_column(String(32), nullable=True)
    avatar_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    kyc_status: Mapped[KycStatus] = mapped_column(
        Enum(KycStatus, values_callable=lambda e: [x.value for x in e]),
        default=KycStatus.NOT_STARTED,
        nullable=False,
    )
    employer_name: Mapped[str | None] = mapped_column(String(150), nullable=True)
    monthly_salary_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    expected_salary_day: Mapped[int | None] = mapped_column(Integer, nullable=True)
    default_currency: Mapped[str] = mapped_column(String(3), default="NGN", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint(
            "expected_salary_day IS NULL OR (expected_salary_day >= 1 AND expected_salary_day <= 31)",
            name="ck_users_expected_salary_day",
        ),
    )

    salary_account: Mapped["SalaryAccount | None"] = relationship(back_populates="user", uselist=False)
    wallets: Mapped[list["Wallet"]] = relationship(back_populates="user")
    beneficiaries: Mapped[list["Beneficiary"]] = relationship(back_populates="user")
    split_rules: Mapped[list["SplitRule"]] = relationship(back_populates="user")


class AdminUser(Base):
    """Isolated administrator account (PRD FR-29)."""

    __tablename__ = "admin_users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    first_name: Mapped[str] = mapped_column(String(100), nullable=False)
    last_name: Mapped[str] = mapped_column(String(100), nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    phone_number: Mapped[str | None] = mapped_column(String(32), nullable=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role_label: Mapped[str] = mapped_column(String(64), default="Super Admin", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    password_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)


class EmailVerification(Base):
    """Email OTP / password-reset token store."""

    __tablename__ = "email_verifications"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    admin_user_id: Mapped[str | None] = mapped_column(ForeignKey("admin_users.id", ondelete="CASCADE"), nullable=True, index=True)
    email: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    purpose: Mapped[str] = mapped_column(String(32), default="email_verify", nullable=False)
    code_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)


class RefreshToken(Base):
    """Rotating refresh token store with role isolation."""

    __tablename__ = "refresh_tokens"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    subject_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    role: Mapped[UserRole] = mapped_column(
        Enum(UserRole, values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    token_hash: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)


class KycVerification(Base):
    """Regional KYC identity + liveness record (masked PII only)."""

    __tablename__ = "kyc_verifications"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    region: Mapped[KycRegion] = mapped_column(
        Enum(KycRegion, values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    provider_name: Mapped[str] = mapped_column(String(64), nullable=False)
    provider_reference: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)
    id_type: Mapped[str] = mapped_column(String(32), nullable=False)
    masked_id_number: Mapped[str] = mapped_column(String(64), nullable=False)
    id_hash: Mapped[str] = mapped_column(String(128), nullable=False)
    liveness_status: Mapped[KycStatus] = mapped_column(
        Enum(KycStatus, values_callable=lambda e: [x.value for x in e]),
        default=KycStatus.NOT_STARTED,
        nullable=False,
    )
    liveness_reference: Mapped[str | None] = mapped_column(String(128), nullable=True)
    liveness_image_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    status: Mapped[KycStatus] = mapped_column(
        Enum(KycStatus, values_callable=lambda e: [x.value for x in e]),
        default=KycStatus.IN_PROGRESS,
        nullable=False,
    )
    failure_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    raw_metadata: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    submitted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class SalaryAccount(Base):
    """Dedicated virtual salary collection account provisioned via PaymentProvider (FR-07)."""

    __tablename__ = "salary_accounts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    provider_name: Mapped[str] = mapped_column(String(64), default="hepaid", nullable=False)
    provider_reference: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    account_number: Mapped[str | None] = mapped_column(String(32), nullable=True)
    account_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    bank_name: Mapped[str | None] = mapped_column(String(128), nullable=True)
    bank_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    currency: Mapped[str] = mapped_column(String(3), default="NGN", nullable=False)
    status: Mapped[VirtualAccountStatus] = mapped_column(
        Enum(VirtualAccountStatus, values_callable=lambda e: [x.value for x in e]),
        default=VirtualAccountStatus.PENDING,
        nullable=False,
    )
    failure_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    user: Mapped["User"] = relationship(back_populates="salary_account")


class Wallet(Base):
    """Internal purpose-based savings/goal Wallet (FR-09)."""

    __tablename__ = "wallets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    category: Mapped[WalletCategory] = mapped_column(
        Enum(WalletCategory, values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    currency: Mapped[str] = mapped_column(String(3), default="NGN", nullable=False)
    target_amount_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    accent_color: Mapped[str] = mapped_column(String(32), default="Green", nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint(
            "target_amount_minor IS NULL OR target_amount_minor > 0",
            name="ck_wallets_positive_target",
        ),
    )

    user: Mapped["User"] = relationship(back_populates="wallets")


class Beneficiary(Base):
    """Saved external bank recipient (FR-12)."""

    __tablename__ = "beneficiaries"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    category: Mapped[BeneficiaryCategory] = mapped_column(
        Enum(BeneficiaryCategory, values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    bank_code: Mapped[str] = mapped_column(String(32), nullable=False)
    bank_name: Mapped[str] = mapped_column(String(128), nullable=False)
    account_number: Mapped[str] = mapped_column(String(32), nullable=False)
    account_name: Mapped[str] = mapped_column(String(150), nullable=False)
    narration: Mapped[str | None] = mapped_column(String(100), nullable=True)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    user: Mapped["User"] = relationship(back_populates="beneficiaries")


class SplitRule(Base):
    """Salary split instruction — max 1 rule per Wallet or Beneficiary (FR-14/FR-15)."""

    __tablename__ = "split_rules"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    destination_type: Mapped[DestinationType] = mapped_column(
        Enum(DestinationType, values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    wallet_id: Mapped[str | None] = mapped_column(ForeignKey("wallets.id", ondelete="SET NULL"), unique=True, nullable=True)
    beneficiary_id: Mapped[str | None] = mapped_column(ForeignKey("beneficiaries.id", ondelete="SET NULL"), unique=True, nullable=True)
    allocation_method: Mapped[AllocationMethod] = mapped_column(
        Enum(AllocationMethod, values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    # Minor units for FIXED (e.g. kobo); basis points (1..10000 => 0.01%..100%) for PERCENTAGE
    allocation_value: Mapped[int] = mapped_column(BigInteger, nullable=False)
    priority: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[SplitRuleStatus] = mapped_column(
        Enum(SplitRuleStatus, values_callable=lambda e: [x.value for x in e]),
        default=SplitRuleStatus.DRAFT,
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint("priority >= 1 AND priority <= 10", name="ck_split_rules_priority_range"),
        CheckConstraint("allocation_value > 0", name="ck_split_rules_positive_value"),
        CheckConstraint(
            "(wallet_id IS NOT NULL AND beneficiary_id IS NULL) OR (wallet_id IS NULL AND beneficiary_id IS NOT NULL)",
            name="ck_split_rules_single_destination",
        ),
    )

    user: Mapped["User"] = relationship(back_populates="split_rules")


class LedgerAccount(Base):
    """Double-entry ledger account (balances are derived by summing LedgerEntry rows)."""

    __tablename__ = "ledger_accounts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    wallet_id: Mapped[str | None] = mapped_column(ForeignKey("wallets.id", ondelete="SET NULL"), unique=True, nullable=True)
    account_type: Mapped[LedgerAccountType] = mapped_column(
        Enum(LedgerAccountType, values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    currency: Mapped[str] = mapped_column(String(3), default="NGN", nullable=False)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    __table_args__ = (
        Index("ix_ledger_accounts_user_type_currency", "user_id", "account_type", "currency"),
    )


class SplitExecution(Base):
    """Record of an automatic, manual, or admin-test split execution run (FR-18/FR-20)."""

    __tablename__ = "split_executions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    reference: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    source_payment_ref: Mapped[str] = mapped_column(String(100), unique=True, nullable=False)
    pay_cycle_key: Mapped[str | None] = mapped_column(String(32), nullable=True)
    trigger_type: Mapped[SplitExecutionTrigger] = mapped_column(
        Enum(SplitExecutionTrigger, values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    initiated_by_admin_id: Mapped[str | None] = mapped_column(ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True)
    currency: Mapped[str] = mapped_column(String(3), default="NGN", nullable=False)
    salary_amount_minor: Mapped[int] = mapped_column(BigInteger, nullable=False)
    total_allocated_wallets_minor: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    total_transferred_beneficiaries_minor: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    remaining_salary_minor: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    status: Mapped[SplitExecutionStatus] = mapped_column(
        Enum(SplitExecutionStatus, values_callable=lambda e: [x.value for x in e]),
        default=SplitExecutionStatus.PENDING,
        nullable=False,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        UniqueConstraint("user_id", "pay_cycle_key", name="uq_split_executions_user_cycle"),
    )

    items: Mapped[list["SplitExecutionItem"]] = relationship(back_populates="execution")


class LedgerTransaction(Base):
    """Business-level transaction header paired with balanced double-entry LedgerEntry rows."""

    __tablename__ = "ledger_transactions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    reference: Mapped[str] = mapped_column(String(100), unique=True, nullable=False, index=True)
    tx_type: Mapped[TransactionType] = mapped_column(
        Enum(TransactionType, values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    status: Mapped[TransactionStatus] = mapped_column(
        Enum(TransactionStatus, values_callable=lambda e: [x.value for x in e]),
        default=TransactionStatus.PENDING,
        nullable=False,
    )
    currency: Mapped[str] = mapped_column(String(3), default="NGN", nullable=False)
    amount_minor: Mapped[int] = mapped_column(BigInteger, nullable=False)
    fee_minor: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    source_label: Mapped[str] = mapped_column(String(150), nullable=False)
    destination_label: Mapped[str] = mapped_column(String(150), nullable=False)
    category_label: Mapped[str] = mapped_column(String(64), nullable=False)
    provider_reference: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)
    split_execution_id: Mapped[str | None] = mapped_column(ForeignKey("split_executions.id", ondelete="SET NULL"), nullable=True)
    split_rule_id: Mapped[str | None] = mapped_column(ForeignKey("split_rules.id", ondelete="SET NULL"), nullable=True)
    failure_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    metadata_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    entries: Mapped[list["LedgerEntry"]] = relationship(back_populates="transaction")


class LedgerEntry(Base):
    """Immutable double-entry posting. Sum of signed_amount_minor per transaction MUST be 0."""

    __tablename__ = "ledger_entries"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    ledger_transaction_id: Mapped[str] = mapped_column(
        ForeignKey("ledger_transactions.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    ledger_account_id: Mapped[str] = mapped_column(
        ForeignKey("ledger_accounts.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    direction: Mapped[LedgerEntryDirection] = mapped_column(
        Enum(LedgerEntryDirection, values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    amount_minor: Mapped[int] = mapped_column(BigInteger, nullable=False)
    signed_amount_minor: Mapped[int] = mapped_column(BigInteger, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint("amount_minor > 0", name="ck_ledger_entries_positive_amount"),
    )

    transaction: Mapped["LedgerTransaction"] = relationship(back_populates="entries")


class SplitExecutionItem(Base):
    """Per-rule execution breakdown snapshot within a SplitExecution (FR-20)."""

    __tablename__ = "split_execution_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    split_execution_id: Mapped[str] = mapped_column(
        ForeignKey("split_executions.id", ondelete="CASCADE"), nullable=False, index=True
    )
    split_rule_id: Mapped[str | None] = mapped_column(ForeignKey("split_rules.id", ondelete="SET NULL"), nullable=True)
    rule_name_snapshot: Mapped[str] = mapped_column(String(120), nullable=False)
    destination_type: Mapped[DestinationType] = mapped_column(
        Enum(DestinationType, values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    destination_id: Mapped[str] = mapped_column(String(36), nullable=False)
    destination_label_snapshot: Mapped[str] = mapped_column(String(150), nullable=False)
    priority_snapshot: Mapped[int] = mapped_column(Integer, nullable=False)
    allocation_method_snapshot: Mapped[AllocationMethod] = mapped_column(
        Enum(AllocationMethod, values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    allocation_value_snapshot: Mapped[int] = mapped_column(BigInteger, nullable=False)
    requested_amount_minor: Mapped[int] = mapped_column(BigInteger, nullable=False)
    allocated_amount_minor: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    available_before_minor: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[SplitItemStatus] = mapped_column(
        Enum(SplitItemStatus, values_callable=lambda e: [x.value for x in e]),
        default=SplitItemStatus.PENDING,
        nullable=False,
    )
    skip_reason: Mapped[str | None] = mapped_column(String(255), nullable=True)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    provider_transfer_ref: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)
    ledger_transaction_id: Mapped[str | None] = mapped_column(
        ForeignKey("ledger_transactions.id", ondelete="SET NULL"), nullable=True
    )
    retry_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)

    execution: Mapped["SplitExecution"] = relationship(back_populates="items")


class WebhookEvent(Base):
    """Deduplicated inbound webhook event log (HePaid, KYC providers)."""

    __tablename__ = "webhook_events"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    provider: Mapped[str] = mapped_column(String(64), nullable=False)
    event_id: Mapped[str] = mapped_column(String(128), nullable=False)
    event_type: Mapped[str] = mapped_column(String(100), nullable=False)
    payload_json: Mapped[dict] = mapped_column(JSON, nullable=False)
    signature_valid: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    processing_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    __table_args__ = (
        UniqueConstraint("provider", "event_id", name="uq_webhook_events_provider_event"),
    )


class Notification(Base):
    """In-app and email notification records with deduplication key (FR-24)."""

    __tablename__ = "notifications"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    channel: Mapped[NotificationChannel] = mapped_column(
        Enum(NotificationChannel, values_callable=lambda e: [x.value for x in e]),
        nullable=False,
    )
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(String(150), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    dedup_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)


class NotificationPreference(Base):
    """User notification channel preferences (FR-24)."""

    __tablename__ = "notification_preferences"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    email_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    push_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    sms_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    salary_alerts: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    split_summaries: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    failure_alerts: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow, nullable=False)


class AuditLog(Base):
    """Immutable audit trail for sensitive user & admin actions (Scope §6 & PRD FR-26/29)."""

    __tablename__ = "audit_logs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    actor_id: Mapped[str] = mapped_column(String(36), nullable=False, index=True)
    actor_role: Mapped[str] = mapped_column(String(32), nullable=False)
    action: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    resource_type: Mapped[str] = mapped_column(String(64), nullable=False)
    resource_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    details_json: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    ip_address: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)


class AdminPayInRequest(Base):
    """Admin-initiated test salary pay-in (FR-32).

    The admin records intent here, then pays into the user's reserved account through the payment
    provider's sandbox simulator. The pay-in is confirmed ONLY by the provider's signed webhook (or
    the reconciliation sweep), which links the credit and its split execution back to this row.
    """

    __tablename__ = "admin_payin_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid_str)
    admin_id: Mapped[str | None] = mapped_column(ForeignKey("admin_users.id", ondelete="SET NULL"), nullable=True, index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    salary_account_id: Mapped[str] = mapped_column(ForeignKey("salary_accounts.id", ondelete="CASCADE"), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="NGN", nullable=False)
    expected_amount_minor: Mapped[int] = mapped_column(BigInteger, nullable=False)
    received_amount_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    # awaiting_payment -> confirmed | expired | cancelled
    status: Mapped[str] = mapped_column(String(32), default="awaiting_payment", nullable=False, index=True)
    provider_payment_reference: Mapped[str | None] = mapped_column(String(128), nullable=True, unique=True)
    split_execution_id: Mapped[str | None] = mapped_column(ForeignKey("split_executions.id", ondelete="SET NULL"), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, nullable=False)

    __table_args__ = (
        CheckConstraint("expected_amount_minor > 0", name="ck_admin_payin_positive_amount"),
    )
