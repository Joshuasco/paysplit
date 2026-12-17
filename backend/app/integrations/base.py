"""Provider-agnostic interfaces per Project Scope Appendix B."""

from abc import ABC, abstractmethod
from dataclasses import dataclass

from app.core.enums import KycRegion, KycStatus, TransactionStatus, VirtualAccountStatus


@dataclass(frozen=True)
class KycStartResult:
    """Normalized KYC initiation response."""

    provider_name: str
    provider_reference: str
    status: KycStatus
    requires_otp: bool = False
    challenge_url: str | None = None
    message: str | None = None


@dataclass(frozen=True)
class VirtualAccountResult:
    """Normalized dedicated virtual salary account response."""

    provider_name: str
    provider_reference: str
    status: VirtualAccountStatus
    account_number: str | None
    account_name: str | None
    bank_name: str | None
    bank_code: str | None
    currency: str


@dataclass(frozen=True)
class BankInfo:
    """Normalized bank directory entry."""

    code: str
    name: str
    logo_url: str | None = None


@dataclass(frozen=True)
class ResolvedBankAccount:
    """Normalized bank account name enquiry result."""

    bank_code: str
    account_number: str
    account_name: str


@dataclass(frozen=True)
class CollectionRecord:
    """Normalized confirmed pay-in into a dedicated collection account."""

    payment_reference: str
    amount_minor: int
    currency: str
    sender_name: str
    paid_on: str | None = None


@dataclass(frozen=True)
class TransferResult:
    """Normalized external transfer response."""

    provider_reference: str
    status: TransactionStatus
    amount_minor: int
    fee_minor: int
    failure_reason: str | None = None


class VerificationProvider(ABC):
    """Port for regional identity and biometric liveness providers."""

    region: KycRegion
    provider_name: str

    @abstractmethod
    async def start_identity_check(
        self,
        *,
        user_id: str,
        id_type: str,
        id_number: str,
        first_name: str,
        last_name: str,
        country: str,
        extra: dict | None = None,
    ) -> KycStartResult:
        """Initiate identity verification against the regional provider."""

    @abstractmethod
    async def submit_liveness(
        self,
        *,
        user_id: str,
        provider_reference: str,
        image_base64: str,
    ) -> KycStartResult:
        """Submit liveness selfie check and return normalized status."""

    @abstractmethod
    async def get_status(self, *, provider_reference: str) -> KycStatus:
        """Poll current verification status from the provider."""


class PaymentProvider(ABC):
    """Port for payment collection, bank resolution, payouts, and webhook validation."""

    provider_name: str

    @abstractmethod
    async def provision_virtual_account(
        self,
        *,
        reference: str,
        external_id: str,
        email: str,
        name: str,
        currency: str,
        identity_type: str,
        identity_number: str,
    ) -> VirtualAccountResult:
        """Reserve a dedicated virtual collection account for salary pay-ins."""

    @abstractmethod
    async def list_banks(self) -> list[BankInfo]:
        """List supported payout banks."""

    @abstractmethod
    async def resolve_bank_account(self, *, bank_code: str, account_number: str) -> ResolvedBankAccount:
        """Resolve recipient account name before saving a Beneficiary."""

    @abstractmethod
    async def initiate_transfer(
        self,
        *,
        reference: str,
        idempotency_key: str,
        amount_minor: int,
        currency: str,
        bank_code: str,
        account_number: str,
        account_name: str,
        narration: str,
        metadata: dict | None = None,
    ) -> TransferResult:
        """Initiate an idempotent external bank transfer."""

    async def list_recent_collections(self, *, account_reference: str) -> list["CollectionRecord"]:
        """Return recent confirmed pay-ins into a dedicated account (provider record of truth).

        Used by the reconciliation sweep to detect salary credits whose webhook never arrived.
        Providers without a listing API return an empty list and rely on webhooks alone.
        """
        return []

    @abstractmethod
    async def get_transfer_status(self, *, reference: str) -> TransferResult:
        """Fetch latest authoritative transfer status from the provider."""

    @abstractmethod
    def verify_webhook_signature(self, raw_body: bytes, signature_header: str) -> bool:
        """Verify inbound webhook HMAC signature using raw request bytes."""
