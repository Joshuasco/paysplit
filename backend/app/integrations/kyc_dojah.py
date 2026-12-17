"""Dojah Nigeria KYC sandbox adapter (BVN/NIN + liveness selfie)."""

from typing import Any

import httpx

from app.core.config import get_settings
from app.core.enums import KycRegion, KycStatus
from app.integrations.base import KycStartResult, VerificationProvider


class KycProviderError(RuntimeError):
    """Raised when a KYC provider call fails or credentials are missing."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        self.status_code = status_code
        super().__init__(message)


class DojahNigeriaVerificationProvider(VerificationProvider):
    """Nigeria KYC adapter backed by Dojah Sandbox REST API."""

    region = KycRegion.NIGERIA
    provider_name = "dojah"

    def __init__(
        self,
        *,
        base_url: str | None = None,
        app_id: str | None = None,
        private_key: str | None = None,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        settings = get_settings()
        self.base_url = (base_url or settings.dojah_base_url).rstrip("/")
        self.app_id = app_id if app_id is not None else settings.dojah_app_id
        self.private_key = private_key if private_key is not None else settings.dojah_private_key
        self._external_client = client

    def _headers(self) -> dict[str, str]:
        if (
            not self.app_id
            or self.app_id.startswith("UPDATE_ME")
            or not self.private_key
            or self.private_key.startswith("UPDATE_ME")
        ):
            raise KycProviderError(
                "Dojah sandbox credentials (DOJAH_APP_ID, DOJAH_PRIVATE_KEY) are not configured in backend/.env.",
                status_code=503,
            )
        return {
            "AppId": self.app_id,
            "Authorization": self.private_key,
            "Content-Type": "application/json",
        }

    async def _request(self, method: str, path: str, *, params: dict | None = None, json_body: dict | None = None) -> Any:
        url = f"{self.base_url}{path}"
        headers = self._headers()
        if self._external_client is not None:
            resp = await self._external_client.request(method, url, params=params, json=json_body, headers=headers)
        else:
            async with httpx.AsyncClient(timeout=20.0) as client:
                resp = await client.request(method, url, params=params, json=json_body, headers=headers)

        data = resp.json() if resp.content else {}
        if not resp.is_success:
            msg = data.get("error") or data.get("message") or f"Dojah HTTP {resp.status_code}"
            raise KycProviderError(str(msg), status_code=resp.status_code if resp.status_code < 500 else 502)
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
        """Verify Nigerian BVN or NIN against Dojah sandbox."""
        doc = id_type.lower()
        if doc == "bvn":
            data = await self._request("GET", "/api/v1/kyc/bvn", params={"bvn": id_number})
        elif doc == "nin":
            data = await self._request("GET", "/api/v1/kyc/nin", params={"nin": id_number})
        else:
            raise KycProviderError(f"Unsupported Nigerian ID type: {id_type}", status_code=400)

        entity = data.get("entity") or data.get("data") or data
        ref = str(entity.get("reference_id") or entity.get("nin") or entity.get("bvn") or f"dojah-{user_id}-{doc}")
        return KycStartResult(
            provider_name=self.provider_name,
            provider_reference=ref,
            status=KycStatus.IN_PROGRESS,
            message="Identity verified. Proceed to biometric liveness check.",
        )

    async def submit_liveness(
        self,
        *,
        user_id: str,
        provider_reference: str,
        image_base64: str,
    ) -> KycStartResult:
        """Verify liveness selfie via Dojah liveness endpoint."""
        clean_b64 = image_base64.split(",", 1)[1] if "," in image_base64 else image_base64
        data = await self._request(
            "POST",
            "/api/v1/ml/liveness/",
            json_body={"image": clean_b64},
        )
        entity = data.get("entity") or data
        liveness = entity.get("liveness") if isinstance(entity, dict) else None
        # FR-04: liveness is approved ONLY on an explicit provider pass; anything else (missing
        # field, false, malformed body) must not be treated as successful.
        is_live = isinstance(liveness, dict) and liveness.get("liveness_check") is True
        return KycStartResult(
            provider_name=self.provider_name,
            provider_reference=provider_reference,
            status=KycStatus.APPROVED if is_live else KycStatus.ACTION_REQUIRED,
            message=(
                "Liveness approved"
                if is_live
                else "Liveness check did not pass. Ensure good lighting, face the camera and retry."
            ),
        )

    async def get_status(self, *, provider_reference: str) -> KycStatus:
        """Return status for synchronous Dojah checks."""
        return KycStatus.PENDING_REVIEW
