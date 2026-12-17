"""HePaid payment gateway adapter matching https://hepaid-docs.tobee.dev/ OpenAPI v1."""

import hashlib
import hmac
import time
from typing import Any

import httpx

from app.core.config import get_settings
from app.core.enums import TransactionStatus, VirtualAccountStatus
from app.integrations.base import (
    BankInfo,
    PaymentProvider,
    ResolvedBankAccount,
    TransferResult,
    VirtualAccountResult,
)


class HePaidApiError(RuntimeError):
    """Raised when HePaid returns `success: false` or an unexpected HTTP error."""

    def __init__(self, status_code: int, code: str, message: str, details: Any = None) -> None:
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details
        super().__init__(f"HePaid error [{status_code} {code}]: {message}")


def _map_hepaid_transfer_status(status: str) -> TransactionStatus:
    """Normalize HePaid transfer status strings to PaySplit TransactionStatus."""
    mapping = {
        "Pending": TransactionStatus.PENDING,
        "Processing": TransactionStatus.PENDING,
        "Succeeded": TransactionStatus.SUCCESS,
        "Failed": TransactionStatus.FAILED,
        "Reversed": TransactionStatus.REVERSED,
    }
    return mapping.get(status, TransactionStatus.PENDING)


def verify_hepaid_webhook_signature(
    raw_body: bytes,
    header: str,
    secret: str,
    tolerance_seconds: int = 300,
    now_ts: float | None = None,
) -> bool:
    """Verify `HePaid-Signature: t=<unix>,v1=<hex>` using raw body bytes."""
    if not secret or not header:
        return False
    parts = dict(part.split("=", 1) for part in header.split(",") if "=" in part)
    t_str, v1 = parts.get("t", "").strip(), parts.get("v1", "").strip()
    if not t_str.isdigit() or not v1:
        return False
    expected = hmac.new(secret.encode(), f"{t_str}.".encode() + raw_body, hashlib.sha256).hexdigest()
    current = now_ts if now_ts is not None else time.time()
    return hmac.compare_digest(v1, expected) and abs(current - int(t_str)) <= tolerance_seconds


class HePaidPaymentProvider(PaymentProvider):
    """HePaid REST API v1 client implementing PaySplit's PaymentProvider port."""

    provider_name = "hepaid"

    def __init__(
        self,
        *,
        base_url: str | None = None,
        secret_key: str | None = None,
        webhook_secret: str | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        settings = get_settings()
        self.base_url = (base_url or settings.hepaid_base_url).rstrip("/")
        self.secret_key = secret_key if secret_key is not None else settings.hepaid_secret_key
        self.webhook_secret = webhook_secret if webhook_secret is not None else settings.hepaid_webhook_secret
        self._external_client = client

    async def _request(
        self,
        method: str,
        path: str,
        *,
        json_body: dict[str, Any] | None = None,
        params: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> Any:
        headers = {
            "Authorization": f"Bearer {self.secret_key}",
            "Content-Type": "application/json",
        }
        if method.upper() in {"POST", "PUT", "PATCH", "DELETE"}:
            if not idempotency_key:
                raise ValueError(f"Idempotency-Key is mandatory for HePaid {method} {path}")
            headers["Idempotency-Key"] = idempotency_key[:255]

        url = f"{self.base_url}{path}"
        if self._external_client is not None:
            resp = await self._external_client.request(method, url, json=json_body, params=params, headers=headers)
        else:
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.request(method, url, json=json_body, params=params, headers=headers)

        payload = resp.json()
        if not resp.is_success or not payload.get("success", False):
            err = payload.get("error") or {}
            raise HePaidApiError(
                status_code=resp.status_code,
                code=err.get("code", "http_error"),
                message=err.get("message", resp.text),
                details=err.get("details"),
            )
        return payload.get("data")

    async def get_product(self) -> dict[str, Any]:
        """Smoke check API key and mode via `GET /v1/product`."""
        return await self._request("GET", "/product")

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
        idempotency_key: str | None = None,
    ) -> VirtualAccountResult:
        """Reserve a dedicated virtual collection account via `POST /v1/virtual-accounts`."""
        normalized_id_type = "Bvn" if identity_type.lower() == "bvn" else "Nin"
        data = await self._request(
            "POST",
            "/virtual-accounts",
            idempotency_key=idempotency_key or f"va-create-{reference}",
            json_body={
                "reference": reference,
                "customer": {
                    "email": email,
                    "name": name,
                    "externalId": external_id,
                },
                "accountName": f"PaySplit - {name}"[:100],
                "currency": currency,
                "identity": {
                    "type": normalized_id_type,
                    "number": identity_number,
                },
            },
        )
        accounts = data.get("accounts") or []
        primary = accounts[0] if accounts else {}
        status = VirtualAccountStatus.ACTIVE if data.get("status") == "Active" else VirtualAccountStatus.PENDING
        return VirtualAccountResult(
            provider_name=self.provider_name,
            provider_reference=data.get("reference", reference),
            status=status,
            account_number=primary.get("accountNumber"),
            account_name=primary.get("accountName") or data.get("accountName"),
            bank_name=primary.get("bankName"),
            bank_code=primary.get("bankCode"),
            currency=data.get("currency", currency),
        )

    async def list_banks(self) -> list[BankInfo]:
        """Fetch supported Nigerian banks via `GET /v1/banks`."""
        data = await self._request("GET", "/banks")
        banks = data if isinstance(data, list) else data.get("items", [])
        return [
            BankInfo(code=b["code"], name=b["name"], logo_url=b.get("logoUrl"))
            for b in banks
            if "code" in b and "name" in b
        ]

    async def resolve_bank_account(self, *, bank_code: str, account_number: str) -> ResolvedBankAccount:
        """Perform name enquiry via `GET /v1/banks/resolve`."""
        data = await self._request(
            "GET",
            "/banks/resolve",
            params={"bankCode": bank_code, "accountNumber": account_number},
        )
        return ResolvedBankAccount(
            bank_code=data.get("bankCode", bank_code),
            account_number=data.get("accountNumber", account_number),
            account_name=data["accountName"],
        )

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
        """Initiate an idempotent bank transfer via `POST /v1/transfers`."""
        data = await self._request(
            "POST",
            "/transfers",
            idempotency_key=idempotency_key,
            json_body={
                "reference": reference,
                "amount": amount_minor,
                "currency": currency,
                "recipient": {
                    "bankCode": bank_code,
                    "accountNumber": account_number,
                    "accountName": account_name,
                },
                "narration": narration[:100],
                "metadata": metadata,
            },
        )
        return TransferResult(
            provider_reference=data.get("reference", reference),
            status=_map_hepaid_transfer_status(data.get("status", "Pending")),
            amount_minor=int(data.get("amount", amount_minor)),
            fee_minor=int(data.get("fee", 0)),
            failure_reason=data.get("failureReason"),
        )

    async def get_transfer_status(self, *, reference: str) -> TransferResult:
        """Check transfer status via `GET /v1/transfers/{reference}`."""
        data = await self._request("GET", f"/transfers/{reference}")
        return TransferResult(
            provider_reference=data.get("reference", reference),
            status=_map_hepaid_transfer_status(data.get("status", "Pending")),
            amount_minor=int(data.get("amount", 0)),
            fee_minor=int(data.get("fee", 0)),
            failure_reason=data.get("failureReason"),
        )

    def verify_webhook_signature(self, raw_body: bytes, signature_header: str) -> bool:
        """Verify inbound HePaid webhook signature."""
        return verify_hepaid_webhook_signature(raw_body, signature_header, self.webhook_secret)
