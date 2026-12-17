"""Inbound signed webhook handlers for HePaid and Didit KYC."""

from datetime import UTC, datetime
import json

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.enums import (
    KycStatus,
    SplitExecutionTrigger,
    TransactionStatus,
)
from app.db.base import get_db
from app.db.models import KycVerification, SalaryAccount, User, WebhookEvent
from app.integrations.hepaid import HePaidPaymentProvider
from app.integrations.monnify import MonnifyPaymentProvider
from app.core.config import get_settings
from app.core.timeutils import pay_cycle_key
from app.integrations.kyc_didit import DiditInternationalVerificationProvider, _map_didit_status
from app.services.execution import reconcile_transfer_event, record_salary_pay_in
from app.services.notifications import dispatch_notification
from app.services.provisioning import provision_salary_account_for_user

router = APIRouter(prefix="/webhooks", tags=["webhooks"])


@router.post("/hepaid")
async def handle_hepaid_webhook(
    request: Request,
    hepaid_signature: str = Header(default="", alias="HePaid-Signature"),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Verify raw-body HMAC signature, deduplicate event ID, and reconcile payments/transfers (HePaid)."""
    raw_body = await request.body()
    provider = HePaidPaymentProvider()
    if not provider.verify_webhook_signature(raw_body, hepaid_signature):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid HePaid signature")

    payload = json.loads(raw_body.decode("utf-8"))
    event_id = str(payload.get("id", ""))
    event_type = str(payload.get("type", ""))
    data = payload.get("data") or {}

    if not event_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Missing event id")

    existing = (
        await db.execute(
            select(WebhookEvent).where(WebhookEvent.provider == "hepaid", WebhookEvent.event_id == event_id)
        )
    ).scalar_one_or_none()
    if existing is not None:
        return {"received": True, "duplicate": True}

    webhook_row = WebhookEvent(
        provider="hepaid",
        event_id=event_id,
        event_type=event_type,
        payload_json=payload,
        signature_valid=True,
    )
    db.add(webhook_row)
    await db.flush()

    if event_type == "virtual_account.credited":
        va_data = data.get("virtualAccount") or {}
        tx_data = data.get("transaction") or {}
        va_ref = va_data.get("reference")
        sa = (
            await db.execute(select(SalaryAccount).where(SalaryAccount.provider_reference == va_ref))
        ).scalar_one_or_none()
        if sa is not None:
            user = (await db.execute(select(User).where(User.id == sa.user_id))).scalar_one()
            sender = (tx_data.get("sender") or {}).get("accountName") or "Employer Payroll"
            pay_ref = str(tx_data.get("reference") or event_id)
            amount_minor = int(tx_data.get("amountPaid") or tx_data.get("amount") or 0)
            currency = str(tx_data.get("currency") or user.default_currency)
            cycle_key = pay_cycle_key()
            if amount_minor > 0:
                await record_salary_pay_in(
                    db,
                    user=user,
                    amount_minor=amount_minor,
                    currency=currency,
                    provider_reference=pay_ref,
                    sender_name=sender,
                    trigger_type=SplitExecutionTrigger.AUTOMATIC,
                    pay_cycle_key=cycle_key,
                    payment_provider=provider,
                )
    elif event_type == "transfer.succeeded":
        await reconcile_transfer_event(
            db,
            transfer_reference=str(data.get("reference", "")),
            new_status=TransactionStatus.SUCCESS,
        )
    elif event_type in {"transfer.failed", "transfer.reversed"}:
        mapped = TransactionStatus.FAILED if event_type == "transfer.failed" else TransactionStatus.REVERSED
        await reconcile_transfer_event(
            db,
            transfer_reference=str(data.get("reference", "")),
            new_status=mapped,
            failure_reason=data.get("failureReason"),
        )

    webhook_row.processed_at = datetime.now(UTC)
    await db.commit()
    return {"received": True}


@router.post("/monnify")
async def handle_monnify_webhook(
    request: Request,
    monnify_signature: str = Header(default="", alias="monnify-signature"),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Verify Monnify webhook signature, deduplicate, and reconcile collections/disbursements."""
    raw_body = await request.body()
    provider = MonnifyPaymentProvider()
    if not provider.verify_webhook_signature(raw_body, monnify_signature):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid Monnify signature")

    payload = json.loads(raw_body.decode("utf-8"))
    event_type = str(payload.get("eventType") or payload.get("eventData", {}).get("eventType") or "")
    event_data = payload.get("eventData") or payload
    # Monnify uses transactionReference/paymentReference as identifiers
    event_id = str(
        event_data.get("transactionReference")
        or event_data.get("paymentReference")
        or event_data.get("reference")
        or payload.get("eventId")
        or ""
    )
    if not event_id:
        # fallback: hash-like composite
        event_id = f"{event_type}:{event_data.get('amountPaid','')}:{event_data.get('paidOn','')}"
    existing = (
        await db.execute(select(WebhookEvent).where(WebhookEvent.provider == "monnify", WebhookEvent.event_id == event_id))
    ).scalar_one_or_none()
    if existing is not None:
        return {"received": True, "duplicate": True}

    db.add(WebhookEvent(provider="monnify", event_id=event_id, event_type=event_type, payload_json=payload, signature_valid=True))
    await db.flush()

    et = event_type.upper()
    if et in {"SUCCESSFUL_TRANSACTION", "SUCCESSFUL_COLLECTION"}:
        # collection into reserved account
        product_ref = event_data.get("product", {}).get("reference") or event_data.get("accountReference")
        va_ref = str(product_ref or event_data.get("paymentReference") or "")
        sa = (await db.execute(select(SalaryAccount).where(SalaryAccount.provider_reference == va_ref))).scalar_one_or_none()
        if sa is not None:
            user = (await db.execute(select(User).where(User.id == sa.user_id))).scalar_one()
            # Payer = source account (the employer / simulator), not `customer` (our own user).
            sources = event_data.get("paymentSourceInformation") or []
            first_source = sources[0] if isinstance(sources, list) and sources else {}
            sender = (first_source.get("accountName") if isinstance(first_source, dict) else None) or "Employer Payroll"
            pay_ref = str(event_data.get("paymentReference") or event_data.get("transactionReference") or event_id)
            amount_paid = float(event_data.get("amountPaid") or event_data.get("settlementAmount") or 0)
            amount_minor = int(round(amount_paid * 100))
            currency = str(event_data.get("currency") or event_data.get("currencyCode") or user.default_currency)
            cycle_key = pay_cycle_key()
            if amount_minor > 0:
                await record_salary_pay_in(
                    db,
                    user=user,
                    amount_minor=amount_minor,
                    currency=currency,
                    provider_reference=pay_ref,
                    sender_name=str(sender),
                    trigger_type=SplitExecutionTrigger.AUTOMATIC,
                    pay_cycle_key=cycle_key,
                    payment_provider=provider,
                )
    elif "DISBURSEMENT" in et or "TRANSFER" in et:
        ref = str(event_data.get("reference") or event_data.get("transactionReference") or "")
        status_raw = str(event_data.get("status") or "").upper()
        if ref:
            if status_raw in {"SUCCESS", "SUCCESSFUL"}:
                await reconcile_transfer_event(db, transfer_reference=ref, new_status=TransactionStatus.SUCCESS)
            elif status_raw in {"FAILED"}:
                await reconcile_transfer_event(db, transfer_reference=ref, new_status=TransactionStatus.FAILED, failure_reason=event_data.get("errorMessage"))
            elif status_raw in {"REVERSED"}:
                await reconcile_transfer_event(db, transfer_reference=ref, new_status=TransactionStatus.REVERSED, failure_reason=event_data.get("errorMessage"))

    # mark processed
    evt = (await db.execute(select(WebhookEvent).where(WebhookEvent.provider=="monnify", WebhookEvent.event_id==event_id))).scalar_one()
    evt.processed_at = datetime.now(UTC)
    await db.commit()
    return {"received": True}


@router.post("/kyc/didit")
async def handle_didit_webhook(
    request: Request,
    x_signature: str = Header(default="", alias="X-Signature"),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Verify Didit KYC webhook signature and synchronize user verification status."""
    raw_body = await request.body()
    provider = DiditInternationalVerificationProvider()
    if not provider.verify_webhook_signature(raw_body, x_signature):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid Didit signature")

    payload = json.loads(raw_body.decode("utf-8"))
    session_id = str(payload.get("session_id") or "")
    event_id = f"{session_id}:{payload.get('status')}:{payload.get('timestamp', '')}"
    existing = (
        await db.execute(
            select(WebhookEvent).where(WebhookEvent.provider == "didit", WebhookEvent.event_id == event_id)
        )
    ).scalar_one_or_none()
    if existing is not None:
        return {"received": True, "duplicate": True}

    db.add(
        WebhookEvent(
            provider="didit",
            event_id=event_id,
            event_type=f"didit.{payload.get('status', 'update')}",
            payload_json=payload,
            signature_valid=True,
            processed_at=datetime.now(UTC),
        )
    )

    kyc = (
        await db.execute(select(KycVerification).where(KycVerification.provider_reference == session_id))
    ).scalar_one_or_none()
    if kyc is not None:
        user = (await db.execute(select(User).where(User.id == kyc.user_id))).scalar_one()
        new_status = _map_didit_status(str(payload.get("status", "In Review")))
        kyc.status = new_status
        kyc.liveness_status = new_status
        user.kyc_status = new_status
        if new_status == KycStatus.APPROVED:
            kyc.verified_at = datetime.now(UTC)
            await provision_salary_account_for_user(db, user=user)
        await dispatch_notification(
            db,
            user=user,
            event_type="kyc_status_update",
            title="Identity Verification Update",
            body=f"Your verification status is now: {new_status.value.replace('_', ' ').title()}.",
            dedup_key=f"didit:{kyc.id}:{new_status.value}",
            mandatory=True,
        )

    await db.commit()
    return {"received": True}
