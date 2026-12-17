"""Shared SlowAPI limiter and limits for authentication and sensitive endpoints (Scope §6).

Limits key on the client IP. In deployment, run uvicorn with `--proxy-headers` so the real client
IP (from X-Forwarded-For) is used rather than the load balancer's.
"""

from slowapi import Limiter
from slowapi.util import get_remote_address

limiter = Limiter(key_func=get_remote_address)

OTP_SEND = "5/minute;20/hour"  # endpoints that send an email/OTP
CREDENTIAL = "10/minute"  # password / OTP / token checks (brute-force protection)
TOKEN_REFRESH = "30/minute"
KYC_SUBMIT = "5/minute;30/hour"  # paid provider calls + PII
MONEY_ACTION = "5/minute"  # Run Now
ADMIN_MONEY_ACTION = "10/minute"  # admin salary pay-in
NAME_ENQUIRY = "20/minute"  # bank account lookup (enumeration protection)
