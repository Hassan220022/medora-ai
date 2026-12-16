#!/usr/bin/env python3
"""Publish a .litertlm model: Hugging Face -> Cloudflare R2 -> Neon.

Streams the source file in memory-bounded chunks (default 200 MiB, inside the
128-256 MiB PRD band), uploads each chunk directly to Cloudflare R2 with AWS
SigV4 (stdlib only, no boto3), signs the model manifest with Ed25519 using
MODEL_MANIFEST_SIGNING_PRIVATE_KEY, uploads the manifest, and upserts the
active ModelVersion row into Neon Postgres.

Resume: before uploading chunk i the script HEADs the object on R2; a chunk
with the exact expected Content-Length (and matching x-amz-meta-sha256 when
present) is skipped.

Run with Infisical:
  infisical run --env=prod -- apps/api/.venv/bin/python \
      model-registry/scripts/publish-medgemma-r2.py

Canonical manifest JSON and Ed25519 signing below MUST stay byte-for-byte
identical to apps/api/app/services/manifest.py and to
apps/mobile/modules/model-download/src/manifest.ts
(canonicalizeManifestForSigning).
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import math
import os
import re
import sys
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Iterator, NoReturn
from urllib.parse import quote

import httpx

DEFAULT_SOURCE_URL = (
    "https://huggingface.co/litert-community/"
    "medgemma-2-e4b-it-litert-lm/resolve/main/medgemma-2-e4b-it.litertlm"
)
DEFAULT_MODEL_ID = "medgemma-2-e4b-it"
DEFAULT_REVISION = "2026-12-16-litertlm"
DEFAULT_CHUNK_BYTES = 200 * 1024 * 1024  # 200 MiB (PRD band: 128-256 MiB)
MIN_CHUNK_BYTES = 128 * 1024 * 1024
MAX_CHUNK_BYTES = 256 * 1024 * 1024
DEFAULT_RUNTIME_MIN_VERSION = "0.20.1"
DEFAULT_POLICY_VERSION = "1"
DEFAULT_SUPPORTED_FEATURES = "text,vision,audio,tool_calling"
ALLOWED_FEATURES = {"text", "vision", "audio", "tool_calling"}
DEFAULT_LICENSE_NOTICE = (
    "MedGemma 2 E4B is subject to the Health AI Developer Foundations (HAI-DEF) "
    "terms and prohibited use policy. Review and accept the license before "
    "downloading or using this model."
)

MODEL_ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
REVISION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
HEX64_RE = re.compile(r"^[0-9a-f]{64}$")

R2_REGION = "auto"
R2_SERVICE = "s3"


# --------------------------------------------------------------------------- #
# Logging / formatting helpers
# --------------------------------------------------------------------------- #
def log(message: str) -> None:
    print(message, flush=True)


def fail(message: str) -> NoReturn:
    raise SystemExit(f"error: {message}")


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def fmt_bytes(value: int) -> str:
    if value >= 1024**3:
        return f"{value / (1024**3):.2f} GiB"
    if value >= 1024**2:
        return f"{value / (1024**2):.1f} MiB"
    if value >= 1024:
        return f"{value / 1024:.1f} KiB"
    return f"{value} B"


# --------------------------------------------------------------------------- #
# Canonical manifest + Ed25519 (mirror apps/api/app/services/manifest.py)
# --------------------------------------------------------------------------- #
def _decode_b64(value: str) -> bytes:
    raw = "".join(str(value).split())
    raw = raw.replace("-", "+").replace("_", "/")
    raw += "=" * (-len(raw) % 4)
    return base64.b64decode(raw, validate=True)


def canonical_model_manifest_json(payload: dict[str, Any]) -> str:
    """Exact bytes the release Ed25519 key signs."""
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

    return json.dumps(
        normalized,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    )


def sign_manifest_ed25519(payload: dict[str, Any], private_key_b64: str) -> str:
    from cryptography.hazmat.primitives.asymmetric.ed25519 import (
        Ed25519PrivateKey,
    )

    private_key = Ed25519PrivateKey.from_private_bytes(
        _decode_b64(private_key_b64)
    )
    signature = private_key.sign(
        canonical_model_manifest_json(payload).encode("utf-8")
    )
    return base64.b64encode(signature).decode("ascii")


def verify_manifest_ed25519(
    payload: dict[str, Any], signature: str, public_key_b64: str
) -> bool:
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives.asymmetric.ed25519 import (
        Ed25519PublicKey,
    )

    try:
        raw_signature = _decode_b64(signature)
        if len(raw_signature) != 64:
            return False
        public_key = Ed25519PublicKey.from_public_bytes(
            _decode_b64(public_key_b64)
        )
        public_key.verify(
            raw_signature,
            canonical_model_manifest_json(payload).encode("utf-8"),
        )
        return True
    except (InvalidSignature, ValueError, TypeError):
        return False


def public_key_from_private(private_key_b64: str) -> str:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import (
        Ed25519PrivateKey,
    )

    private_key = Ed25519PrivateKey.from_private_bytes(
        _decode_b64(private_key_b64)
    )
    public_raw = private_key.public_key().public_bytes(
        serialization.Encoding.Raw, serialization.PublicFormat.Raw
    )
    return base64.b64encode(public_raw).decode("ascii")


# --------------------------------------------------------------------------- #
# R2 SigV4 (headers, stdlib only)
# --------------------------------------------------------------------------- #
class R2Config:
    def __init__(
        self,
        account_id: str,
        access_key_id: str,
        secret_access_key: str,
        bucket: str,
        public_base_url: str,
    ) -> None:
        self.account_id = account_id
        self.access_key_id = access_key_id
        self.secret_access_key = secret_access_key
        self.bucket = bucket
        self.host = f"{account_id}.r2.cloudflarestorage.com"
        self.public_base_url = public_base_url

    def default_public_base(self) -> str:
        if self.public_base_url:
            return self.public_base_url
        return f"https://{self.host}/{self.bucket}"


def load_r2_config() -> R2Config:
    account_id = os.environ.get("R2_ACCOUNT_ID", "").strip()
    access_key_id = os.environ.get("R2_ACCESS_KEY_ID", "").strip()
    secret_access_key = os.environ.get("R2_SECRET_ACCESS_KEY", "").strip()
    bucket = (
        os.environ.get("R2_BUCKET", "").strip()
        or os.environ.get("R2_BUCKET_MODELS", "").strip()
        or "medora-models"
    )
    public_base_url = os.environ.get("MODEL_DOWNLOAD_BASE_URL", "").strip().rstrip("/")
    missing = [
        name
        for name, value in (
            ("R2_ACCOUNT_ID", account_id),
            ("R2_ACCESS_KEY_ID", access_key_id),
            ("R2_SECRET_ACCESS_KEY", secret_access_key),
        )
        if not value
    ]
    if missing:
        fail("missing required R2 environment variables: " + ", ".join(missing))
    return R2Config(
        account_id, access_key_id, secret_access_key, bucket, public_base_url
    )


def _hmac_sha256(key: bytes, message: str) -> bytes:
    return hmac.new(key, message.encode("utf-8"), hashlib.sha256).digest()


def _signed_r2_request(
    cfg: R2Config,
    method: str,
    key: str,
    payload_sha256: str,
    extra_headers: dict[str, str] | None = None,
) -> tuple[str, dict[str, str]]:
    now = datetime.now(UTC)
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = now.strftime("%Y%m%d")
    scope = f"{date_stamp}/{R2_REGION}/{R2_SERVICE}/aws4_request"

    canonical_uri = "/" + quote(cfg.bucket, safe="") + "/" + quote(key, safe="/-_.~")
    headers: dict[str, str] = {
        "host": cfg.host,
        "x-amz-content-sha256": payload_sha256,
        "x-amz-date": amz_date,
    }
    for name, value in (extra_headers or {}).items():
        headers[name.lower()] = " ".join(str(value).split())

    sorted_names = sorted(headers)
    signed_headers = ";".join(sorted_names)
    canonical_headers = "".join(f"{name}:{headers[name]}\n" for name in sorted_names)
    canonical_request = "\n".join(
        [
            method.upper(),
            canonical_uri,
            "",
            canonical_headers,
            signed_headers,
            payload_sha256,
        ]
    )
    string_to_sign = "\n".join(
        [
            "AWS4-HMAC-SHA256",
            amz_date,
            scope,
            sha256_hex(canonical_request.encode("utf-8")),
        ]
    )
    k_date = _hmac_sha256(f"AWS4{cfg.secret_access_key}".encode(), date_stamp)
    k_region = _hmac_sha256(k_date, R2_REGION)
    k_service = _hmac_sha256(k_region, R2_SERVICE)
    k_signing = _hmac_sha256(k_service, "aws4_request")
    signature = hmac.new(
        k_signing, string_to_sign.encode("utf-8"), hashlib.sha256
    ).hexdigest()

    authorization = (
        f"AWS4-HMAC-SHA256 Credential={cfg.access_key_id}/{scope}, "
        f"SignedHeaders={signed_headers}, Signature={signature}"
    )
    request_headers = {
        name: value for name, value in headers.items() if name != "host"
    }
    request_headers["Authorization"] = authorization
    url = f"https://{cfg.host}{canonical_uri}"
    return url, request_headers


def r2_call(
    client: httpx.Client,
    cfg: R2Config,
    method: str,
    key: str,
    *,
    body: bytes = b"",
    extra_headers: dict[str, str] | None = None,
    attempts: int = 3,
) -> httpx.Response:
    """Signed R2 request with retries on network errors, 429 and 5xx.

    Returns the first non-transient response (including 404 for HEAD).
    """
    payload_sha = sha256_hex(body)
    last_error = ""
    for attempt in range(1, attempts + 1):
        url, headers = _signed_r2_request(
            cfg, method, key, payload_sha, extra_headers
        )
        try:
            response = client.request(
                method,
                url,
                headers=headers,
                content=body if body else None,
            )
        except httpx.HTTPError as exc:
            last_error = f"{method} {key}: {type(exc).__name__}: {exc}"
        else:
            if response.status_code < 500 and response.status_code != 429:
                return response
            last_error = f"{method} {key}: HTTP {response.status_code}"
        if attempt < attempts:
            time.sleep(0.75 * (2 ** (attempt - 1)))
    raise RuntimeError(f"R2 request failed after {attempts} attempts: {last_error}")


def r2_put(
    client: httpx.Client,
    cfg: R2Config,
    key: str,
    body: bytes,
    content_type: str,
    metadata_sha256: str | None = None,
) -> None:
    headers = {"content-type": content_type}
    if metadata_sha256:
        headers["x-amz-meta-sha256"] = metadata_sha256
    response = r2_call(
        client, cfg, "PUT", key, body=body, extra_headers=headers
    )
    if response.status_code not in (200, 201):
        snippet = response.text[:200].replace("\n", " ")
        raise RuntimeError(
            f"R2 PUT {key} failed: HTTP {response.status_code} {snippet}"
        )


# --------------------------------------------------------------------------- #
# Hugging Face token + source probing
# --------------------------------------------------------------------------- #
def load_hf_token(token_file: str | None) -> str | None:
    if token_file:
        try:
            return Path(token_file).expanduser().read_text(encoding="utf-8").strip()
        except OSError as exc:
            fail(f"cannot read --hf-token-file: {exc.strerror}")
    token = os.environ.get("HF_TOKEN", "").strip()
    return token or None


def hf_headers(token: str | None) -> dict[str, str]:
    headers = {"User-Agent": "medora-model-publisher/1.0"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def derive_revision_from_headers(headers: Any) -> str | None:
    candidates = (
        headers.get("x-repo-commit"),
        headers.get("x-commit-hash"),
        headers.get("x-linked-etag"),
        headers.get("etag"),
    )
    for value in candidates:
        if not value:
            continue
        cleaned = str(value).strip()
        if cleaned.startswith("W/"):
            cleaned = cleaned[2:].strip()
        cleaned = cleaned.strip('"').strip()
        if (
            cleaned
            and REVISION_RE.match(cleaned)
            and ".." not in cleaned
            and not cleaned.lower().startswith("placeholder")
        ):
            return cleaned
    return None


class SourceProbe:
    def __init__(
        self,
        total_bytes: int | None,
        revision_hint: str | None,
    ) -> None:
        self.total_bytes = total_bytes
        self.revision_hint = revision_hint


def probe_remote_source(
    client: httpx.Client, source_url: str, token: str | None
) -> SourceProbe:
    """Best-effort HEAD probe for size + revision hint (never fatal)."""
    headers = hf_headers(token)
    total: int | None = None
    revision_hint: str | None = None
    try:
        first = client.head(source_url, headers=headers, follow_redirects=False)
        revision_hint = derive_revision_from_headers(first.headers)
        linked_size = first.headers.get("x-linked-size")
        if linked_size and linked_size.isdigit():
            total = int(linked_size)
        location = first.headers.get("location")
        if first.status_code in (301, 302, 303, 307, 308) and location:
            final = client.head(location, follow_redirects=True)
            if final.status_code == 200:
                if revision_hint is None:
                    revision_hint = derive_revision_from_headers(final.headers)
                if total is None:
                    cl = final.headers.get("content-length")
                    if cl and cl.isdigit():
                        total = int(cl)
        elif first.status_code == 200 and total is None:
            cl = first.headers.get("content-length")
            if cl and cl.isdigit():
                total = int(cl)
    except httpx.HTTPError:
        return SourceProbe(None, None)
    return SourceProbe(total, revision_hint)


# --------------------------------------------------------------------------- #
# Streaming chunk reader
# --------------------------------------------------------------------------- #
def iter_buffer(parts: Iterator[bytes], chunk_bytes: int) -> Iterator[bytes]:
    buffer = bytearray()
    for part in parts:
        if not part:
            continue
        buffer.extend(part)
        while len(buffer) >= chunk_bytes:
            yield bytes(buffer[:chunk_bytes])
            del buffer[:chunk_bytes]
    if buffer:
        yield bytes(buffer)


def iter_remote_chunks(
    client: httpx.Client,
    source_url: str,
    token: str | None,
    chunk_bytes: int,
    expected_total: int | None,
) -> Iterator[bytes]:
    headers = hf_headers(token)
    with client.stream("GET", source_url, headers=headers) as response:
        if response.status_code in (401, 403):
            raise RuntimeError(
                f"source returned HTTP {response.status_code}; "
                "provide a valid Hugging Face token via --hf-token-file or HF_TOKEN"
            )
        response.raise_for_status()
        content_length = response.headers.get("content-length")
        if (
            expected_total is not None
            and content_length
            and content_length.isdigit()
            and int(content_length) != expected_total
        ):
            log(
                f"warning: GET content-length {content_length} differs from HEAD "
                f"{expected_total}; using streamed size"
            )
        yield from iter_buffer(response.iter_bytes(1024 * 1024), chunk_bytes)


def iter_local_chunks(path: Path, chunk_bytes: int) -> Iterator[bytes]:
    def _parts() -> Iterator[bytes]:
        with path.open("rb") as handle:
            while True:
                piece = handle.read(1024 * 1024)
                if not piece:
                    break
                yield piece

    yield from iter_buffer(_parts(), chunk_bytes)


# --------------------------------------------------------------------------- #
# Neon upsert
# --------------------------------------------------------------------------- #
def normalize_pg_dsn(raw: str) -> str:
    dsn = raw.strip()
    if dsn.startswith("postgresql+psycopg://"):
        dsn = "postgresql://" + dsn[len("postgresql+psycopg://") :]
    elif dsn.startswith("postgres://"):
        dsn = "postgresql://" + dsn[len("postgres://") :]
    return dsn


UPSERT_SQL = """
INSERT INTO model_versions (
    id, model_id, revision, runtime_min_version, download_bytes, sha256,
    chunks, license_notice, policy_version, supported_features, signed_at,
    signature, revoked, status, rollout_percent, released_at, revoked_at,
    revocation_reason, created_at, updated_at
) VALUES (
    %(id)s, %(model_id)s, %(revision)s, %(runtime_min_version)s,
    %(download_bytes)s, %(sha256)s, %(chunks)s, %(license_notice)s,
    %(policy_version)s, %(supported_features)s, %(signed_at)s,
    %(signature)s, false, 'released', 100, %(signed_at)s, NULL, NULL,
    %(now)s, %(now)s
)
ON CONFLICT (model_id, revision) DO UPDATE SET
    runtime_min_version = EXCLUDED.runtime_min_version,
    download_bytes = EXCLUDED.download_bytes,
    sha256 = EXCLUDED.sha256,
    chunks = EXCLUDED.chunks,
    license_notice = EXCLUDED.license_notice,
    policy_version = EXCLUDED.policy_version,
    supported_features = EXCLUDED.supported_features,
    signed_at = EXCLUDED.signed_at,
    signature = EXCLUDED.signature,
    revoked = false,
    status = 'released',
    rollout_percent = 100,
    released_at = EXCLUDED.released_at,
    revoked_at = NULL,
    revocation_reason = NULL,
    updated_at = EXCLUDED.updated_at
