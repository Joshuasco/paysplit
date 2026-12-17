"""Transactional email service (Resend primary; SMTP fallback) (PRD FR-24)."""

from email.message import EmailMessage

import aiosmtplib
import httpx
import structlog

from app.core.config import get_settings

logger = structlog.get_logger(__name__)


async def _send_via_resend(*, to_email: str, subject: str, html_body: str, text_body: str) -> bool:
    settings = get_settings()
    if not settings.resend_api_key or settings.resend_api_key.startswith("UPDATE_ME"):
        logger.info("email_skipped_non_live", provider="resend", to_email=to_email, subject=subject)
        return False
    payload = {
        "from": f"{settings.email_from_name} <{settings.email_from}>",
        "to": [to_email],
        "subject": subject,
        "html": html_body,
        "text": text_body,
    }
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                "https://api.resend.com/emails",
                headers={"Authorization": f"Bearer {settings.resend_api_key}", "Content-Type": "application/json"},
                json=payload,
            )
        if resp.is_success:
            logger.info("email_sent", provider="resend", to_email=to_email, subject=subject)
            return True
        logger.warning("email_send_failed", provider="resend", to_email=to_email, subject=subject, status=resp.status_code, body=resp.text[:300])
        return False
    except Exception as exc:
        logger.warning("email_send_failed", provider="resend", to_email=to_email, subject=subject, error=str(exc))
        return False


async def _send_via_smtp(*, to_email: str, subject: str, html_body: str, text_body: str) -> bool:
    settings = get_settings()
    if not settings.smtp_password or settings.smtp_password.startswith("UPDATE_ME"):
        logger.info("email_skipped_non_live", provider="smtp", to_email=to_email, subject=subject)
        return False
    msg = EmailMessage()
    msg["From"] = f"{settings.smtp_from_name} <{settings.smtp_from_email}>"
    msg["To"] = to_email
    msg["Subject"] = subject
    msg.set_content(text_body)
    msg.add_alternative(html_body, subtype="html")
    try:
        use_ssl = settings.smtp_port == 465
        await aiosmtplib.send(
            msg,
            hostname=settings.smtp_host,
            port=settings.smtp_port,
            username=settings.smtp_username,
            password=settings.smtp_password,
            use_tls=use_ssl,
            start_tls=(settings.smtp_use_tls and not use_ssl),
            timeout=15.0,
        )
        logger.info("email_sent", provider="smtp", to_email=to_email, subject=subject)
        return True
    except Exception as exc:
        logger.warning("email_send_failed", provider="smtp", to_email=to_email, subject=subject, error=str(exc))
        return False


async def send_email(*, to_email: str, subject: str, html_body: str, text_body: str) -> bool:
    """Send a transactional email via configured provider; returns False cleanly on test/unconfigured env."""
    settings = get_settings()
    if settings.app_env == "test":
        logger.info("email_skipped_non_live", provider=settings.email_provider, to_email=to_email, subject=subject)
        return False
    if settings.email_provider == "resend":
        return await _send_via_resend(to_email=to_email, subject=subject, html_body=html_body, text_body=text_body)
    return await _send_via_smtp(to_email=to_email, subject=subject, html_body=html_body, text_body=text_body)


async def send_otp_email(*, to_email: str, first_name: str, code: str, purpose: str) -> bool:
    """Send 6-digit verification/login/reset OTP email."""
    title = {
        "email_verify": "Verify your PaySplit email",
        "otp_login": "Your PaySplit sign-in code",
        "password_reset": "Reset your PaySplit password",
    }.get(purpose, "Your PaySplit verification code")
    text = f"Hi {first_name},\n\nYour PaySplit verification code is: {code}\nIt expires in 10 minutes.\n"
    html = (
        f"<p>Hi {first_name},</p>"
        f"<p>Your PaySplit verification code is:</p>"
        f"<h2 style='letter-spacing:6px;color:#33A7F5;'>{code}</h2>"
        f"<p>This code expires in 10 minutes.</p>"
    )
    return await send_email(to_email=to_email, subject=title, html_body=html, text_body=text)
