"""Payment provider factory based on runtime configuration."""

from app.core.config import get_settings
from app.integrations.base import PaymentProvider
from app.integrations.hepaid import HePaidPaymentProvider
from app.integrations.monnify import MonnifyPaymentProvider


def get_payment_provider() -> PaymentProvider:
    """Return configured payment provider adapter."""
    settings = get_settings()
    if settings.payment_provider == "monnify":
        return MonnifyPaymentProvider()
    return HePaidPaymentProvider()
