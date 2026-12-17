"""End-to-end API integration tests covering Auth, KYC, Wallets, Beneficiaries, Split Rules, Webhooks, and Admin."""

from collections.abc import AsyncIterator
import hashlib
import hmac
import json
import time

import httpx
import pytest
import respx
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.core.security import hash_password
from app.db.base import Base, get_db
from app.db.models import AdminUser
from app.main import app


def _sign_hepaid_webhook(raw_body: bytes, secret: str) -> str:
    ts = str(int(time.time()))
    sig = hmac.new(secret.encode(), f"{ts}.".encode() + raw_body, hashlib.sha256).hexdigest()
    return f"t={ts},v1={sig}"


@pytest.mark.asyncio
async def test_full_paysplit_lifecycle_and_rbac_constraints(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    """Exercise full customer + admin lifecycle against isolated SQLite DB with mocked external APIs."""
    settings = get_settings()
    monkeypatch.setattr(settings, "app_env", "test")
    monkeypatch.setattr(settings, "payment_provider", "hepaid")
    monkeypatch.setattr(settings, "hepaid_secret_key", "test_hepaid_secret")
    monkeypatch.setattr(settings, "hepaid_webhook_secret", "test_hepaid_wh_secret")
    monkeypatch.setattr(settings, "dojah_app_id", "test_dojah_app")
    monkeypatch.setattr(settings, "dojah_private_key", "test_dojah_key")
    monkeypatch.setattr(settings, "didit_api_key", "test_didit_key")

    sent_otps: dict[str, list[str]] = {}

    async def _fake_send_otp_email(*, to_email: str, first_name: str, code: str, purpose: str = "email_verify") -> None:
        sent_otps.setdefault(to_email, []).append(code)

    async def _fake_send_email(**_kwargs) -> bool:
        return True

    # Patch OTP & email dispatchers imported in route/service modules
    monkeypatch.setattr("app.api.routes.auth.send_otp_email", _fake_send_otp_email)
    monkeypatch.setattr("app.api.routes.admin_auth.send_otp_email", _fake_send_otp_email)
    monkeypatch.setattr("app.services.notifications.send_email", _fake_send_email)

    db_file = tmp_path / "integration_test.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

    async def _override_get_db() -> AsyncIterator[AsyncSession]:
        async with session_factory() as session:
            yield session

    # Seed isolated super-admin account
    async with session_factory() as seed_session:
        admin = AdminUser(
            first_name="Ada",
            last_name="Admin",
            email="admin@paysplit.ng",
            password_hash=hash_password("AdminPass123!"),
            role_label="Super Admin",
            is_active=True,
        )
        seed_session.add(admin)
        await seed_session.commit()

    app.dependency_overrides[get_db] = _override_get_db

    sample_b64 = "aGVsbG8td29ybGQtbGl2ZW5lc3MtaW1hZ2UtMTIzNDU="  # base64 valid payload

    try:
        with respx.mock(assert_all_called=False) as mock_http:
            # Dojah Nigeria BVN + liveness mocks
            mock_http.get("https://sandbox.dojah.io/api/v1/kyc/bvn").mock(
                return_value=httpx.Response(200, json={"entity": {"bvn": "22222222222", "first_name": "Paul"}})
            )
            mock_http.post("https://sandbox.dojah.io/api/v1/ml/liveness/").mock(
                return_value=httpx.Response(200, json={"entity": {"liveness": {"liveness_check": True}}})
            )
            # HePaid VA, banks, name enquiry, transfers mocks
            mock_http.post("https://hepaid-be-dev-14573850302.europe-west1.run.app/v1/virtual-accounts").mock(
                return_value=httpx.Response(
                    201,
                    json={
                        "success": True,
                        "data": {
                            "reference": "paysplit-va-ref",
                            "status": "Active",
                            "currency": "NGN",
                            "accountName": "Paul Customer",
                            "accounts": [
                                {
                                    "accountNumber": "9012345678",
                                    "accountName": "Paul Customer",
                                    "bankName": "Wema Bank",
                                    "bankCode": "035",
                                }
                            ],
                        },
                    },
                )
            )
            mock_http.get("https://hepaid-be-dev-14573850302.europe-west1.run.app/v1/banks").mock(
                return_value=httpx.Response(
                    200,
                    json={"success": True, "data": [{"code": "058", "name": "GTBank"}]},
                )
            )
            mock_http.get("https://hepaid-be-dev-14573850302.europe-west1.run.app/v1/banks/resolve").mock(
                return_value=httpx.Response(
                    200,
                    json={
                        "success": True,
                        "data": {
                            "bankCode": "058",
                            "accountNumber": "0123456857",
                            "accountName": "JOHN DOE",
                        },
                    },
                )
            )
            transfer_calls = {"count": 0}

            def _transfer_handler(request: httpx.Request) -> httpx.Response:
                transfer_calls["count"] += 1
                body = json.loads(request.content.decode())
                return httpx.Response(
                    201,
                    json={
                        "success": True,
                        "data": {
                            "reference": body["reference"],
                            "status": "Pending",
                            "amount": body["amount"],
                            "fee": 0,
                        },
                    },
                )

            mock_http.post("https://hepaid-be-dev-14573850302.europe-west1.run.app/v1/transfers").mock(
                side_effect=_transfer_handler
            )

            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
                # 1. Signup -> OTP verify -> OTP login & Set Password -> Password login
                signup_resp = await client.post(
                    "/api/v1/auth/signup",
                    json={"first_name": "Paul", "last_name": "Okoro", "email": "paul@example.com"},
                )
                assert signup_resp.status_code == 201
                otp_code = sent_otps["paul@example.com"][-1]

                verify_resp = await client.post(
                    "/api/v1/auth/verify-email",
                    json={"email": "paul@example.com", "code": otp_code},
                )
                assert verify_resp.status_code == 200
                token_bundle = verify_resp.json()
                cust_headers = {"Authorization": f"Bearer {token_bundle['access_token']}"}
                assert token_bundle["user"]["email_verified"] is True
                assert token_bundle["user"]["has_password"] is False

                # FR-06: an email-verified (pre-KYC) user MAY configure Wallets and draft rules...
                pre_kyc_wallet = await client.post(
                    "/api/v1/destinations/wallets",
                    headers=cust_headers,
                    json={"name": "Pre-KYC Savings", "category": "Savings"},
                )
                assert pre_kyc_wallet.status_code == 201
                pre_kyc_rule = await client.post(
                    "/api/v1/splits/rules",
                    headers=cust_headers,
                    json={
                        "name": "Pre-KYC Rule",
                        "destination_type": "wallet",
                        "destination_id": pre_kyc_wallet.json()["id"],
                        "allocation_method": "percentage",
                        "allocation_value": 1000,
                        "priority": 9,
                        "activate": True,
                    },
                )
                assert pre_kyc_rule.status_code == 201
                # ...but activation is withheld until KYC approval: saved as a draft (FR-16)
                assert pre_kyc_rule.json()["status"] == "draft"
                blocked_activate = await client.patch(
                    f"/api/v1/splits/rules/{pre_kyc_rule.json()['id']}",
                    headers=cust_headers,
                    json={"status": "active"},
                )
                assert blocked_activate.status_code == 403
                # ...and financial execution stays blocked on the backend
                blocked_preview = await client.get("/api/v1/splits/run-now/preview", headers=cust_headers)
                assert blocked_preview.status_code == 403
                blocked_run = await client.post("/api/v1/splits/run-now", headers=cust_headers)
                assert blocked_run.status_code == 403

                # Customer token MUST be rejected by Admin endpoints (401)
                blocked_admin = await client.get("/api/v1/admin/overview", headers=cust_headers)
                assert blocked_admin.status_code == 401

                # Set initial password and test password login
                set_pw = await client.post(
                    "/api/v1/auth/set-password",
                    headers=cust_headers,
                    json={"new_password": "PaulSecret123!", "confirm_password": "PaulSecret123!"},
                )
                assert set_pw.status_code == 200

                pw_login = await client.post(
                    "/api/v1/auth/login",
                    json={"email": "paul@example.com", "password": "PaulSecret123!", "remember_me": True},
                )
                assert pw_login.status_code == 200
                cust_headers = {"Authorization": f"Bearer {pw_login.json()['access_token']}"}

                # Also create a second unverified user WITH password at signup to verify password+OTP gating
                await client.post(
                    "/api/v1/auth/signup",
                    json={
                        "first_name": "Unverified",
                        "last_name": "User",
                        "email": "unverified@example.com",
                        "password": "UnverifiedPass123!",
                    },
                )
                # Login before OTP verification MUST fail (403)
                pre_otp_login = await client.post(
                    "/api/v1/auth/login",
                    json={"email": "unverified@example.com", "password": "UnverifiedPass123!"},
                )
                assert pre_otp_login.status_code == 403

                unverified_verify = await client.post(
                    "/api/v1/auth/verify-email",
                    json={"email": "unverified@example.com", "code": sent_otps["unverified@example.com"][-1]},
                )
                unverified_user_id = unverified_verify.json()["user"]["id"]
                assert unverified_verify.json()["user"]["has_password"] is True

                # Password login succeeds immediately after OTP verification
                post_otp_login = await client.post(
                    "/api/v1/auth/login",
                    json={"email": "unverified@example.com", "password": "UnverifiedPass123!"},
                )
                assert post_otp_login.status_code == 200

                # 2. Admin login & strict gating against unverified user
                adm_login = await client.post(
                    "/api/v1/admin/auth/login",
                    json={"email": "admin@paysplit.ng", "password": "AdminPass123!"},
                )
                assert adm_login.status_code == 200
                adm_headers = {"Authorization": f"Bearer {adm_login.json()['access_token']}"}

                adm_fail_pay = await client.post(
                    f"/api/v1/admin/users/{unverified_user_id}/pay-salary",
                    headers=adm_headers,
                    json={"amount_minor": 1000000, "currency": "NGN"},
                )
                assert adm_fail_pay.status_code == 403

                # 3. Complete Nigeria KYC + Liveness + VA provisioning
                basics_resp = await client.post(
                    "/api/v1/kyc/profile-basics",
                    headers=cust_headers,
                    json={"country": "Nigeria", "phone_number": "08012345678"},
                )
                assert basics_resp.status_code == 200
                assert basics_resp.json()["profile_basics_done"] is True

                ng_resp = await client.post(
                    "/api/v1/kyc/nigeria/verify",
                    headers=cust_headers,
                    json={"id_type": "bvn", "id_number": "22222222222"},
                )
                assert ng_resp.status_code == 200
                assert ng_resp.json()["masked_id_number"] == "*******2222"

                live_resp = await client.post(
                    "/api/v1/kyc/liveness",
                    headers=cust_headers,
                    json={"image_base64": sample_b64, "identity_number_for_va": "22222222222"},
                )
                assert live_resp.status_code == 200
                live_data = live_resp.json()
                assert live_data["kyc_status"] == "approved"
                assert live_data["salary_account"]["status"] == "active"
                assert live_data["salary_account"]["account_number"] == "9012345678"

                # 4. Salary Source + Wallets + Beneficiaries
                sal_src = await client.patch(
                    "/api/v1/profile/salary-source",
                    headers=cust_headers,
                    # Declared salary (60M) deliberately differs from the confirmed pay-in (50M) to prove FR-15.
                    json={"employer_name": "Acme Ltd", "monthly_salary_minor": 60000000, "expected_salary_day": 25},
                )
                assert sal_src.status_code == 200
                assert sal_src.json()["expected_salary_day"] == 25

                w_resp = await client.post(
                    "/api/v1/destinations/wallets",
                    headers=cust_headers,
                    json={"name": "House Rent", "category": "Rent", "target_amount_minor": 20000000, "accent_color": "Blue"},
                )
                assert w_resp.status_code == 201
                wallet_id = w_resp.json()["id"]

                banks_resp = await client.get("/api/v1/destinations/banks", headers=cust_headers)
                assert banks_resp.status_code == 200
                assert banks_resp.json()[0]["code"] == "058"

                resolve_resp = await client.get(
                    "/api/v1/destinations/banks/resolve?bank_code=058&account_number=0123456857",
                    headers=cust_headers,
                )
                assert resolve_resp.status_code == 200
                assert resolve_resp.json()["account_name"] == "JOHN DOE"

                b_resp = await client.post(
                    "/api/v1/destinations/beneficiaries",
                    headers=cust_headers,
                    json={
                        "name": "John Landlord",
                        "category": "Rent",
                        "bank_code": "058",
                        "bank_name": "GTBank",
                        "account_number": "0123456857",
                        "account_name": "JOHN DOE",
                        "narration": "Monthly rent",
                    },
                )
                assert b_resp.status_code == 201
                ben_id = b_resp.json()["id"]
                assert b_resp.json()["masked_account_number"] == "******6857"

                # 5. Split Rules + 1-rule-per-destination enforcement
                r1 = await client.post(
                    "/api/v1/splits/rules",
                    headers=cust_headers,
                    json={
                        "name": "Rent Savings",
                        "destination_type": "wallet",
                        "destination_id": wallet_id,
                        "allocation_method": "fixed",
                        "allocation_value": 15000000,
                        "priority": 1,
                        "activate": True,
                    },
                )
                assert r1.status_code == 201

                dup_r1 = await client.post(
                    "/api/v1/splits/rules",
                    headers=cust_headers,
                    json={
                        "name": "Duplicate Rent Savings",
                        "destination_type": "wallet",
                        "destination_id": wallet_id,
                        "allocation_method": "fixed",
                        "allocation_value": 1000000,
                        "priority": 2,
                        "activate": True,
                    },
                )
                assert dup_r1.status_code == 409

                r2 = await client.post(
                    "/api/v1/splits/rules",
                    headers=cust_headers,
                    json={
                        "name": "Landlord Payout",
                        "destination_type": "beneficiary",
                        "destination_id": ben_id,
                        "allocation_method": "percentage",
                        "allocation_value": 2000,  # 20.00%
                        "priority": 2,
                        "activate": True,
                    },
                )
                assert r2.status_code == 201

                # 6. Admin Pay Salary (FR-32) -> auto split runs
                verified_user_id = token_bundle["user"]["id"]
                adm_pay = await client.post(
                    f"/api/v1/admin/users/{verified_user_id}/pay-salary",
                    headers=adm_headers,
                    json={"amount_minor": 50000000, "currency": "NGN", "sender_name": "Acme Payroll"},
                )
                assert adm_pay.status_code == 201
                payin = adm_pay.json()
                # FR-32: nothing is credited until the provider confirms the pay-in
                assert payin["status"] == "awaiting_payment"
                assert payin["salary_account"]["account_number"] == "9012345678"
                assert payin["split_execution"] is None
                assert (await client.get("/api/v1/dashboard", headers=cust_headers)).json()["salary_account_balance_minor"] == 0

                # Admin pays via the provider's sandbox bank simulator -> provider sends the signed webhook
                credit_payload = json.dumps(
                    {
                        "id": "evt-credit-001",
                        "type": "virtual_account.credited",
                        "data": {
                            "virtualAccount": {"reference": f"paysplit-va-{verified_user_id}"},
                            "transaction": {
                                "reference": "SIM-PAY-001",
                                "amountPaid": 50000000,
                                "currency": "NGN",
                                "sender": {"accountName": "Acme Payroll"},
                            },
                        },
                    }
                ).encode()
                credit_wh = await client.post(
                    "/api/v1/webhooks/hepaid",
                    content=credit_payload,
                    headers={
                        "HePaid-Signature": _sign_hepaid_webhook(credit_payload, "test_hepaid_wh_secret"),
                        "Content-Type": "application/json",
                    },
                )
                assert credit_wh.status_code == 200

                confirmed = (await client.get(f"/api/v1/admin/pay-ins/{payin['id']}", headers=adm_headers)).json()
                assert confirmed["status"] == "confirmed"
                assert confirmed["received_amount_minor"] == 50000000
                assert confirmed["provider_payment_reference"] == "SIM-PAY-001"
                split = confirmed["split_execution"]
                assert split["trigger_type"] == "admin_test"
                assert split["total_allocated_wallets_minor"] == 15000000
                # 20% of 50,000,000 = 10,000,000 reserved in clearing while transfer is Pending -> remaining = 25,000,000
                assert split["status"] == "pending"
                assert split["total_transferred_beneficiaries_minor"] == 0
                assert split["remaining_salary_minor"] == 25000000
                assert transfer_calls["count"] == 1
                runs = (await client.get("/api/v1/admin/test-runs", headers=adm_headers)).json()
                assert runs[0]["id"] == payin["id"] and runs[0]["status"] == "confirmed"

                # Duplicate Run Now on same already-split salary MUST be prevented (409)
                dup_run = await client.post("/api/v1/splits/run-now", headers=cust_headers)
                assert dup_run.status_code == 409

                # 7. Check Dashboard & Transactions & HePaid Transfer Failed Reversal Webhook
                dash_resp = await client.get("/api/v1/dashboard", headers=cust_headers)
                assert dash_resp.status_code == 200
                dash = dash_resp.json()
                assert dash["salary_account_balance_minor"] == 25000000
                assert dash["total_in_wallets_minor"] == 15000000

                txs_resp = await client.get("/api/v1/transactions", headers=cust_headers)
                assert txs_resp.status_code == 200
                txs = txs_resp.json()
                ben_tx = next(t for t in txs if t["tx_type"] == "beneficiary_transfer")
                assert ben_tx["status"] == "pending"

                # Simulate transfer.failed webhook -> compensates Salary Account back to 35,000,000
                fail_payload = json.dumps(
                    {
                        "id": "evt-fail-001",
                        "type": "transfer.failed",
                        "data": {"reference": ben_tx["provider_reference"], "failureReason": "Bank timeout"},
                    }
                ).encode()
                fail_sig = _sign_hepaid_webhook(fail_payload, "test_hepaid_wh_secret")
                wh_resp = await client.post(
                    "/api/v1/webhooks/hepaid",
                    content=fail_payload,
                    headers={"HePaid-Signature": fail_sig, "Content-Type": "application/json"},
                )
                assert wh_resp.status_code == 200
                assert wh_resp.json()["received"] is True

                # Duplicate webhook event id returns duplicate: True cleanly
                wh_dup = await client.post(
                    "/api/v1/webhooks/hepaid",
                    content=fail_payload,
                    headers={"HePaid-Signature": fail_sig, "Content-Type": "application/json"},
                )
                assert wh_dup.status_code == 200
                assert wh_dup.json()["duplicate"] is True

                # Salary balance should now reflect reversal: 25,000,000 + 10,000,000 = 35,000,000
                dash_after_fail = (await client.get("/api/v1/dashboard", headers=cust_headers)).json()
                assert dash_after_fail["salary_account_balance_minor"] == 35000000

                # 8. Move Wallet funds back to Salary (FR-11) & Manual Run Now once
                mts_headers = {**cust_headers, "Idempotency-Key": "mts-test-1"}
                mts_resp = await client.post(
                    f"/api/v1/destinations/wallets/{wallet_id}/move-to-salary",
                    headers=mts_headers,
                    json={"amount_minor": 5000000},
                )
                assert mts_resp.status_code == 200
                # FR-11: a replayed move request must not move the same funds twice
                mts_replay = await client.post(
                    f"/api/v1/destinations/wallets/{wallet_id}/move-to-salary",
                    headers=mts_headers,
                    json={"amount_minor": 5000000},
                )
                assert mts_replay.status_code == 409
                dash_after_mts = (await client.get("/api/v1/dashboard", headers=cust_headers)).json()
                assert dash_after_mts["total_in_wallets_minor"] == 10000000
                assert dash_after_mts["salary_account_balance_minor"] == 40000000

                # Manual Run Now against the new latest credit (WALLET_TO_SALARY) works once, then 409 on repeat
                preview = await client.get("/api/v1/splits/run-now/preview", headers=cust_headers)
                assert preview.status_code == 200
                assert preview.json()["available_salary_minor"] == 40000000
                # FR-15: 20% is computed on the confirmed 50M salary payment, not the declared 60M
                pct_item = next(i for i in preview.json()["items"] if i["allocation_method"] == "percentage" and i["priority"] == 2)
                assert pct_item["requested_amount_minor"] == 10000000

                manual_run = await client.post(
                    "/api/v1/splits/run-now",
                    headers={**cust_headers, "Idempotency-Key": "manual-run-test-1"},
                )
                assert manual_run.status_code == 200
                manual_data = manual_run.json()
                assert manual_data["status"] == "pending"

                # Simulate transfer.succeeded webhook for manual run beneficiary item
                txs_after_manual = (await client.get("/api/v1/transactions", headers=cust_headers)).json()
                latest_pending_ben = next(
                    t for t in txs_after_manual if t["tx_type"] == "beneficiary_transfer" and t["status"] == "pending"
                )
                succ_payload = json.dumps(
                    {
                        "id": "evt-succ-001",
                        "type": "transfer.succeeded",
                        "data": {"reference": latest_pending_ben["provider_reference"]},
                    }
                ).encode()
                succ_sig = _sign_hepaid_webhook(succ_payload, "test_hepaid_wh_secret")
                succ_wh = await client.post(
                    "/api/v1/webhooks/hepaid",
                    content=succ_payload,
                    headers={"HePaid-Signature": succ_sig, "Content-Type": "application/json"},
                )
                assert succ_wh.status_code == 200
                exec_after_succ = (
                    await client.get(f"/api/v1/splits/executions/{manual_data['id']}", headers=cust_headers)
                ).json()
                assert exec_after_succ["status"] == "successful"
                assert exec_after_succ["total_transferred_beneficiaries_minor"] == 10000000

                manual_repeat = await client.post(
                    "/api/v1/splits/run-now",
                    headers={**cust_headers, "Idempotency-Key": "manual-run-test-1"},
                )
                assert manual_repeat.status_code == 409

                # 9. Admin overview & user detail + Exports (CSV, Statement PDF, Receipt PDF)
                adm_overview = await client.get("/api/v1/admin/overview", headers=adm_headers)
                assert adm_overview.status_code == 200
                assert adm_overview.json()["verified_users"] == 1
                assert adm_overview.json()["total_salary_paid_minor"] == 50000000

                adm_detail = await client.get(f"/api/v1/admin/users/{verified_user_id}", headers=adm_headers)
                assert adm_detail.status_code == 200
                assert adm_detail.json()["summary"]["eligible_for_pay_in"] is True

                csv_resp = await client.get("/api/v1/transactions/statement.csv", headers=cust_headers)
                assert csv_resp.status_code == 200
                assert "text/csv" in csv_resp.headers["content-type"]
                assert "Reference,Type,Status" in csv_resp.text

                # Scope §6 data export: own data only, identifiers masked, no secrets
                export_resp = await client.get("/api/v1/profile/export", headers=cust_headers)
                assert export_resp.status_code == 200
                assert "attachment" in export_resp.headers["content-disposition"]
                exported = export_resp.json()
                assert exported["profile"]["email"] == "paul@example.com"
                assert exported["beneficiaries"][0]["masked_account_number"] == "******6857"
                assert "0123456857" not in export_resp.text
                assert "password" not in export_resp.text.lower()
                assert exported["identity_verifications"][0]["masked_id_number"] == "*******2222"

                stmt_pdf = await client.get("/api/v1/transactions/statement.pdf", headers=cust_headers)
                assert stmt_pdf.status_code == 200
                assert stmt_pdf.content.startswith(b"%PDF")

                rcpt_pdf = await client.get(f"/api/v1/transactions/{ben_tx['id']}/receipt.pdf", headers=cust_headers)
                assert rcpt_pdf.status_code == 200
                assert rcpt_pdf.content.startswith(b"%PDF")
    finally:
        app.dependency_overrides.clear()
        await engine.dispose()
