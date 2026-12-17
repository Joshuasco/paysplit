"""Smoke test for FastAPI health endpoint."""

from collections.abc import AsyncIterator

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.db.base import get_db
from app.main import app


@pytest.mark.asyncio
async def test_health_endpoint(tmp_path) -> None:
    """Verify `/health` returns 200 and reports database and config status against test DB."""
    db_file = tmp_path / "health_test.db"
    engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}", echo=False)
    session_factory = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

    async def _override_get_db() -> AsyncIterator[AsyncSession]:
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            resp = await client.get("/health")
        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "ok"
        assert data["database"] == "connected"
        assert isinstance(data["unconfigured_env_keys"], list)
    finally:
        app.dependency_overrides.clear()
        await engine.dispose()
