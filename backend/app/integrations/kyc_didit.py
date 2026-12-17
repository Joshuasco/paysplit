"""Didit International KYC sandbox adapter (ID + biometric liveness)."""

import hashlib
import hmac
from typing import Any

import httpx

from app.core.config import get_settings
from app.core.enums import KycRegion, KycStatus
from app.integrations.base import KycStartResult, VerificationProvider
from app.integrations.kyc_dojah import KycProviderError


def _map_didit_status(status: str) -> KycStatus:
    mapping = {
        "Not Started": KycStatus.NOT_STARTED,
        "In Progress": KycStatus.IN_PROGRESS,
        "In Review": KycStatus.PENDING_REVIEW,
        "Approved": KycStatus.APPROVED,
        "Declined": KycStatus.REJECTED,
        "Expired": KycStatus.ACTION_REQUIRED,
    }
    return mapping.get(status, KycStatus.PENDING_REVIEW)


class DiditInternationalVerificationProvider(VerificationProvider):
    """International KYC adapter backed by Didit verification API."""

    region = KycRegion.INTERNATIONAL
    provider_name = "didit"

    def __init__(
        self,
        *,
        base_url: str | None = None,
        api_key: str | None = None,
        webhook_secret: str | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        settings = get_settings()
        self.base_url = (base_url or settings.didit_base_url).rstrip("/")
        self.api_key = api_key if api_key is not None else settings.didit_api_key
        self.webhook_secret = webhook_secret if webhook_secret is not None else settings.didit_webhook_secret
        self._external_client = client

    def _headers(self) -> dict[str, str]:
        if not self.api_key or self.api_key.startswith("UPDATE_ME"):
            raise KycProviderError(
                "Didit sandbox API key (DIDIT_API_KEY) is not configured in backend/.env.",
                status_code=503,
            )
        return {"x-api-key": self.api_key, "Content-Type": "application/json"}

    async def _request(self, method: str, path: str, *, json_body: dict | None = None) -> Any:
        url = f"{self.base_url}{path}"
        headers = self._headers()
        if self._external_client is not None:
            resp = await self._external_client.request(method, url, json=json_body, headers=headers)
        else:
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.request(method, url, json=json_body, headers=headers)
        data = resp.json() if resp.content else {}
        if not resp.is_success:
            raise KycProviderError(data.get("detail") or f"Didit HTTP {resp.status_code}", status_code=502)
        return data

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
        """Create a Didit verification session for international identity verification."""
        data = await self._request(
            "POST",
            "/v1/session/",
            json_body={
                "vendor_data": user_id,
                "metadata": {"id_type": id_type, "country": country, "name": f"{first_name} {last_name}"},
            },
        )
        session_id = str(data.get("session_id") or data.get("id"))
        return KycStartResult(
            provider_name=self.provider_name,
            provider_reference=session_id,
            status=_map_didit_status(data.get("status", "In Progress")),
            challenge_url=data.get("url"),
            message="International verification session created.",
        )

    async def submit_liveness(
        self,
        *,
        user_id: str,
        provider_reference: str,
        image_base64: str,
    ) -> KycStartResult:
        """Fetch latest Didit decision or submit liveness check for session."""
        data = await self._request("GET", f"/v1/session/{provider_reference}/decision/")
        status = _map_didit_status(data.get("status", "In Review"))
        return KycStartResult(
            provider_name=self.provider_name,
            provider_reference=provider_reference,
            status=status,
            message="Verification status synchronized with Didit.",
        )

    async def get_status(self, *, provider_reference: str) -> KycStatus:
        """Fetch current Didit verification status."""
        data = await self._request("GET", f"/v1/session/{provider_reference}/decision/")
        return _map_didit_status(data.get("status", "In Review"))

    def verify_webhook_signature(self, raw_body: bytes, signature_header: str) -> bool:
        """Verify Didit HMAC-SHA256 webhook signature."""
        if not self.webhook_secret or not signature_header:
            return False
        expected = hmac.new(self.webhook_secret.encode(), raw_body, hashlib.sha256).hexdigest()
        return hmac.compare_digest(signature_header.strip(), expected)
