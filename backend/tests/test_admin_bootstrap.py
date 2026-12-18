"""The env-configured first admin is created once and never overwritten."""

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.core.security import verify_password
from app.db.base import Base
from app.db.models import AdminUser
from app.services.admin_bootstrap import ensure_bootstrap_admin


@pytest.mark.asyncio
async def test_bootstrap_admin_created_once_and_not_overwritten(monkeypatch):
    settings = get_settings()
    engine = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)

    # Not configured: nothing happens.
    monkeypatch.setattr(settings, "bootstrap_admin_email", "")
    monkeypatch.setattr(settings, "bootstrap_admin_password", "")
    assert await ensure_bootstrap_admin(factory) is False

    monkeypatch.setattr(settings, "bootstrap_admin_email", "First.Admin@Example.com")
    monkeypatch.setattr(settings, "bootstrap_admin_password", "first-pass-123")
    assert await ensure_bootstrap_admin(factory) is True
    assert await ensure_bootstrap_admin(factory) is False  # second start: already there

    # A later env change must not reset a password the admin may have changed.
    monkeypatch.setattr(settings, "bootstrap_admin_password", "different-pass-456")
    assert await ensure_bootstrap_admin(factory) is False

    async with factory() as s:
        assert (await s.execute(select(func.count()).select_from(AdminUser))).scalar_one() == 1
        admin = (await s.execute(select(AdminUser))).scalar_one()
        assert admin.email == "first.admin@example.com"
        assert admin.is_active and admin.password_hash != "first-pass-123"
        assert verify_password("first-pass-123", admin.password_hash)
    await engine.dispose()
