"""Signed model / reference manifests (contracts: ModelManifestSchema).

Model manifests are signed with Ed25519 over the exact canonical JSON the
native verifier expects (``canonicalizeManifestForSigning`` in
apps/mobile/modules/model-download/src/manifest.ts), so the freshly
presigned chunk URLs are covered by the signature. When
``MODEL_MANIFEST_SIGNING_PRIVATE_KEY`` is not configured, the legacy
HMAC-SHA256 path is preserved (reference manifests and local tests).
Never ship the signing key in a client.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
from datetime import UTC, datetime
from typing import Any

from app.domain.models import ModelVersion, ReferenceVersion
from app.services.r2 import model_bucket, model_chunk_key, presign_r2_url, r2_configured, setting

#: Six hours is comfortably enough to finish a ~4.7 GB chunked download.
MODEL_CHUNK_URL_TTL_SECONDS = 6 * 3600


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


def _decode_b64(value: str) -> bytes:
    raw = "".join(str(value).split())
    raw = raw.replace("-", "+").replace("_", "/")
    raw += "=" * (-len(raw) % 4)
    return base64.b64decode(raw, validate=True)


def canonical_model_manifest_json(payload: dict[str, Any]) -> str:
    """Exact bytes the release Ed25519 key signs.

    Mirrors ``canonicalizeManifestForSigning`` in the mobile manifest module:
    drop ``signature``, lowercase ``sha256`` and every chunk ``sha256``, sort
    chunks by integer ``index``, sort ``supportedFeatures`` lexicographically,
    then recursively sorted object keys with compact separators and UTF-8.
    """
    normalized: dict[str, Any] = {
        key: value for key, value in payload.items() if key != "signature"
    }
    sha = normalized.get("sha256")
    if isinstance(sha, str):
        normalized["sha256"] = sha.lower()

    raw_chunks = normalized.get("chunks")
    if isinstance(raw_chunks, list):
        chunks: list[Any] = []
        for raw in raw_chunks:
            if isinstance(raw, dict):
                chunk = dict(raw)
                chunk_sha = chunk.get("sha256")
                if isinstance(chunk_sha, str):
                    chunk["sha256"] = chunk_sha.lower()
                chunks.append(chunk)
            else:
                chunks.append(raw)
        chunks.sort(
            key=lambda item: int(item.get("index", 0))
            if isinstance(item, dict)
            else 0
        )
        normalized["chunks"] = chunks

    features = normalized.get("supportedFeatures")
    if isinstance(features, list):
        normalized["supportedFeatures"] = sorted(features)

    return canonical_json(normalized)


def sign_manifest_ed25519(payload: dict[str, Any], private_key_b64: str) -> str:
    """Base64 Ed25519 signature (64 bytes) over the canonical manifest JSON."""
    from cryptography.hazmat.primitives.asymmetric.ed25519 import (
        Ed25519PrivateKey,
    )

    private_key = Ed25519PrivateKey.from_private_bytes(_decode_b64(private_key_b64))
    signature = private_key.sign(canonical_model_manifest_json(payload).encode("utf-8"))
    return base64.b64encode(signature).decode("ascii")


def verify_manifest_ed25519(
    payload: dict[str, Any], signature: str | None, public_key_b64: str
) -> bool:
    """Verify a base64 Ed25519 manifest signature against a raw public key."""
    if not signature:
        return False
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

    try:
        raw_signature = _decode_b64(signature)
        if len(raw_signature) != 64:
            return False
        public_key = Ed25519PublicKey.from_public_bytes(_decode_b64(public_key_b64))
        public_key.verify(
            raw_signature,
            canonical_model_manifest_json(payload).encode("utf-8"),
        )
        return True
    except (InvalidSignature, ValueError, TypeError):
        return False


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


def _ed25519_signing_key(settings: Any) -> str | None:
    return setting(
        settings,
        "model_manifest_signing_private_key",
        "manifest_signing_private_key",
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
            url = presign_r2_url(
                settings,
                model_bucket(settings),
                key,
                expires_seconds=MODEL_CHUNK_URL_TTL_SECONDS,
            )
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
    private_key = _ed25519_signing_key(settings)
    if private_key:
        # Sign the final payload as served, including the freshly presigned
        # R2 chunk URLs. Ed25519 is deterministic, so re-signing the same
        # payload yields the same signature.
        payload["signature"] = sign_manifest_ed25519(payload, private_key)
        return payload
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
