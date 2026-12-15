"""Cloudflare R2 presigned URLs (AWS SigV4 query signing, stdlib only).

Model bucket and private health storage are separate buckets (PRD 6).
Object keys are opaque: no PHI, names, titles, or user identifiers.
URLs are short-lived and authorized per request; audit at the call site.
"""

from __future__ import annotations

import hashlib
import hmac
import re
import uuid
from datetime import UTC, datetime
from typing import Any
from urllib.parse import quote

from app.errors import ApiError

_MODEL_ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]*$")
_REVISION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")


def setting(settings: Any, *names: str) -> Any | None:
    """Read the first present attribute/key among ``names`` from Settings
    (or a plain dict), tolerating naming differences across workers."""
    if settings is None:
        return None
    for name in names:
        value = settings.get(name) if isinstance(settings, dict) else getattr(settings, name, None)
        if value:
            return value
    return None


def _credentials(settings: Any) -> tuple[str | None, str | None, str | None]:
    account_id = setting(
        settings, "r2_account_id", "cloudflare_account_id", "r2_account"
    )
    access_key = setting(settings, "r2_access_key_id", "r2_access_key")
    secret_key = setting(settings, "r2_secret_access_key", "r2_secret_key")
    return account_id, access_key, secret_key


def r2_configured(settings: Any) -> bool:
    return all(_credentials(settings))


def model_bucket(settings: Any) -> str:
    return (
        setting(
            settings,
            "r2_bucket_models",  # app.config.Settings field name
            "r2_model_bucket",
            "r2_models_bucket",
            "r2_bucket",
            "model_bucket",
        )
        or "medora-models"
    )


def document_bucket(settings: Any) -> str:
    return (
        setting(
            settings,
            "r2_bucket_documents",  # app.config.Settings field name
            "r2_document_bucket",
            "r2_documents_bucket",
            "r2_health_bucket",
            "r2_private_bucket",
            "document_bucket",
        )
        or "medora-documents-private"
    )


def _sign(key: bytes, message: str) -> bytes:
    return hmac.new(key, message.encode("utf-8"), hashlib.sha256).digest()


def presign_r2_url(
    settings: Any,
    bucket: str,
    key: str,
    expires_seconds: int = 900,
    method: str = "GET",
) -> str:
    """SigV4 query-presigned URL for
    ``https://{account}.r2.cloudflarestorage.com/{bucket}/{key}``."""
    account_id, access_key, secret_key = _credentials(settings)
    if not (account_id and access_key and secret_key):
        raise ApiError(
            503, "r2_not_configured", "Object storage is not configured."
        )
    if not bucket or not key or key.startswith("/"):
        raise ApiError(422, "invalid_storage_key", "Invalid bucket or object key.")
    expires_seconds = max(1, min(int(expires_seconds), 7 * 24 * 3600))
    method = method.upper()

    host = f"{account_id}.r2.cloudflarestorage.com"
    region = "auto"
    service = "s3"
    now = datetime.now(UTC)
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = now.strftime("%Y%m%d")
    credential_scope = f"{date_stamp}/{region}/{service}/aws4_request"

    canonical_uri = "/" + quote(bucket, safe="") + "/" + quote(key, safe="/-_.~")
    query_params = {
        "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
        "X-Amz-Credential": f"{access_key}/{credential_scope}",
        "X-Amz-Date": amz_date,
        "X-Amz-Expires": str(expires_seconds),
        "X-Amz-SignedHeaders": "host",
    }
    canonical_query = "&".join(
        f"{quote(name, safe='-_.~')}={quote(value, safe='-_.~')}"
        for name, value in sorted(query_params.items())
    )
    canonical_request = "\n".join(
        [
            method,
            canonical_uri,
            canonical_query,
            f"host:{host}",
            "",
            "host",
            "UNSIGNED-PAYLOAD",
        ]
    )
    string_to_sign = "\n".join(
        [
            "AWS4-HMAC-SHA256",
            amz_date,
            credential_scope,
            hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
        ]
    )
    k_date = _sign(f"AWS4{secret_key}".encode(), date_stamp)
    k_region = _sign(k_date, region)
    k_service = _sign(k_region, service)
    k_signing = _sign(k_service, "aws4_request")
    signature = hmac.new(
        k_signing, string_to_sign.encode("utf-8"), hashlib.sha256
    ).hexdigest()

    return (
        f"https://{host}{canonical_uri}?{canonical_query}"
        f"&X-Amz-Signature={signature}"
    )


def model_chunk_key(model_id: str, revision: str, index: int) -> str:
    """``models/{model_id}/{revision}/chunk-{index:04d}`` with strict
    validation so no path traversal or PHI-ish free text reaches a key."""
    if not _MODEL_ID_RE.match(model_id or "") or ".." in model_id:
        raise ValueError(f"Invalid model_id: {model_id!r}")
    if not _REVISION_RE.match(revision or "") or ".." in revision:
        raise ValueError(f"Invalid revision: {revision!r}")
    if not isinstance(index, int) or isinstance(index, bool) or index < 0:
        raise ValueError(f"Invalid chunk index: {index!r}")
    return f"models/{model_id}/{revision}/chunk-{index:04d}"


def document_key(owner_id: str, document_id: str) -> str:
    """Opaque document object key. The document UUID is the only identifier;
    the owner id is deliberately NOT embedded in the key."""
    del owner_id  # intentionally unused: keys must not carry user identifiers
    try:
        parsed = uuid.UUID(str(document_id))
    except (ValueError, AttributeError, TypeError) as exc:
        raise ValueError(f"Invalid document_id: {document_id!r}") from exc
    return f"documents/{parsed}"