RETURNING id
"""


def _database_dsn() -> str:
    raw = (
        os.environ.get("DATABASE_URL_DIRECT", "").strip()
        or os.environ.get("DATABASE_URL", "").strip()
    )
    if not raw:
        fail("missing DATABASE_URL_DIRECT / DATABASE_URL for Neon upsert")
    return normalize_pg_dsn(raw)


def _execute_upsert(dsn: str, params: dict[str, Any]) -> str:
    import psycopg
    from psycopg.types.json import Jsonb

    adapted = dict(params)
    if isinstance(adapted.get("chunks"), (list, dict)):
        adapted["chunks"] = Jsonb(adapted["chunks"])
    if isinstance(adapted.get("supported_features"), (list, dict)):
        adapted["supported_features"] = Jsonb(adapted["supported_features"])

    with psycopg.connect(dsn) as conn:
        try:
            with conn.cursor() as cur:
                cur.execute(UPSERT_SQL, adapted)
                row = cur.fetchone()
            conn.commit()
        except psycopg.Error as exc:
            conn.rollback()
            if "row-level security" not in str(exc).lower():
                raise
            # FORCE RLS is on for model_versions; retry after setting an
            # admin identity context (best-effort when the direct role is
            # itself subject to RLS).
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT set_config('app.identity_id', COALESCE(("
                    "SELECT id::text FROM identities WHERE role = 'admin' "
                    "AND deleted_at IS NULL LIMIT 1), ''), false)"
                )
                cur.execute(UPSERT_SQL, adapted)
                row = cur.fetchone()
            conn.commit()
    if not row:
        raise RuntimeError("Neon upsert returned no model_versions id")
    return str(row[0])


def fetch_neon_model_row(dsn: str, model_id: str, revision: str) -> dict[str, Any] | None:
    import psycopg
    from psycopg.rows import dict_row

    with psycopg.connect(dsn, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT id, model_id, revision, download_bytes, sha256, "
                "chunks, signature, revoked, status, rollout_percent "
                "FROM model_versions WHERE model_id = %s AND revision = %s",
                (model_id, revision),
            )
            return cur.fetchone()


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #
def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Stream a .litertlm model from Hugging Face into Cloudflare R2 "
            "chunks, Ed25519-sign the manifest, and upsert the Neon "
            "ModelVersion row."
        )
    )
    parser.add_argument(
        "--hf-token-file",
        default=None,
        help="Path to a file containing the Hugging Face token (never printed). "
        "Falls back to the HF_TOKEN environment variable.",
    )
    parser.add_argument(
        "--source-url",
        default=DEFAULT_SOURCE_URL,
        help=f"Hugging Face resolve URL (default: {DEFAULT_SOURCE_URL})",
    )
    parser.add_argument(
        "--local-file",
        default=None,
        help="Optional local .litertlm file instead of streaming from HF.",
    )
    parser.add_argument(
        "--model-id",
        default=DEFAULT_MODEL_ID,
        help=f"Manifest modelId (default: {DEFAULT_MODEL_ID})",
    )
    parser.add_argument(
        "--revision",
        default=None,
        help="Manifest revision (default: derived from HF ETag/commit, "
        f"else {DEFAULT_REVISION}).",
    )
    parser.add_argument(
        "--chunk-bytes",
        type=int,
        default=DEFAULT_CHUNK_BYTES,
        help=f"Chunk size in bytes (default: {DEFAULT_CHUNK_BYTES}, 200 MiB; "
        "must be within 128-256 MiB).",
    )
    parser.add_argument(
        "--runtime-min-version",
        default=DEFAULT_RUNTIME_MIN_VERSION,
        help="Manifest runtimeMinVersion (default: 0.20.1).",
    )
    parser.add_argument(
        "--policy-version",
        default=DEFAULT_POLICY_VERSION,
        help=f"Manifest policyVersion (default: {DEFAULT_POLICY_VERSION}).",
    )
    parser.add_argument(
        "--supported-features",
        default=DEFAULT_SUPPORTED_FEATURES,
        help="Comma-separated supportedFeatures "
        f"(default: {DEFAULT_SUPPORTED_FEATURES}).",
    )
    parser.add_argument(
        "--license-notice",
        default=DEFAULT_LICENSE_NOTICE,
        help="License notice shown before consent.",
    )
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="Only HEAD-verify R2 objects, the signed manifest, and the Neon row.",
    )
    return parser.parse_args(argv)


def parse_features(raw: str) -> list[str]:
    features = [item.strip() for item in raw.split(",") if item.strip()]
    if not features:
        fail("--supported-features must not be empty")
    unknown = [feature for feature in features if feature not in ALLOWED_FEATURES]
    if unknown:
        fail(
            "unknown supported feature(s): "
            + ", ".join(unknown)
            + " (allowed: "
            + ", ".join(sorted(ALLOWED_FEATURES))
            + ")"
        )
    seen: list[str] = []
    for feature in features:
        if feature not in seen:
            seen.append(feature)
    return seen


def chunk_key(model_id: str, revision: str, index: int) -> str:
    return f"models/{model_id}/{revision}/chunks/{index:06d}.bin"


def manifest_key(model_id: str, revision: str) -> str:
    return f"models/{model_id}/{revision}/manifest.json"


def validate_identifiers(model_id: str, revision: str) -> None:
    if not MODEL_ID_RE.match(model_id) or ".." in model_id:
        fail(f"invalid --model-id: {model_id!r}")
    if not REVISION_RE.match(revision) or ".." in revision:
        fail(f"invalid --revision: {revision!r}")


def resolve_revision(
    args: argparse.Namespace,
    probe: SourceProbe,
) -> str:
    if args.revision:
        return args.revision.strip()
    if args.local_file:
        return DEFAULT_REVISION
    return probe.revision_hint or DEFAULT_REVISION


def load_signing_keys(require_private: bool) -> tuple[str | None, str]:
    private_key = os.environ.get("MODEL_MANIFEST_SIGNING_PRIVATE_KEY", "").strip()
    public_key = os.environ.get("MODEL_MANIFEST_PUBLIC_KEY", "").strip()
    if require_private and not private_key:
        fail("missing MODEL_MANIFEST_SIGNING_PRIVATE_KEY")
    if not public_key:
        if private_key:
            public_key = public_key_from_private(private_key)
        else:
            fail("missing MODEL_MANIFEST_PUBLIC_KEY")
    return private_key or None, public_key


def verify_r2_chunks(
    r2_client: httpx.Client,
    cfg: R2Config,
    chunks: list[dict[str, Any]],
    expected_total_bytes: int,
) -> int:
    verified = 0
    summed = 0
    for chunk in chunks:
        index = int(chunk["index"])
        key = str(chunk.get("key") or "")
        if not key:
            raise RuntimeError(f"chunk {index} has no R2 key")
        expected_bytes = int(chunk["bytes"])
        expected_sha = str(chunk["sha256"]).lower()
        response = r2_call(r2_client, cfg, "HEAD", key)
        if response.status_code != 200:
            raise RuntimeError(
                f"R2 HEAD {key} failed: HTTP {response.status_code}"
            )
        length_raw = response.headers.get("content-length")
        if not length_raw or not length_raw.isdigit():
            raise RuntimeError(f"R2 HEAD {key} missing Content-Length")
        length = int(length_raw)
        if length != expected_bytes:
            raise RuntimeError(
                f"R2 chunk {key} length mismatch: got {length}, expected {expected_bytes}"
            )
        meta_sha = response.headers.get("x-amz-meta-sha256")
        if meta_sha and meta_sha.lower() != expected_sha:
            raise RuntimeError(
                f"R2 chunk {key} metadata sha256 mismatch"
            )
        verified += 1
        summed += length
    if summed != expected_total_bytes:
        raise RuntimeError(
            f"R2 verified bytes sum {summed} != expected {expected_total_bytes}"
        )
    return verified


def build_manifest(
    args: argparse.Namespace,
    revision: str,
    total_bytes: int,
    whole_sha256: str,
    chunk_records: list[dict[str, Any]],
    public_base_url: str,
    signed_at: str,
) -> dict[str, Any]:
    features = parse_features(args.supported_features)
    chunks = []
    for record in sorted(chunk_records, key=lambda item: int(item["index"])):
        url = f"{public_base_url}/{record['key']}"
        chunks.append(
            {
                "index": int(record["index"]),
                "bytes": int(record["bytes"]),
                "sha256": str(record["sha256"]).lower(),
                "url": url,
            }
        )
    return {
        "modelId": args.model_id,
        "revision": revision,
        "runtimeMinVersion": args.runtime_min_version,
        "downloadBytes": int(total_bytes),
        "sha256": whole_sha256.lower(),
        "chunks": chunks,
        "licenseNotice": args.license_notice,
        "policyVersion": args.policy_version,
        "supportedFeatures": features,
        "signedAt": signed_at,
        "signature": "",
        "revoked": False,
    }


def sign_and_verify_manifest(
    manifest: dict[str, Any], private_key: str, public_key: str
) -> dict[str, Any]:
    signature = sign_manifest_ed25519(manifest, private_key)
    manifest = {**manifest, "signature": signature}
    if not verify_manifest_ed25519(manifest, signature, public_key):
        raise RuntimeError(
            "manifest self-verification failed: signature does not verify "
            "against MODEL_MANIFEST_PUBLIC_KEY"
        )
    return manifest


def run_publish(
    args: argparse.Namespace,
    revision: str,
    probe: SourceProbe,
    token: str | None,
    cfg: R2Config,
    r2_client: httpx.Client,
    hf_client: httpx.Client,
) -> dict[str, Any]:
    private_key, public_key = load_signing_keys(require_private=True)
    assert private_key is not None

    if args.local_file:
        local_path = Path(args.local_file).expanduser()
        if not local_path.is_file():
            fail(f"--local-file not found: {local_path}")
        total_bytes = local_path.stat().st_size
        if total_bytes <= 0:
            fail("--local-file is empty")
        source_chunks = iter_local_chunks(local_path, args.chunk_bytes)
    else:
        if probe.total_bytes is None:
            log("source size unknown from HEAD; streaming and measuring...")
        else:
            total_bytes = probe.total_bytes
        source_chunks = iter_remote_chunks(
            hf_client,
            args.source_url,
            token,
            args.chunk_bytes,
            probe.total_bytes,
        )

    expected_total = total_bytes
    total_chunks = (
        math.ceil(expected_total / args.chunk_bytes) if expected_total else None
    )
    whole_hasher = hashlib.sha256()
    chunk_records: list[dict[str, Any]] = []
    bytes_done = 0
    uploaded_count = 0
    resumed_count = 0

    for index, chunk in enumerate(source_chunks):
        if not chunk:
            continue
        chunk_sha = sha256_hex(chunk)
        whole_hasher.update(chunk)
        key = chunk_key(args.model_id, revision, index)
        bytes_done += len(chunk)
        total_label = str(total_chunks) if total_chunks else "?"
        pct = (
            (bytes_done / expected_total) * 100.0
            if expected_total
            else 0.0
        )

        head = r2_call(r2_client, cfg, "HEAD", key)
        resumed = False
        if head.status_code == 200:
            existing_length = head.headers.get("content-length")
            existing_meta_sha = head.headers.get("x-amz-meta-sha256")
            if (
                existing_length
                and existing_length.isdigit()
                and int(existing_length) == len(chunk)
                and (
                    not existing_meta_sha
                    or existing_meta_sha.lower() == chunk_sha
                )
            ):
                resumed = True
            elif existing_meta_sha and existing_meta_sha.lower() != chunk_sha:
                log(
                    f"[chunk {index + 1}/{total_label}] existing R2 object has "
                    "different sha256 metadata; overwriting"
                )
        elif head.status_code not in (200, 404):
            raise RuntimeError(
                f"R2 HEAD {key} failed: HTTP {head.status_code}"
            )

        if resumed:
            resumed_count += 1
            action = "resumed (already on R2)"
        else:
            r2_put(
                r2_client,
                cfg,
                key,
                chunk,
                "application/octet-stream",
                metadata_sha256=chunk_sha,
            )
            uploaded_count += 1
            action = "uploaded OK"

        log(
            f"[chunk {index + 1}/{total_label}] "
            f"{fmt_bytes(bytes_done)} / {fmt_bytes(expected_total or bytes_done)} "
            f"({pct:.1f}%) sha256={chunk_sha} {action}"
        )
        chunk_records.append(
            {
                "index": index,
                "bytes": len(chunk),
                "sha256": chunk_sha,
                "key": key,
            }
        )

    if not chunk_records:
        fail("source produced no data")
    if expected_total is not None and bytes_done != expected_total:
        fail(
            f"source byte count mismatch: streamed {bytes_done}, "
            f"expected {expected_total}"
        )
    total_bytes = bytes_done
    whole_sha = whole_hasher.hexdigest()

    log(
        f"verifying {len(chunk_records)} chunk(s) on R2 "
        f"({fmt_bytes(total_bytes)})..."
    )
    verified_count = verify_r2_chunks(r2_client, cfg, chunk_records, total_bytes)
    log(f"R2 verified {verified_count}/{len(chunk_records)} chunks, bytes match")

    signed_at = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
    manifest = build_manifest(
        args,
        revision,
        total_bytes,
        whole_sha,
        chunk_records,
        cfg.default_public_base(),
        signed_at,
    )
    manifest = sign_and_verify_manifest(manifest, private_key, public_key)

    manifest_body = json.dumps(
        manifest, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode("utf-8")
    m_key = manifest_key(args.model_id, revision)
    r2_put(
        r2_client,
        cfg,
        m_key,
        manifest_body,
        "application/json",
        metadata_sha256=sha256_hex(manifest_body),
    )
    log(f"uploaded signed manifest: {m_key}")

    # Neon row keeps chunks without URLs; the API presigns fresh R2 URLs and
    # re-signs the manifest with Ed25519 on every /models/manifest read.
    neon_chunks = [
        {
            "index": record["index"],
            "bytes": record["bytes"],
            "sha256": record["sha256"],
            "key": record["key"],
            "url": "",
        }
        for record in sorted(chunk_records, key=lambda item: int(item["index"]))
    ]
    now = datetime.now(UTC)
    neon_row_id = _execute_upsert(
        _database_dsn(),
        {
            "id": str(uuid.uuid4()),
            "model_id": args.model_id,
            "revision": revision,
            "runtime_min_version": args.runtime_min_version,
            "download_bytes": total_bytes,
            "sha256": whole_sha,
            "chunks": neon_chunks,
            "license_notice": args.license_notice,
            "policy_version": args.policy_version,
            "supported_features": parse_features(args.supported_features),
            "signed_at": now,
            "signature": manifest["signature"],
            "now": now,
        },
    )
    log(f"upserted Neon model_versions row: {neon_row_id}")

    return {
        "modelId": args.model_id,
        "revision": revision,
        "totalBytes": total_bytes,
        "wholeSha256": whole_sha,
        "chunkCount": len(chunk_records),
        "chunksUploaded": uploaded_count,
        "chunksResumed": resumed_count,
        "r2VerifiedCount": verified_count,
        "neonRowId": neon_row_id,
        "signatureVerified": True,
    }


def run_verify_only(
    args: argparse.Namespace,
    revision: str,
    cfg: R2Config,
    r2_client: httpx.Client,
) -> dict[str, Any]:
    private_key, public_key = load_signing_keys(require_private=False)
    del private_key

    m_key = manifest_key(args.model_id, revision)
    response = r2_call(r2_client, cfg, "GET", m_key)
    if response.status_code != 200:
        raise RuntimeError(
            f"R2 GET {m_key} failed: HTTP {response.status_code}"
        )
    try:
        manifest = response.json()
    except ValueError as exc:
        raise RuntimeError(f"R2 manifest {m_key} is not valid JSON") from exc
    signature = str(manifest.get("signature") or "")
    if not verify_manifest_ed25519(manifest, signature, public_key):
        raise RuntimeError(
            f"manifest {m_key} signature does not verify against "
            "MODEL_MANIFEST_PUBLIC_KEY"
        )

    raw_chunks = manifest.get("chunks") or []
    if not raw_chunks:
        raise RuntimeError(f"manifest {m_key} has no chunks")
    chunks: list[dict[str, Any]] = []
    for raw in raw_chunks:
        index = int(raw["index"])
        chunks.append(
            {
                "index": index,
                "bytes": int(raw["bytes"]),
                "sha256": str(raw["sha256"]).lower(),
                "key": chunk_key(args.model_id, revision, index),
            }
        )
    total_bytes = int(manifest["downloadBytes"])
    verified_count = verify_r2_chunks(r2_client, cfg, chunks, total_bytes)

    neon_row = fetch_neon_model_row(_database_dsn(), args.model_id, revision)
    if neon_row is None:
        raise RuntimeError(
            f"no Neon model_versions row for {args.model_id} @ {revision}"
        )
    if str(neon_row.get("sha256") or "").lower() != str(
        manifest.get("sha256") or ""
    ).lower():
        raise RuntimeError("Neon model_versions sha256 does not match manifest")
    neon_chunk_count = len(neon_row.get("chunks") or [])
    if neon_chunk_count != len(chunks):
        raise RuntimeError(
            f"Neon chunk count {neon_chunk_count} != manifest chunk count {len(chunks)}"
        )

    return {
        "modelId": args.model_id,
        "revision": revision,
        "totalBytes": total_bytes,
        "wholeSha256": str(manifest.get("sha256") or "").lower(),
        "chunkCount": len(chunks),
        "r2VerifiedCount": verified_count,
        "neonRowId": str(neon_row.get("id")),
        "signatureVerified": True,
    }


def main(argv: list[str] | None = None) -> None:
    args = parse_args(argv)
    if args.chunk_bytes < MIN_CHUNK_BYTES or args.chunk_bytes > MAX_CHUNK_BYTES:
        fail(
            f"--chunk-bytes must be within the 128-256 MiB PRD band "
            f"({MIN_CHUNK_BYTES}-{MAX_CHUNK_BYTES}), got {args.chunk_bytes}"
        )
    if not args.local_file:
        if not args.source_url.startswith(("https://", "http://")):
            fail("--source-url must be an http(s) URL")

    token = None if args.local_file else load_hf_token(args.hf_token_file)
    cfg = load_r2_config()

    timeout = httpx.Timeout(connect=30.0, read=300.0, write=600.0, pool=30.0)
    with httpx.Client(timeout=timeout, follow_redirects=True) as hf_client, httpx.Client(
        timeout=timeout
    ) as r2_client:
        probe = SourceProbe(None, None)
        if args.local_file:
            local_path = Path(args.local_file).expanduser()
            if not local_path.is_file():
                fail(f"--local-file not found: {local_path}")
            probe = SourceProbe(local_path.stat().st_size, None)
        elif not args.verify_only:
            probe = probe_remote_source(hf_client, args.source_url, token)
        elif args.revision is None:
            # verify-only without --revision needs the HF probe to derive it.
            probe = probe_remote_source(hf_client, args.source_url, token)

        revision = resolve_revision(args, probe)
        validate_identifiers(args.model_id, revision)
        log(
            f"model={args.model_id} revision={revision} "
            f"chunkBytes={args.chunk_bytes} bucket={cfg.bucket}"
        )

        if args.verify_only:
            summary = run_verify_only(args, revision, cfg, r2_client)
        else:
            summary = run_publish(
                args,
                revision,
                probe,
                token,
                cfg,
                r2_client,
                hf_client,
            )

    log(json.dumps(summary, indent=2))


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as exc:
        print(f"error: {exc}", file=sys.stderr)
        raise SystemExit(1) from exc
