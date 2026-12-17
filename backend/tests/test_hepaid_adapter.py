"""Unit tests for HePaid adapter (Idempotency-Key, envelope parsing, HMAC webhook verification)."""

import hashlib
import hmac
import json

import httpx
import pytest
import respx

from app.core.enums import TransactionStatus, VirtualAccountStatus
from app.integrations.hepaid import (
    HePaidApiError,
    HePaidPaymentProvider,
    verify_hepaid_webhook_signature,
)


def test_hepaid_webhook_signature_verification() -> None:
    """Verify HMAC-SHA256 signature verification, tamper rejection, and replay window."""
    secret = "whsec_test_secret_123"
    body = b'{"id":"evt_1","type":"virtual_account.credited"}'
    ts = 1762011096
    sig = hmac.new(secret.encode(), f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
    header = f"t={ts},v1={sig}"

    assert verify_hepaid_webhook_signature(body, header, secret, now_ts=float(ts + 10)) is True
    assert verify_hepaid_webhook_signature(body + b" ", header, secret, now_ts=float(ts + 10)) is False
    assert verify_hepaid_webhook_signature(body, header, secret, now_ts=float(ts + 400)) is False
    assert verify_hepaid_webhook_signature(body, "invalid", secret, now_ts=float(ts)) is False


@pytest.mark.asyncio
@respx.mock
async def test_hepaid_virtual_account_and_transfer_send_idempotency_key() -> None:
    """Ensure HePaid adapter sends Authorization and Idempotency-Key headers and parses envelopes."""
    base = "https://hepaid-be-dev-14573850302.europe-west1.run.app/v1"

    va_route = respx.post(f"{base}/virtual-accounts").mock(
        return_value=httpx.Response(
            200,
            json={
                "success": True,
                "data": {
                    "reference": "va_user_1",
                    "status": "Active",
                    "currency": "NGN",
                    "accountName": "PaySplit - Paul Clarke",
                    "accounts": [
                        {
                            "bankCode": "035",
                            "bankName": "Wema bank",
                            "accountNumber": "0012345678",
                            "accountName": "PaySplit - Paul Clarke",
                        }
                    ],
                },
                "error": None,
            },
        )
    )

    tr_route = respx.post(f"{base}/transfers").mock(
        return_value=httpx.Response(
            200,
            json={
                "success": True,
                "data": {
                    "reference": "tr_1",
                    "status": "Pending",
                    "amount": 500000,
                    "fee": 5000,
                    "failureReason": None,
                },
                "error": None,
            },
        )
    )

    provider = HePaidPaymentProvider(base_url=base, secret_key="hp_test_sk_dummy", webhook_secret="whsec_x")

    va = await provider.provision_virtual_account(
        reference="va_user_1",
        external_id="user-1",
        email="paul@example.com",
        name="Paul Clarke",
        currency="NGN",
        identity_type="bvn",
        identity_number="22222222222",
    )
    assert va.status == VirtualAccountStatus.ACTIVE
    assert va.account_number == "0012345678"
    assert va_route.calls[0].request.headers["Idempotency-Key"] == "va-create-va_user_1"
    assert va_route.calls[0].request.headers["Authorization"] == "Bearer hp_test_sk_dummy"
    req_json = json.loads(va_route.calls[0].request.content)
    assert req_json["identity"] == {"type": "Bvn", "number": "22222222222"}

    tr = await provider.initiate_transfer(
        reference="tr_1",
        idempotency_key="idem-tr-1",
        amount_minor=500000,
        currency="NGN",
        bank_code="058",
        account_number="0123456789",
        account_name="FUNKE ADEBAYO",
        narration="Allowance",
    )
    assert tr.status == TransactionStatus.PENDING
    assert tr.fee_minor == 5000
    assert tr_route.calls[0].request.headers["Idempotency-Key"] == "idem-tr-1"


@pytest.mark.asyncio
@respx.mock
async def test_hepaid_error_envelope_raises_structured_error() -> None:
    """HePaid `success: false` errors surface with code and status."""
    base = "https://hepaid-be-dev-14573850302.europe-west1.run.app/v1"
    respx.get(f"{base}/banks/resolve").mock(
        return_value=httpx.Response(
            422,
            json={
                "success": False,
                "data": None,
                "error": {
                    "code": "invalid_recipient",
                    "message": "Account not found",
                    "details": None,
                },
            },
        )
    )
    provider = HePaidPaymentProvider(base_url=base, secret_key="hp_test_sk_dummy")
    with pytest.raises(HePaidApiError) as exc_info:
        await provider.resolve_bank_account(bank_code="058", account_number="0000000000")
    assert exc_info.value.code == "invalid_recipient"
    assert exc_info.value.status_code == 422
