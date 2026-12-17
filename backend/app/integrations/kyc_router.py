"""Regional KYC router selecting Nigeria (Dojah) or International (Didit) provider."""

from app.core.enums import KycRegion
from app.integrations.base import VerificationProvider
from app.integrations.kyc_didit import DiditInternationalVerificationProvider
from app.integrations.kyc_dojah import DojahNigeriaVerificationProvider


def resolve_region_for_country(country: str | None) -> KycRegion:
    """Map country name or ISO code to PaySplit verification region."""
    if country and country.strip().lower() in {"nigeria", "ng", "nga"}:
        return KycRegion.NIGERIA
    return KycRegion.INTERNATIONAL


def get_verification_provider(region: KycRegion) -> VerificationProvider:
    """Return the configured VerificationProvider adapter for the given region."""
    if region == KycRegion.NIGERIA:
        return DojahNigeriaVerificationProvider()
    return DiditInternationalVerificationProvider()
