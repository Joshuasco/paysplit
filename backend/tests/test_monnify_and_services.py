"""Unit & integration tests for Monnify adapter, Resend email service, and Neon S3 storage."""

import hashlib
import hmac
import json

import httpx
import pytest
import respx

from app.core.config import get_settings
from app.core.enums import TransactionStatus, VirtualAccountStatus
from app.integrations.monnify import MonnifyPaymentProvider, verify_monnify_webhook_signature
from app.services.email import send_otp_email
from app.services.storage import _sigv4_sign_headers, upload_bytes_to_storage


def test_monnify_webhook_hmac_sha512_verification() -> None:
    """Validate Monnify SHA-512 HMAC webhook signature checks."""
    secret = "HKULC09C4T4Y3X59YK17RYBH8MA5W3PB"
    body = b'{"eventType":"SUCCESSFUL_TRANSACTION","eventData":{"amountPaid":500000}}'
    valid_sig = hmac.new(secret.encode("utf-8"), body, hashlib.sha512).hexdigest()

    assert verify_monnify_webhook_signature(body, valid_sig, secret) is True
    assert verify_monnify_webhook_signature(body, valid_sig.upper(), secret) is True
    assert verify_monnify_webhook_signature(body, "deadbeef", secret) is False
    assert verify_monnify_webhook_signature(body, valid_sig, "UPDATE_ME_MONNIFY") is False


@pytest.mark.asyncio
async def test_monnify_adapter_auth_va_banks_and_transfer() -> None:
    """Verify Monnify bearer auth, reserved account, bank list/resolve, and single disbursement calls."""
    with respx.mock(assert_all_called=True) as mock_http:
        mock_http.post("https://sandbox.monnify.com/api/v1/auth/login").mock(
            return_value=httpx.Response(
                200,
                json={"requestSuccessful": True, "responseBody": {"accessToken": "monnify_tok_123"}},
            )
        )
        mock_http.post("https://sandbox.monnify.com/api/v2/bank-transfer/reserved-accounts").mock(
            return_value=httpx.Response(
                200,
                json={
                    "requestSuccessful": True,
                    "responseBody": {
                        "accountReference": "paysplit-va-u1",
                        "currencyCode": "NGN",
                        "accounts": [
                            {
                                "accountNumber": "9676688882",
                                "accountName": "PaySplit - Ada Okoro",
                                "bankName": "Wema Bank",
                                "bankCode": "035",
                            }
                        ],
                    },
                },
            )
        )
        mock_http.get("https://sandbox.monnify.com/api/v1/banks").mock(
            return_value=httpx.Response(
                200,
                json={"requestSuccessful": True, "responseBody": [{"code": "058", "name": "GTBank"}]},
            )
        )
        mock_http.get("https://sandbox.monnify.com/api/v1/disbursements/account/validate").mock(
            return_value=httpx.Response(
                200,
                json={
                    "requestSuccessful": True,
                    "responseBody": {"accountNumber": "0123456857", "accountName": "JOHN DOE"},
                },
            )
        )
        mock_http.post("https://sandbox.monnify.com/api/v2/disbursements/single").mock(
            return_value=httpx.Response(
                200,
                json={
                    "requestSuccessful": True,
                    "responseBody": {"reference": "TRF-001", "status": "PENDING", "fee": 10.75},
                },
            )
        )

        async with httpx.AsyncClient() as http:
            provider = MonnifyPaymentProvider(
                base_url="https://sandbox.monnify.com",
                api_key="MK_TEST_EXAMPLE",
                secret_key="SECRET_EXAMPLE",
                contract_code="7835490446",
                wallet_account_number="9676688882",
                client=http,
            )
            va = await provider.provision_virtual_account(
                reference="paysplit-va-u1",
                external_id="user-1",
                email="ada@example.com",
                name="Ada Okoro",
                currency="NGN",
                identity_type="bvn",
                identity_number="22222222222",
            )
            assert va.provider_name == "monnify"
            assert va.status == VirtualAccountStatus.ACTIVE
            assert va.account_number == "9676688882"
            assert va.bank_name == "Wema Bank"

            banks = await provider.list_banks()
            assert banks[0].code == "058"

            resolved = await provider.resolve_bank_account(bank_code="058", account_number="0123456857")
            assert resolved.account_name == "JOHN DOE"

            tr = await provider.initiate_transfer(
                reference="TRF-001",
                idempotency_key="idem-001",
                amount_minor=1_500_000,
                currency="NGN",
                bank_code="058",
                account_number="0123456857",
                account_name="JOHN DOE",
                narration="Rent split",
            )
            assert tr.status == TransactionStatus.PENDING
            assert tr.fee_minor == 1075


