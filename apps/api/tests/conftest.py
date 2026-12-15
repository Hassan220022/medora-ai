"""Test harness: real app via ``app.main.create_app``, in-memory SQLite
(StaticPool so every connection sees the same database), dev auth enabled.
Synthetic data only; no network. R2 credentials are fakes — presigning is
local SigV4 computation, nothing is uploaded.
"""

from __future__ import annotations

import inspect
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from collections.abc import Callable, Iterable
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings
from app.db import Base
from app.domain.models import ModelVersion, ReferenceVersion
from app.main import create_app

SIGNING_KEY = "test-signing-key"
MODEL_ID = "medgemma-2-e4b"
PACK_ID = "core-references"
SHA_A = "a" * 64
SHA_B = "b" * 64


def make_settings(**overrides: Any) -> Settings:
    candidates: dict[str, Any] = {
        "environment": "test",
        "database_url": "sqlite://",
        "dev_auth_enabled": True,
        "require_mfa_for_professionals": True,
        "manifest_signing_key": SIGNING_KEY,
        "r2_account_id": "testacct",
        "r2_access_key_id": "testkey",
        "r2_secret_access_key": "testsecret",
        "r2_bucket": "medora-test",
        "r2_bucket_models": "medora-models-test",
        "r2_bucket_documents": "medora-documents-test",
        "r2_model_bucket": "medora-models-test",
        "r2_models_bucket": "medora-models-test",
        "r2_documents_bucket": "medora-documents-test",
        "r2_document_bucket": "medora-documents-test",
        "r2_health_bucket": "medora-documents-test",
        "r2_private_bucket": "medora-documents-test",
        "rate_limit_per_minute": 10000,
        "cors_origins": ["http://testserver"],
    }
    candidates.update(overrides)
    # Pass only fields this Settings implementation declares, so the harness
    # does not break on optional/renamed settings.
    try:
        params = set(inspect.signature(Settings).parameters)
    except (TypeError, ValueError):
        params = set(candidates)
    if params:
        candidates = {k: v for k, v in candidates.items() if k in params}
    return Settings(**candidates)


def _api_prefix(app: Any) -> str:
    """Router is mounted with no prefix by contract, but tolerate a version
    prefix (e.g. /api/v1) if main adds one: tests always call /me etc."""
    paths = [getattr(r, "path", "") for r in app.routes]
    if "/me" in paths:
        return ""
    for path in paths:
        if path.endswith("/me"):
            return path[: -len("/me")]
    return ""


def build_client(**setting_overrides: Any) -> TestClient:
    settings = make_settings(**setting_overrides)
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    session_factory = sessionmaker(bind=engine, expire_on_commit=False)

    app = create_app(settings) if inspect.signature(create_app).parameters else create_app()
    app.state.settings = settings
    app.state.session_factory = session_factory
    app.state.engine = engine

    prefix = _api_prefix(app)
    client = TestClient(app, base_url=f"http://testserver{prefix}")
    client.app_ref = app  # type: ignore[attr-defined]
    client.api_prefix = prefix  # type: ignore[attr-defined]
    client.session_factory = session_factory  # type: ignore[attr-defined]
    client.settings = settings  # type: ignore[attr-defined]
    return client


def dev_headers(
    subject: str,
    roles: Iterable[str] = ("patient",),
    mfa: bool = True,
    email: str | None = None,
) -> dict[str, str]:
    role_list = list(roles)
    safe_subject = "".join(c if c.isalnum() or c in "-_" else "-" for c in subject)
    return {
        "X-Dev-Subject": subject,
        "X-Dev-Email": email or f"{safe_subject}@example.test",
        "X-Dev-Roles": ",".join(role_list),
        "X-Dev-Role": role_list[0] if role_list else "patient",
        "X-Dev-Mfa": "true" if mfa else "false",
    }


def _filtered(model: Any, **kwargs: Any) -> Any:
    table = getattr(model, "__table__", None)
    if table is not None:
        allowed = {c.name for c in table.columns}
        kwargs = {k: v for k, v in kwargs.items() if k in allowed}
        for key, value in list(kwargs.items()):
            col = table.columns.get(key)
            if col is not None and isinstance(value, uuid.UUID) and col.type.__class__.__name__ in (
                "String", "Text", "VARCHAR",
            ):
                kwargs[key] = str(value)
    return model(**kwargs)


def seed_model_version(client: TestClient, **overrides: Any) -> Any:
    now = datetime.now(UTC)
    values: dict[str, Any] = {
        "id": uuid.uuid4(),
        "model_id": MODEL_ID,
        "revision": "2026.12.1",
        "version": "2026.12.1",
        "runtime_min_version": "0.20.1",
        "download_bytes": 1024,
        "sha256": SHA_A,
        "chunks": [
            {"index": 0, "bytes": 1024, "sha256": SHA_B,
             "url": "https://example.test/chunk-0"}
        ],
        "license_notice": "Synthetic test model. Not for clinical use.",
        "policy_version": "1",
        "supported_features": ["text"],
        "signed_at": now,
        "published_at": now,
        "created_at": now,
        "revoked": False,
        "storage_key": f"models/{MODEL_ID}/2026.12.1/manifest.json",
    }
    values.update(overrides)
    row = _filtered(ModelVersion, **values)
    with client.session_factory() as session:  # type: ignore[attr-defined]
        session.add(row)
        session.commit()
    return row


def seed_reference_version(client: TestClient, **overrides: Any) -> Any:
    now = datetime.now(UTC)
    values: dict[str, Any] = {
        "id": uuid.uuid4(),
        "pack_id": PACK_ID,
        "reference_id": PACK_ID,
        "locale": "en",
        "revision": "2026.12.1",
        "version": "2026.12.1",
        "title": "Synthetic core references",
        "sha256": SHA_B,
        "download_bytes": 512,
        "byte_size": 512,
        "storage_key": f"references/{PACK_ID}/en/2026.12.1.json",
        "url": "https://example.test/references.json",
        "signed_at": now,
        "published_at": now,
        "created_at": now,
        "revoked": False,
        "manifest": {"packId": PACK_ID, "locale": "en", "synthetic": True},
    }
    values.update(overrides)
    row = _filtered(ReferenceVersion, **values)
    with client.session_factory() as session:  # type: ignore[attr-defined]
        session.add(row)
        session.commit()
    return row


@pytest.fixture()
def client() -> TestClient:
    return build_client()


@pytest.fixture()
def make_client() -> Callable[..., TestClient]:
    """Factory for variant apps (dev auth off, low rate limit, ...)."""
    return build_client
