"""Async SQLAlchemy engine and session management (Neon/Supabase Postgres & SQLite test support)."""

from collections.abc import AsyncGenerator
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlsplit, urlunsplit

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.core.config import get_settings


class Base(DeclarativeBase):
    """Base ORM declarative model."""


def _normalize_database_url(database_url: str) -> str:
    """Normalize common Postgres URL forms to SQLAlchemy asyncpg URL.

    Neon URLs include `sslmode=require&channel_binding=require`. SQLAlchemy passes query
    params to asyncpg, which does not accept those names, so strip them and set SSL via
    connect args instead.
    """
    url = database_url.strip()
    if url.startswith("postgres://"):
        url = "postgresql+asyncpg://" + url[len("postgres://"):]
    elif url.startswith("postgresql://") and "+asyncpg" not in url:
        url = "postgresql+asyncpg://" + url[len("postgresql://"):]
    parts = urlsplit(url)
    if parts.scheme.startswith("postgresql"):
        query = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if k not in {"sslmode", "channel_binding"}]
        url = urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))
    return url


def _build_engine_kwargs(database_url: str) -> dict[str, Any]:
    """Configure asyncpg for Neon/Supabase poolers or safe defaults for SQLite."""
    kwargs: dict[str, Any] = {"pool_pre_ping": True}
    if database_url.startswith("postgresql+asyncpg://"):
        connect_args: dict[str, Any] = {}
        parsed = urlparse(database_url)
        host = (parsed.hostname or "").lower()
        # Supabase transaction pooler (port 6543) requires prepared statement cache disabled.
        if parsed.port == 6543 or "pooler.supabase.com" in host:
            connect_args["statement_cache_size"] = 0
        # Neon requires SSL; asyncpg accepts ssl='require'.
        if "neon.tech" in host or "sslmode=require" in database_url:
            connect_args["ssl"] = "require"
        if connect_args:
            kwargs["connect_args"] = connect_args
    return kwargs


_settings = get_settings()
_raw_db_url = _settings.database_url
_effective_db_url = (
    "sqlite+aiosqlite:///./paysplit_dev.db"
    if not _raw_db_url or _raw_db_url.startswith("UPDATE_ME")
    else _normalize_database_url(_raw_db_url)
)
engine = create_async_engine(_effective_db_url, **_build_engine_kwargs(_effective_db_url))
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """Yield an async database session per request."""
    async with AsyncSessionLocal() as session:
        yield session