@pytest.mark.asyncio
async def test_resend_email_dispatch_uses_paysplit_domain(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify Resend HTTP dispatch uses paysplit.name.ng sender and Bearer API key."""
    settings = get_settings()
    monkeypatch.setattr(settings, "app_env", "development")
    monkeypatch.setattr(settings, "email_provider", "resend")
    monkeypatch.setattr(settings, "resend_api_key", "re_test_key_123")
    monkeypatch.setattr(settings, "email_from", "noreply@paysplit.name.ng")
    monkeypatch.setattr(settings, "email_from_name", "PaySplit")

    captured: dict = {}

    def _handle_resend(request: httpx.Request) -> httpx.Response:
        captured["auth"] = request.headers.get("Authorization")
        captured["json"] = json.loads(request.content.decode())
        return httpx.Response(200, json={"id": "email_123"})

    with respx.mock(assert_all_called=True) as mock_http:
        mock_http.post("https://api.resend.com/emails").mock(side_effect=_handle_resend)
        sent = await send_otp_email(to_email="user@example.com", first_name="Paul", code="123456", purpose="email_verify")

    assert sent is True
    assert captured["auth"] == "Bearer re_test_key_123"
    assert captured["json"]["from"] == "PaySplit <noreply@paysplit.name.ng>"
    assert "123456" in captured["json"]["text"]


@pytest.mark.asyncio
async def test_neon_s3_storage_sigv4_and_upload(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify AWS SigV4 signing headers and Neon S3 bucket upload path."""
    headers = _sigv4_sign_headers(
        method="PUT",
        url="https://s3.eu-central-1.neon.tech/paysplit-kyc-receipts/kyc/u1/selfie.jpg",
        region="eu-central-1",
        access_key_id="AKIA_NEON_TEST",
        secret_access_key="SECRET_NEON_TEST",
        payload=b"jpeg-bytes",
        content_type="image/jpeg",
    )
    assert "AWS4-HMAC-SHA256 Credential=AKIA_NEON_TEST/" in headers["Authorization"]
    assert headers["x-amz-content-sha256"] == hashlib.sha256(b"jpeg-bytes").hexdigest()

    settings = get_settings()
    monkeypatch.setattr(settings, "app_env", "development")
    monkeypatch.setattr(settings, "storage_provider", "s3")
    monkeypatch.setattr(settings, "aws_endpoint_url_s3", "https://s3.eu-central-1.neon.tech")
    monkeypatch.setattr(settings, "aws_access_key_id", "AKIA_NEON_TEST")
    monkeypatch.setattr(settings, "aws_secret_access_key", "SECRET_NEON_TEST")
    monkeypatch.setattr(settings, "aws_region", "eu-central-1")
    monkeypatch.setattr(settings, "s3_storage_bucket", "paysplit-kyc-receipts")

    # Force httpx fallback branch by simulating boto3 call or testing real upload path
    with respx.mock(assert_all_called=False) as mock_http:
        mock_http.put("https://s3.eu-central-1.neon.tech/paysplit-kyc-receipts/kyc/u1/selfie.jpg").mock(
            return_value=httpx.Response(200)
        )
        uri = await upload_bytes_to_storage(
            object_path="kyc/u1/selfie.jpg",
            data=b"jpeg-bytes",
            content_type="image/jpeg",
        )
    assert uri == "s3://paysplit-kyc-receipts/kyc/u1/selfie.jpg"
