"""Signed model / reference manifests (contracts: ModelManifestSchema).

Signing is HMAC-SHA256 over canonical JSON. NOTE: HMAC is a shared-secret
scheme suitable for server-to-server integrity; before public release the
release manifest should move to an asymmetric signature verified against a
public key embedded in the app (see model-registry README), with the HMAC
key held only server-side meanwhile. Never ship the signing key in a client.
"""

from __future__ import annotations

import hashlib
import hmac
import json
from datetime import UTC, datetime
from typing import Any

from app.domain.models import ModelVersion, ReferenceVersion
from app.services.r2 import model_bucket, model_chunk_key, presign_r2_url, r2_configured, setting


def canonical_json(obj: Any) -> str:
    """Deterministic JSON: sorted keys, compact separators, UTF-8 text."""

    def _default(value: Any) -> Any:
        if isinstance(value, datetime):
            return _iso(value)
        raise TypeError(f"Not JSON serializable: {type(value)!r}")

    return json.dumps(
        obj,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        default=_default,
    )


def _key_bytes(key: str | bytes) -> bytes:
    return key if isinstance(key, bytes) else str(key).encode("utf-8")


def sign_manifest(payload: dict[str, Any], key: str | bytes) -> str:
    """HMAC-SHA256 hex signature over the canonical JSON of ``payload``.

    Callers sign the payload WITHOUT its ``signature`` field.
    """
    return hmac.new(
        _key_bytes(key), canonical_json(payload).encode("utf-8"), hashlib.sha256
    ).hexdigest()


def verify_manifest_signature(
    payload: dict[str, Any], signature: str | None, key: str | bytes
) -> bool:
    if not signature:
        return False
    expected = sign_manifest(payload, key)
    return hmac.compare_digest(expected, str(signature).strip().lower())


def _signing_key(settings: Any) -> str | None:
    return setting(
        settings,
        "manifest_signing_key",
        "manifest_hmac_key",
        "signing_key",
        "model_manifest_signing_key",
    )


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:  # SQLite naive datetimes are stored UTC.
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _maybe_sign(payload: dict[str, Any], settings: Any) -> dict[str, Any]:
    """If no stored signature but a signing key is configured, sign the
    payload-without-signature at read time."""
    if payload.get("signature"):
        return payload
    key = _signing_key(settings)
    if key:
        unsigned = {k: v for k, v in payload.items() if k != "signature"}
        payload["signature"] = sign_manifest(unsigned, key)
    else:
        payload["signature"] = payload.get("signature") or ""
    return payload


def model_manifest_payload(
    row: ModelVersion, settings: Any = None
) -> dict[str, Any]:
    """Contract ModelManifest dict (camelCase).

    Chunk URLs: a stored URL is kept as-is; a missing/blank URL is filled
    with a short-lived R2 presigned URL when R2 is configured, using the
    chunk's stored ``key`` if present, else the canonical chunk key.
    """
    chunks: list[dict[str, Any]] = []
    for position, raw in enumerate(row.chunks or []):
        chunk = dict(raw) if isinstance(raw, dict) else {}
        index = int(chunk.get("index", position))
        url = chunk.get("url") or ""
        if not url and r2_configured(settings):
            key = chunk.get("key") or model_chunk_key(row.model_id, row.revision, index)
            url = presign_r2_url(settings, model_bucket(settings), key)
        chunks.append(
            {
                "index": index,
                "bytes": int(chunk.get("bytes", 0)),
                "sha256": chunk.get("sha256", ""),
                "url": url,
            }
        )
    chunks.sort(key=lambda chunk: chunk["index"])

    payload: dict[str, Any] = {
        "modelId": row.model_id,
        "revision": row.revision,
        "runtimeMinVersion": row.runtime_min_version,
        "downloadBytes": int(row.download_bytes),
        "sha256": row.sha256,
        "chunks": chunks,
        "licenseNotice": row.license_notice or "",
        "policyVersion": row.policy_version,
        "supportedFeatures": list(row.supported_features or []),
        "signedAt": _iso(row.signed_at) or _iso(row.created_at),
        "signature": row.signature or "",
        "revoked": bool(row.revoked),
    }
    return _maybe_sign(payload, settings)


def reference_manifest_payload(
    row: ReferenceVersion, settings: Any = None
) -> dict[str, Any]:
    """Reference pack manifest dict (camelCase); None fields omitted."""
    payload: dict[str, Any] = {
        "packId": row.pack_id,
        "version": row.version,
        "locale": row.locale,
        "language": row.locale,
        "manifest": row.manifest or {},
        "revoked": bool(row.revoked),
        "signature": row.signature or "",
    }
    if row.jurisdiction:
        payload["jurisdiction"] = row.jurisdiction
    if row.sha256:
        payload["sha256"] = row.sha256
    expires_at = _iso(row.expires_at)
    if expires_at:
        payload["expiresAt"] = expires_at
    return _maybe_sign(payload, settings)
