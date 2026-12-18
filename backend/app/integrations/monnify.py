"""Monnify payment gateway adapter implementing PaySplit's PaymentProvider port.

This adapter targets Monnify's API (sandbox by default). It uses:
- Bearer auth via /api/v1/auth/login (Basic base64(apiKey:secretKey))
- Reserved account creation for dedicated salary collection account
- Disbursement single transfers for beneficiary payouts
- Bank list + name enquiry for beneficiary setup
- Webhook signature verification via SHA-512 hash (clientSecret + payload)
"""

import base64
import hashlib
import hmac
from typing import Any

import httpx

from app.core.config import get_settings
from app.core.enums import TransactionStatus, VirtualAccountStatus
from app.integrations.base import (
    BankInfo,
    CollectionRecord,
    PaymentProvider,
    ResolvedBankAccount,
    TransferResult,
    VirtualAccountResult,
)


class MonnifyApiError(RuntimeError):
    """Raised when Monnify returns a non-success response."""

    def __init__(self, status_code: int, code: str, message: str, details: Any = None) -> None:
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details
        super().__init__(f"Monnify error [{status_code} {code}]: {message}")


def _map_transfer_status(status: str) -> TransactionStatus:
    mapping = {
        "SUCCESS": TransactionStatus.SUCCESS,
        "SUCCESSFUL": TransactionStatus.SUCCESS,
        "PENDING": TransactionStatus.PENDING,
        "PROCESSING": TransactionStatus.PENDING,
        "FAILED": TransactionStatus.FAILED,
        "REVERSED": TransactionStatus.REVERSED,
        "OTP_EMAIL_DISPATCH_FAILED": TransactionStatus.FAILED,
        "DORMANT_ACCOUNT": TransactionStatus.FAILED,
    }
    return mapping.get((status or "").upper(), TransactionStatus.PENDING)


def verify_monnify_webhook_signature(raw_body: bytes, signature_header: str, secret: str) -> bool:
    """Verify Monnify `monnify-signature` header using HMAC-SHA512 with merchant client secret."""
    if not secret or secret.startswith("UPDATE_ME") or not signature_header:
        return False
    computed = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha512).hexdigest()
    return hmac.compare_digest(signature_header.strip().lower(), computed.lower())


def _json_or_unavailable(resp: httpx.Response) -> dict[str, Any]:
    """Parse a Monnify JSON body. An outage page (HTML 5xx) becomes a clean, readable error payload."""
    try:
        payload = resp.json()
    except ValueError:
        payload = None
    if isinstance(payload, dict):
        return payload
    return {
        "requestSuccessful": False,
        "responseCode": str(resp.status_code),
        "responseMessage": f"Monnify is temporarily unavailable (HTTP {resp.status_code}). Please try again shortly.",
    }


