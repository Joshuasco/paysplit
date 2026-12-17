"""FR-04: liveness must only be approved on an explicit provider pass."""

import httpx
import pytest
import respx

from app.core.enums import KycStatus
from app.integrations.kyc_dojah import DojahNigeriaVerificationProvider

LIVENESS_URL = "https://sandbox.dojah.io/api/v1/ml/liveness/"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("body", "expected"),
    [
        ({"entity": {"liveness": {"liveness_check": True, "liveness_probability": 0.98}}}, KycStatus.APPROVED),
        ({"entity": {"liveness": {"liveness_check": False}}}, KycStatus.ACTION_REQUIRED),
        ({"entity": {}}, KycStatus.ACTION_REQUIRED),  # previously defaulted to approved
        ({"entity": {"success": True}}, KycStatus.ACTION_REQUIRED),
        ({"entity": {"liveness": {"liveness_check": "true"}}}, KycStatus.ACTION_REQUIRED),
    ],
)
async def test_dojah_liveness_requires_explicit_pass(body: dict, expected: KycStatus) -> None:
    provider = DojahNigeriaVerificationProvider(
        base_url="https://sandbox.dojah.io", app_id="app", private_key="key"
    )
    with respx.mock(assert_all_called=True) as mock:
        mock.post(LIVENESS_URL).mock(return_value=httpx.Response(200, json=body))
        result = await provider.submit_liveness(
            user_id="u1", provider_reference="ref-1", image_base64="data:image/jpeg;base64,AAAA"
        )
    assert result.status == expected
