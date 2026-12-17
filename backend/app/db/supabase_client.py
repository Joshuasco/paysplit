"""Supabase client factory for Storage and Supabase project integrations."""

from functools import lru_cache

from supabase import Client, create_client

from app.core.config import get_settings


@lru_cache
def get_supabase_client() -> Client | None:
    """Return a configured Supabase service-role client, or None if keys are placeholders."""
    settings = get_settings()
    if (
        not settings.supabase_url
        or settings.supabase_url.startswith("UPDATE_ME")
        or not settings.supabase_service_role_key
        or settings.supabase_service_role_key.startswith("UPDATE_ME")
    ):
        return None
    return create_client(settings.supabase_url, settings.supabase_service_role_key)
