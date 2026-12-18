"""PaySplit FastAPI application entrypoint."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
import sentry_sdk
import structlog
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.routes import (
    admin,
    admin_auth,
    auth,
    dashboard,
    destinations,
    kyc,
    splits,
    webhooks,
)
from app.core.config import get_settings
from app.core.logging import configure_logging
from app.core.rate_limit import limiter
from app.db.base import AsyncSessionLocal, get_db
from app.services.admin_bootstrap import ensure_bootstrap_admin
from app.services.scheduler import start_scheduler, stop_scheduler

settings = get_settings()
configure_logging(settings.log_level)

if settings.sentry_dsn:
    sentry_sdk.init(dsn=settings.sentry_dsn, environment=settings.app_env, traces_sample_rate=0.1)



@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Application startup/shutdown hooks."""
    if settings.app_env != "test":
        try:
            await ensure_bootstrap_admin(AsyncSessionLocal)
        except Exception as exc:  # never block startup on this; the admin can be created on the next start
            structlog.get_logger(__name__).error("bootstrap_admin_failed", error=type(exc).__name__)
        start_scheduler()
    try:
        yield
    finally:
        stop_scheduler()


app = FastAPI(
    title=settings.app_name,
    version="0.1.0",
    description="PaySplit backend API powered by FastAPI and Supabase PostgreSQL.",
    lifespan=lifespan,
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

for _router in (
    auth.router,
    admin_auth.router,
    kyc.router,
    webhooks.router,
    destinations.router,
    splits.router,
    dashboard.router,
    admin.router,
):
    app.include_router(_router, prefix=settings.api_v1_prefix)


@app.get("/health", tags=["system"])
async def health_check(db: AsyncSession = Depends(get_db)) -> dict:
    """Verify API and database connectivity and list unconfigured environment keys."""
    db_ok = False
    try:
        await db.execute(text("SELECT 1"))
        db_ok = True
    except Exception:
        db_ok = False

    return {
        "status": "ok" if db_ok else "degraded",
        "database": "connected" if db_ok else "unreachable",
        "environment": settings.app_env,
        "unconfigured_env_keys": settings.unconfigured_keys(),
    }
