"""Ed25519 model manifest signing parity with the native verifier.

Pins ``canonical_model_manifest_json`` to the exact byte layout produced by
``canonicalizeManifestForSigning`` in
apps/mobile/modules/model-download/src/manifest.ts, and checks that dynamic
R2 chunk URLs are covered by the signature.
"""

from __future__ import annotations

import base64
from datetime import UTC, datetime
from types import SimpleNamespace

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)

from app.config import Settings
from app.services.manifest import (
    MODEL_CHUNK_URL_TTL_SECONDS,
    canonical_model_manifest_json,
    model_manifest_payload,
    sign_manifest_ed25519,
    verify_manifest_ed25519,
    verify_manifest_signature,
)

SHA_A = "ab" * 32
SHA_B = "cd" * 32
SHA_C = "ef" * 32


def _keypair() -> tuple[str, str]:
    private_key = Ed25519PrivateKey.generate()
    public_key = private_key.public_key()
    private_raw = private_key.private_bytes(
        serialization.Encoding.Raw,
        serialization.PrivateFormat.Raw,
        serialization.NoEncryption(),
    )
    public_raw = public_key.public_bytes(
        serialization.Encoding.Raw, serialization.PublicFormat.Raw
    )
    return (
        base64.b64encode(private_raw).decode("ascii"),
        base64.b64encode(public_raw).decode("ascii"),
    )


def _sample_payload() -> dict:
    return {
        "modelId": "medgemma-2-e4b-it",
        "revision": "2026.12.16-litertlm",
        "runtimeMinVersion": "0.20.1",
        "downloadBytes": 4,
        "sha256": SHA_A.upper(),
        "chunks": [
            {
                "index": 1,
                "bytes": 2,
                "sha256": SHA_B.upper(),
                "url": "https://r2.example/chunk-1",
            },
            {
                "index": 0,
                "bytes": 2,
                "sha256": SHA_C.upper(),
                "url": "https://r2.example/chunk-0",
            },
        ],
        "licenseNotice": "Synthetic test notice.",
        "policyVersion": "1",
        "supportedFeatures": ["vision", "text"],
        "signedAt": "2026-12-16T00:00:00Z",
        "signature": "ignored-by-canonicalization",
        "revoked": False,
    }


def test_canonical_model_manifest_json_matches_contract():
    canonical = canonical_model_manifest_json(_sample_payload())
    expected = (
        '{"chunks":['
        '{"bytes":2,"index":0,"sha256":"' + SHA_C + '","url":"https://r2.example/chunk-0"},'
        '{"bytes":2,"index":1,"sha256":"' + SHA_B + '","url":"https://r2.example/chunk-1"}'
        '],"downloadBytes":4,'
        '"licenseNotice":"Synthetic test notice.",'
        '"modelId":"medgemma-2-e4b-it",'
        '"policyVersion":"1",'
        '"revision":"2026.12.16-litertlm",'
        '"revoked":false,'
        '"runtimeMinVersion":"0.20.1",'
        '"sha256":"' + SHA_A + '",'
        '"signedAt":"2026-12-16T00:00:00Z",'
        '"supportedFeatures":["text","vision"]}'
    )
    assert canonical == expected


def test_sign_manifest_ed25519_verifies_with_public_key():
    private_b64, public_b64 = _keypair()
    payload = _sample_payload()
    signature = sign_manifest_ed25519(payload, private_b64)

    raw_signature = base64.b64decode(signature)
    assert len(raw_signature) == 64
    assert len(signature) == 88  # standard base64, padded

    public_key = Ed25519PublicKey.from_public_bytes(
        base64.b64decode(public_b64)
    )
    canonical = canonical_model_manifest_json(payload)
    public_key.verify(raw_signature, canonical.encode("utf-8"))

    assert verify_manifest_ed25519(payload, signature, public_b64)
    assert not verify_manifest_ed25519({**payload, "revoked": True}, signature, public_b64)


def _settings(private_b64: str, public_b64: str) -> Settings:
    return Settings(
        environment="test",
        database_url="sqlite://",
        manifest_signing_key="legacy-hmac-key",
        model_manifest_signing_private_key=private_b64,
        model_manifest_public_key=public_b64,
        r2_account_id="acct123",
        r2_access_key_id="access",
        r2_secret_access_key="secret",
        r2_bucket_models="medora-models",
        rate_limit_per_minute=1000,
    )


def _model_row(**overrides):
    now = datetime(2026, 12, 16, tzinfo=UTC)
    values = {
        "model_id": "medgemma-2-e4b-it",
        "revision": "2026.12.16-litertlm",
        "runtime_min_version": "0.20.1",
        "download_bytes": 4096,
        "sha256": SHA_A,
        "chunks": [
            {
                "index": 0,
                "bytes": 2048,
                "sha256": SHA_B,
                "key": "models/medgemma-2-e4b-it/2026.12.16-litertlm/chunks/000000.bin",
                "url": "",
            },
            {
                "index": 1,
                "bytes": 2048,
                "sha256": SHA_C,
                "key": "models/medgemma-2-e4b-it/2026.12.16-litertlm/chunks/000001.bin",
                "url": "",
            },
        ],
        "license_notice": "Synthetic test model. Not for clinical use.",
        "policy_version": "1",
        "supported_features": ["text"],
        "signed_at": now,
        "created_at": now,
        "signature": "",
        "revoked": False,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def test_model_manifest_signs_dynamic_presigned_urls_with_ed25519():
    private_b64, public_b64 = _keypair()
    settings = _settings(private_b64, public_b64)
    payload = model_manifest_payload(_model_row(), settings)

    urls = [chunk["url"] for chunk in payload["chunks"]]
    assert all(url.startswith("https://acct123.r2.cloudflarestorage.com/medora-models/") for url in urls)
    assert all(
        f"X-Amz-Expires={MODEL_CHUNK_URL_TTL_SECONDS}" in url for url in urls
    )
    assert MODEL_CHUNK_URL_TTL_SECONDS == 6 * 3600

    signature = payload["signature"]
    assert len(signature) == 88
    assert verify_manifest_ed25519(payload, signature, public_b64)

    # Tampering with a presigned URL invalidates the signature.
    tampered = {
        **payload,
        "chunks": [
            {**payload["chunks"][0], "url": payload["chunks"][0]["url"] + "x"},
            payload["chunks"][1],
        ],
    }
    assert not verify_manifest_ed25519(tampered, signature, public_b64)


def test_model_manifest_falls_back_to_hmac_without_private_key():
    settings = Settings(
        environment="test",
        database_url="sqlite://",
        manifest_signing_key="legacy-hmac-key",
        r2_account_id="",
        r2_access_key_id="",
        r2_secret_access_key="",
        rate_limit_per_minute=1000,
    )
    row = _model_row(
        chunks=[
            {
                "index": 0,
                "bytes": 4096,
                "sha256": SHA_B,
                "url": "https://example.test/chunk-0",
            }
        ],
        download_bytes=4096,
    )
    payload = model_manifest_payload(row, settings)
    unsigned = {k: v for k, v in payload.items() if k != "signature"}
    assert verify_manifest_signature(unsigned, payload["signature"], "legacy-hmac-key")
    assert len(payload["signature"]) == 64
