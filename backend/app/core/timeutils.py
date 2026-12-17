"""Timezone-aware pay-cycle helpers (Scope §6: localization and timezone-aware scheduling)."""

from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from app.core.config import get_settings


def scheduler_zone() -> ZoneInfo:
    """Return the configured operating timezone (default Africa/Lagos)."""
    return ZoneInfo(get_settings().scheduler_timezone)


def pay_cycle_key(moment: datetime | None = None) -> str:
    """Monthly pay-cycle key (YYYY-MM) in the operating timezone, not UTC.

    A salary confirmed at 00:30 WAT on the 1st belongs to the new month even though it is still
    the previous month in UTC.
    """
    ts = moment or datetime.now(UTC)
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=UTC)
    return ts.astimezone(scheduler_zone()).strftime("%Y-%m")
