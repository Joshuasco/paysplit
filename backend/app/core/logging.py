"""Structured logging configuration with automatic PII and secret redaction."""

import logging
from typing import Any

import structlog

SENSITIVE_KEYS = frozenset(
    {
        "password",
        "current_password",
        "new_password",
        "token",
        "access_token",
        "refresh_token",
        "secret",
        "api_key",
        "private_key",
        "authorization",
        "bvn",
        "nin",
        "id_number",
        "account_number",
        "otp",
        "code",
        "smtp_password",
        "hepaid_secret_key",
        "hepaid_webhook_secret",
    }
)


def _redact_mapping(data: Any) -> Any:
    """Recursively mask sensitive fields in structured log payloads."""
    if isinstance(data, dict):
        return {
            key: ("[REDACTED]" if key.lower() in SENSITIVE_KEYS else _redact_mapping(val))
            for key, val in data.items()
        }
    if isinstance(data, list):
        return [_redact_mapping(item) for item in data]
    return data


def _pii_scrubber(_logger: Any, _method_name: str, event_dict: dict[str, Any]) -> dict[str, Any]:
    """Structlog processor ensuring secrets and raw PII never enter logs."""
    return _redact_mapping(event_dict)


def configure_logging(log_level: str = "INFO") -> None:
    """Configure structlog JSON output and standard library logging."""
    level = getattr(logging, log_level.upper(), logging.INFO)
    logging.basicConfig(level=level, format="%(message)s")

    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            structlog.processors.add_log_level,
            structlog.processors.TimeStamper(fmt="iso", utc=True),
            _pii_scrubber,
            structlog.processors.JSONRenderer(),
        ],
        wrapper_class=structlog.make_filtering_bound_logger(level),
        cache_logger_on_first_use=True,
    )