class MonnifyPaymentProvider(PaymentProvider):
    """Monnify REST API client implementing PaySplit's PaymentProvider port."""

    provider_name = "monnify"

    def __init__(
        self,
        *,
        base_url: str | None = None,
        api_key: str | None = None,
        secret_key: str | None = None,
        contract_code: str | None = None,
        wallet_account_number: str | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        settings = get_settings()
        self.base_url = (base_url or settings.monnify_base_url).rstrip("/")
        self.api_key = api_key if api_key is not None else settings.monnify_api_key
        self.secret_key = secret_key if secret_key is not None else settings.monnify_secret_key
        self.contract_code = contract_code if contract_code is not None else settings.monnify_contract_code
        self.wallet_account_number = (
            wallet_account_number if wallet_account_number is not None else settings.monnify_wallet_account_number
        )
        self.allow_unsigned_sandbox_webhook = settings.monnify_allow_unsigned_sandbox_webhook
        self._app_env = settings.app_env
        self._external_client = client
        self._access_token: str | None = None

    async def _auth_headers(self, http: httpx.AsyncClient) -> dict[str, str]:
        if not self._access_token:
            creds = base64.b64encode(f"{self.api_key}:{self.secret_key}".encode()).decode()
            resp = await http.post(
                f"{self.base_url}/api/v1/auth/login",
                headers={"Authorization": f"Basic {creds}"},
            )
            payload = _json_or_unavailable(resp)
            if not resp.is_success or not payload.get("requestSuccessful"):
                raise MonnifyApiError(resp.status_code, str(payload.get("responseCode", "auth_error")), payload.get("responseMessage", "Monnify auth failed"), payload)
            self._access_token = (payload.get("responseBody") or {}).get("accessToken")
        return {"Authorization": f"Bearer {self._access_token}", "Content-Type": "application/json"}

    async def _request(self, method: str, path: str, *, json_body: dict[str, Any] | None = None, params: dict[str, Any] | None = None) -> Any:
        url = f"{self.base_url}{path}"
        if self._external_client is not None:
            headers = await self._auth_headers(self._external_client)
            resp = await self._external_client.request(method, url, json=json_body, params=params, headers=headers)
        else:
            async with httpx.AsyncClient(timeout=25.0) as client:
                headers = await self._auth_headers(client)
                resp = await client.request(method, url, json=json_body, params=params, headers=headers)
        payload = _json_or_unavailable(resp)
        if not resp.is_success or not payload.get("requestSuccessful", False):
            raise MonnifyApiError(
                status_code=resp.status_code,
                code=str(payload.get("responseCode", "http_error")),
                message=str(payload.get("responseMessage", "Monnify request failed")),
                details=payload.get("responseBody"),
            )
        return payload.get("responseBody")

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
        """Reserve a dedicated virtual account via Monnify Reserved Accounts."""
        body = {
            "accountReference": reference,
            "accountName": f"PaySplit - {name}"[:100],
            "currencyCode": currency,
            "contractCode": self.contract_code,
            "customerEmail": email,
            "customerName": name,
            "getAllAvailableBanks": True,
            # Monnify requires BVN/NIN in some flows; pass as bvn when provided.
            "bvn": identity_number if identity_type.lower() == "bvn" else None,
            "nin": identity_number if identity_type.lower() == "nin" else None,
            "metaData": {"externalId": external_id},
        }
        # remove None fields
        body = {k: v for k, v in body.items() if v is not None}
        data = await self._request("POST", "/api/v2/bank-transfer/reserved-accounts", json_body=body)
        accounts = data.get("accounts") or []
        primary = accounts[0] if accounts else {}
        return VirtualAccountResult(
            provider_name=self.provider_name,
            provider_reference=str(data.get("accountReference") or reference),
            status=VirtualAccountStatus.ACTIVE,
            account_number=primary.get("accountNumber") or data.get("accountNumber"),
            account_name=primary.get("accountName") or data.get("accountName") or f"PaySplit - {name}",
            bank_name=primary.get("bankName"),
            bank_code=primary.get("bankCode"),
            currency=str(data.get("currencyCode") or currency),
        )

    async def list_banks(self) -> list[BankInfo]:
        data = await self._request("GET", "/api/v1/banks")
        banks = data if isinstance(data, list) else []
        return [BankInfo(code=str(b.get("code", "")), name=str(b.get("name", "")), logo_url=None) for b in banks if b.get("code") and b.get("name")]

    async def resolve_bank_account(self, *, bank_code: str, account_number: str) -> ResolvedBankAccount:
        data = await self._request(
            "GET",
            "/api/v2/disbursements/account/validate",
            params={"accountNumber": account_number, "bankCode": bank_code},
        )
        return ResolvedBankAccount(
            bank_code=bank_code,
            account_number=str(data.get("accountNumber") or account_number),
            account_name=str(data.get("accountName") or ""),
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
        body = {
            "amount": round(amount_minor / 100, 2),
            "reference": reference,
            "narration": narration[:100],
            "destinationBankCode": bank_code,
            "destinationAccountNumber": account_number,
            "currency": currency,
            "sourceAccountNumber": self.wallet_account_number,
            "destinationAccountName": account_name,
            "async": True,
            "metadata": metadata or {},
        }
        data = await self._request("POST", "/api/v2/disbursements/single", json_body=body)
        status_raw = str(data.get("status") or "PENDING")
        return TransferResult(
            provider_reference=str(data.get("reference") or reference),
            status=_map_transfer_status(status_raw),
            amount_minor=amount_minor,
            fee_minor=int(float(data.get("fee") or 0) * 100),
            failure_reason=data.get("errorMessage") or data.get("reason"),
        )

    async def list_recent_collections(self, *, account_reference: str) -> list[CollectionRecord]:
        """List recent paid transactions on a reserved account (Monnify record of truth)."""
        data = await self._request(
            "GET",
            "/api/v1/bank-transfer/reserved-accounts/transactions",
            params={"accountReference": account_reference, "page": 0, "size": 20},
        )
        rows = (data or {}).get("content") or [] if isinstance(data, dict) else []
        records: list[CollectionRecord] = []
        for row in rows:
            if str(row.get("paymentStatus") or "").upper() not in {"PAID", "OVERPAID"}:
                continue
            # Same identifier precedence as the webhook handler, so both paths dedupe on one key.
            pay_ref = row.get("paymentReference") or row.get("transactionReference")
            amount = row.get("amountPaid") if row.get("amountPaid") is not None else row.get("amount")
            if not pay_ref or amount is None:
                continue
            customer = row.get("customerDTO") or row.get("customer") or {}
            records.append(
                CollectionRecord(
                    payment_reference=str(pay_ref),
                    amount_minor=int(round(float(amount) * 100)),
                    currency=str(row.get("currencyCode") or row.get("currency") or "NGN"),
                    sender_name=str(customer.get("name") or "Employer Payroll"),
                    paid_on=row.get("completedOn") or row.get("paidOn"),
                )
            )
        return records

    async def get_transfer_status(self, *, reference: str) -> TransferResult:
        data = await self._request(
            "GET",
            "/api/v2/disbursements/single/summary",
            params={"reference": reference},
        )
        status_raw = str(data.get("status") or "PENDING")
        amount = data.get("amount") or 0
        amount_minor = int(round(float(amount) * 100)) if isinstance(amount, (int, float, str)) else 0
        return TransferResult(
            provider_reference=str(data.get("reference") or reference),
            status=_map_transfer_status(status_raw),
            amount_minor=amount_minor,
            fee_minor=int(float(data.get("fee") or 0) * 100),
            failure_reason=data.get("errorMessage") or data.get("reason"),
        )

    def verify_webhook_signature(self, raw_body: bytes, signature_header: str) -> bool:
        if (
            not signature_header
            and self.allow_unsigned_sandbox_webhook
            and "sandbox" in self.base_url.lower()
            and self._app_env not in {"production", "staging"}
        ):
            return True
        # Monnify signs webhooks with the merchant client secret key; there is no separate webhook secret.
        return verify_monnify_webhook_signature(raw_body, signature_header, self.secret_key)
