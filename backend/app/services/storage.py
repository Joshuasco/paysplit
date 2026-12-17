"""Object storage helper supporting Neon S3-compatible bucket storage and Supabase Storage."""

import asyncio
import base64
from dataclasses import dataclass
from datetime import UTC, datetime
import hashlib
import hmac
from urllib.parse import quote, urlparse

import httpx
import structlog

from app.core.config import get_settings
from app.db.supabase_client import get_supabase_client

logger = structlog.get_logger(__name__)


@dataclass(frozen=True)
class S3Config:
    """Validated S3-compatible object storage configuration (e.g., Neon Object Storage)."""

    endpoint_url: str
    access_key_id: str
    secret_access_key: str
    region: str
    bucket: str


def _is_configured(val: str | None) -> bool:
    return bool(val and not val.startswith("UPDATE_ME") and not val.startswith("CHANGE_ME"))


def get_s3_config() -> S3Config | None:
    """Return S3Config when Neon/AWS S3 credentials and endpoint are configured."""
    settings = get_settings()
    if (
        _is_configured(settings.aws_endpoint_url_s3)
        and _is_configured(settings.aws_access_key_id)
        and _is_configured(settings.aws_secret_access_key)
        and _is_configured(settings.s3_storage_bucket)
    ):
        return S3Config(
            endpoint_url=settings.aws_endpoint_url_s3.rstrip("/"),
            access_key_id=settings.aws_access_key_id.strip(),
            secret_access_key=settings.aws_secret_access_key.strip(),
            region=(settings.aws_region or "eu-central-1").strip(),
            bucket=settings.s3_storage_bucket.strip(),
        )
    return None


def _sigv4_sign_headers(
    *,
    method: str,
    url: str,
    region: str,
    access_key_id: str,
    secret_access_key: str,
    payload: bytes,
    content_type: str,
    now: datetime | None = None,
) -> dict[str, str]:
    """Build AWS Signature Version 4 headers for path-style S3 PUT requests."""
    dt = now or datetime.now(UTC)
    amz_date = dt.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = dt.strftime("%Y%m%d")

    parsed = urlparse(url)
    host = parsed.netloc
    canonical_uri = quote(parsed.path or "/", safe="/-_.~")
    payload_hash = hashlib.sha256(payload).hexdigest()

    canonical_headers = (
        f"content-type:{content_type}\n"
        f"host:{host}\n"
        f"x-amz-content-sha256:{payload_hash}\n"
        f"x-amz-date:{amz_date}\n"
    )
    signed_headers = "content-type;host;x-amz-content-sha256;x-amz-date"
    canonical_request = "\n".join(
        [method.upper(), canonical_uri, "", canonical_headers, signed_headers, payload_hash]
    )

    credential_scope = f"{date_stamp}/{region}/s3/aws4_request"
    string_to_sign = "\n".join(
        [
            "AWS4-HMAC-SHA256",
            amz_date,
            credential_scope,
            hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
        ]
    )

    def _sign(key: bytes, msg: str) -> bytes:
        return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()

    k_date = _sign(("AWS4" + secret_access_key).encode("utf-8"), date_stamp)
    k_region = _sign(k_date, region)
    k_service = _sign(k_region, "s3")
    k_signing = _sign(k_service, "aws4_request")
    signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

    authorization = (
        f"AWS4-HMAC-SHA256 Credential={access_key_id}/{credential_scope}, "
        f"SignedHeaders={signed_headers}, Signature={signature}"
    )
    return {
        "Content-Type": content_type,
        "x-amz-date": amz_date,
        "x-amz-content-sha256": payload_hash,
        "Authorization": authorization,
    }


async def _upload_via_s3(*, cfg: S3Config, object_path: str, data: bytes, content_type: str) -> str:
    clean_key = object_path.lstrip("/")
    try:
        import boto3  # type: ignore[import-untyped]

        def _put() -> None:
            client = boto3.client(
                "s3",
                aws_access_key_id=cfg.access_key_id,
                aws_secret_access_key=cfg.secret_access_key,
                region_name=cfg.region,
                endpoint_url=cfg.endpoint_url,
            )
            client.put_object(
                Bucket=cfg.bucket,
                Key=clean_key,
                Body=data,
                ContentType=content_type,
            )

        await asyncio.to_thread(_put)
        return f"s3://{cfg.bucket}/{clean_key}"
    except ImportError:
        url = f"{cfg.endpoint_url}/{cfg.bucket}/{clean_key}"
        headers = _sigv4_sign_headers(
            method="PUT",
            url=url,
            region=cfg.region,
            access_key_id=cfg.access_key_id,
            secret_access_key=cfg.secret_access_key,
            payload=data,
            content_type=content_type,
        )
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.put(url, content=data, headers=headers)
        if resp.is_success:
            return f"s3://{cfg.bucket}/{clean_key}"
        raise RuntimeError(f"S3 upload failed ({resp.status_code}): {resp.text[:200]}")


async def upload_bytes_to_storage(*, object_path: str, data: bytes, content_type: str) -> str:
    """Upload binary payload (KYC selfies, ID documents, receipts) to Neon S3 or Supabase Storage."""
    settings = get_settings()
    if settings.app_env == "test" or settings.storage_provider == "local":
        logger.info("storage_local_test_mode", object_path=object_path)
        return f"local://{object_path}"

    # 1. Neon S3-compatible bucket storage
    if settings.storage_provider in {"auto", "s3"}:
        s3_cfg = get_s3_config()
        if s3_cfg is not None:
            try:
                return await _upload_via_s3(cfg=s3_cfg, object_path=object_path, data=data, content_type=content_type)
            except Exception as exc:
                logger.warning("s3_storage_upload_failed", object_path=object_path, error=str(exc))
                if settings.storage_provider == "s3":
                    return f"local://{object_path}"

    # 2. Supabase Storage fallback if configured
    if settings.storage_provider in {"auto", "supabase"}:
        client = get_supabase_client()
        if client is not None:
            try:
                client.storage.from_(settings.supabase_storage_bucket).upload(
                    path=object_path,
                    file=data,
                    file_options={"content-type": content_type, "upsert": "true"},
                )
                return f"supabase://{settings.supabase_storage_bucket}/{object_path}"
            except Exception as exc:
                logger.warning("supabase_storage_upload_failed", object_path=object_path, error=str(exc))

    logger.info("storage_skipped_unconfigured", object_path=object_path)
    return f"local://{object_path}"


def decode_base64_image(raw_b64: str) -> bytes:
    """Decode raw or data-URI base64 image string into bytes."""
    payload = raw_b64.split(",", 1)[1] if "," in raw_b64 else raw_b64
    return base64.b64decode(payload, validate=True)
