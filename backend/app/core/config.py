"""Application settings loaded from environment variables."""

from functools import lru_cache
from typing import Literal

from pydantic import Field, computed_field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Validated runtime configuration for PaySplit FastAPI backend."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Application
    app_name: str = "PaySplit API"
    app_env: Literal["development", "staging", "production", "test"] = "development"
    debug: bool = False
    api_v1_prefix: str = "/api/v1"
    frontend_url: str = "http://localhost:3000"
    cors_origins: str = "http://localhost:3000"

    # Security & JWT (strictly separate customer vs admin secrets)
    jwt_secret_key: str = Field(default="dev-only-change-before-deploy-paysplit-user-jwt-key-32bytes", min_length=32)
    jwt_access_token_expire_minutes: int = 15
    jwt_refresh_token_expire_days: int = 30
    admin_jwt_secret_key: str = Field(default="dev-only-change-before-deploy-paysplit-admin-jwt-key-32bytes", min_length=32)

    # First administrator, created once on server start if no admin with this email exists.
    # Set both in the environment (never in code). Leave empty to skip.
    bootstrap_admin_email: str = ""
    bootstrap_admin_password: str = Field(default="", repr=False)
    bootstrap_admin_first_name: str = "Super"
    bootstrap_admin_last_name: str = "Admin"

    # Database (Neon Postgres + Neon S3 Object Storage preferred; Supabase Storage optional)
    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""
    supabase_storage_bucket: str = "paysplit-kyc-receipts"
    storage_provider: Literal["auto", "s3", "supabase", "local"] = "auto"
    aws_access_key_id: str = ""
    aws_secret_access_key: str = ""
    aws_endpoint_url_s3: str = ""
    aws_region: str = "eu-central-1"
    s3_storage_bucket: str = "paysplit-kyc-receipts"
    # Use Neon async URL in env: postgresql+asyncpg://...neon.tech/neondb?sslmode=require
    database_url: str = "sqlite+aiosqlite:///./paysplit_dev.db"

    # Payment Gateway (Monnify primary; HePaid sandbox adapter retained for tests/legacy)
    payment_provider: Literal["monnify", "hepaid"] = "monnify"
    monnify_base_url: str = "https://sandbox.monnify.com"
    monnify_api_key: str = ""
    monnify_secret_key: str = ""
    monnify_contract_code: str = ""
    monnify_wallet_account_number: str = ""
    monnify_allow_unsigned_sandbox_webhook: bool = False
    # Monnify sandbox bank simulator used to pay test money into reserved accounts (FR-32).
    monnify_simulator_url: str = "https://websim.sdk.monnify.com/#/bankingapp"
    admin_payin_request_ttl_hours: int = 24

    # HePaid (legacy/sandbox fallback)
    hepaid_base_url: str = "https://hepaid-be-dev-14573850302.europe-west1.run.app/v1"
    hepaid_secret_key: str = ""
    hepaid_public_key: str = ""
    hepaid_webhook_secret: str = ""

    # Regional KYC Providers
    kyc_ng_provider: Literal["dojah", "smile_id", "prembly"] = "dojah"
    dojah_base_url: str = "https://sandbox.dojah.io"
    dojah_app_id: str = ""
    dojah_private_key: str = ""

    kyc_intl_provider: Literal["didit", "stripe_identity", "persona"] = "didit"
    didit_base_url: str = "https://verification.didit.me"
    didit_api_key: str = ""
    didit_webhook_secret: str = ""

    # Transactional Email (Resend primary; SMTP fallback retained)
    email_provider: Literal["resend", "smtp"] = "resend"
    resend_api_key: str = ""
    email_from: str = "noreply@paysplit.name.ng"
    email_from_name: str = "PaySplit"

    # SMTP (legacy/fallback)
    smtp_host: str = "smtp.zeptomail.com"
    smtp_port: int = 587
    smtp_use_tls: bool = True
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from_email: str = "noreply@paysplit.name.ng"
    smtp_from_name: str = "PaySplit"

    # Scheduling (Scope §6: timezone-aware pay cycles). Cycle keys and job times use this zone.
    scheduler_timezone: str = "Africa/Lagos"

    # Observability
    sentry_dsn: str = ""
    log_level: str = "INFO"

    @computed_field  # type: ignore[prop-decorator]
    @property
    def cors_origin_list(self) -> list[str]:
        """Parse comma-separated CORS origins.

        In development, `localhost` and `127.0.0.1` are the same machine but different browser
        origins; allow both spellings so opening the app either way does not block every API call.
        """
        origins = [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]
        if self.app_env == "development":
            for origin in list(origins):
                for a, b in (("//localhost", "//127.0.0.1"), ("//127.0.0.1", "//localhost")):
                    twin = origin.replace(a, b)
                    if twin != origin and twin not in origins:
                        origins.append(twin)
        return origins

    def unconfigured_keys(self) -> list[str]:
        """Return names of required keys still using placeholder values."""
        checks = {
            "DATABASE_URL": self.database_url,
            "DOJAH_APP_ID": self.dojah_app_id,
            "DOJAH_PRIVATE_KEY": self.dojah_private_key,
        }
        # Supabase is optional when using Neon for DB (needed only for Storage features).
        # SUPABASE_* intentionally not required for Neon DB mode.
        if self.payment_provider == "monnify":
            checks.update({
                "MONNIFY_API_KEY": self.monnify_api_key,
                "MONNIFY_SECRET_KEY": self.monnify_secret_key,
                "MONNIFY_CONTRACT_CODE": self.monnify_contract_code,
                "MONNIFY_WALLET_ACCOUNT_NUMBER": self.monnify_wallet_account_number,
            })
        else:
            checks.update({
                "HEPAID_SECRET_KEY": self.hepaid_secret_key,
                "HEPAID_WEBHOOK_SECRET": self.hepaid_webhook_secret,
            })
        if self.email_provider == "resend":
            checks["RESEND_API_KEY"] = self.resend_api_key
        else:
            checks["SMTP_PASSWORD"] = self.smtp_password

        if self.storage_provider in {"auto", "s3"}:
            has_supabase = (
                bool(self.supabase_url)
                and not self.supabase_url.startswith("UPDATE_ME")
                and bool(self.supabase_service_role_key)
                and not self.supabase_service_role_key.startswith("UPDATE_ME")
            )
            if self.storage_provider == "s3" or not has_supabase:
                checks.update({
                    "AWS_ENDPOINT_URL_S3": self.aws_endpoint_url_s3,
                    "AWS_ACCESS_KEY_ID": self.aws_access_key_id,
                    "AWS_SECRET_ACCESS_KEY": self.aws_secret_access_key,
                })
        return [
            key
            for key, value in checks.items()
            if not value or value.startswith("UPDATE_ME") or value.startswith("CHANGE_ME")
        ]


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
