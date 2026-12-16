"""Application settings.

Settings are a plain stdlib dataclass populated from environment variables.
There is deliberately no pydantic-settings dependency: every variable is
documented in ``.env.example`` and parsed explicitly here so the mapping from
environment to field is auditable in one place.

Production guards (fail fast at startup, never silently degrade):

* dev auth (``MEDORA_DEV_AUTH``) must never be enabled in production;
* SQLite must never be the production database (Neon PostgreSQL is).
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from functools import lru_cache

from fastapi import Request  # runtime import: FastAPI resolves annotations

_TRUE_VALUES = frozenset({"1", "true", "yes"})
_FALSE_VALUES = frozenset({"0", "false", "no"})


def _env(name: str, default: str = "") -> str:
    """Return an environment variable, treating blank as unset."""
    value = os.environ.get(name, "").strip()
    return value if value else default


def _env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name, "").strip().lower()
    if raw in _TRUE_VALUES:
        return True
    if raw in _FALSE_VALUES:
        return False
    return default


def _env_int(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def _env_list(name: str) -> list[str]:
    raw = os.environ.get(name, "")
    return [item.strip() for item in raw.split(",") if item.strip()]


def _default_environment() -> str:
    return _env("MEDORA_ENVIRONMENT") or _env("ENVIRONMENT", "development")


@dataclass
class Settings:
    """Runtime configuration for the Medora AI API.

    Fields default from the environment; explicit constructor arguments win,
    which is how tests inject an isolated configuration. See
    ``.env.example`` for the full variable list.
    """

    environment: str = field(default_factory=_default_environment)
    database_url: str = field(
        default_factory=lambda: _env("DATABASE_URL", "sqlite:///./medora-dev.db")
    )

    # --- OIDC (authorization code + PKCE, RS256/ES256 bearer tokens) ---
    oidc_issuer: str = field(default_factory=lambda: _env("OIDC_ISSUER"))
    oidc_audience: str = field(default_factory=lambda: _env("OIDC_AUDIENCE"))
    oidc_jwks_url: str = field(default_factory=lambda: _env("OIDC_JWKS_URL"))
    oidc_client_id: str = field(default_factory=lambda: _env("OIDC_CLIENT_ID"))
    oidc_client_secret: str = field(default_factory=lambda: _env("OIDC_CLIENT_SECRET"))
    # Optional endpoint overrides for IdPs whose layout is not
    # ``{issuer}/authorize`` / ``{issuer}/token``.
    oidc_authorization_url: str = field(
        default_factory=lambda: _env("OIDC_AUTHORIZATION_URL")
    )
    oidc_token_url: str = field(default_factory=lambda: _env("OIDC_TOKEN_URL"))
    oidc_scopes: str = field(
        default_factory=lambda: _env("OIDC_SCOPES", "openid profile email")
    )

    # --- Auth policy ---
    # Dev auth trusts X-Dev-* headers. It is OFF unless MEDORA_DEV_AUTH is
    # explicitly 1/true/yes, and it is refused outright in production.
    dev_auth_enabled: bool = field(
        default_factory=lambda: _env_bool("MEDORA_DEV_AUTH", False)
    )
    require_mfa_for_professionals: bool = field(
        default_factory=lambda: _env_bool("MEDORA_REQUIRE_MFA_FOR_PROFESSIONALS", True)
    )

    # --- Model manifest signing (empty until provisioned) ---
    # Legacy HMAC-SHA256 key (kept for reference manifests and local tests).
    manifest_signing_key: str = field(
        default_factory=lambda: _env("MANIFEST_SIGNING_KEY")
    )
    # Release Ed25519 keypair (base64, raw 32-byte seed / raw 32-byte public
    # key). The private half lives only in the secret manager; when present,
    # model manifests are freshly signed over their presigned chunk URLs.
    model_manifest_signing_private_key: str = field(
        default_factory=lambda: _env("MODEL_MANIFEST_SIGNING_PRIVATE_KEY")
    )
    model_manifest_public_key: str = field(
        default_factory=lambda: _env("MODEL_MANIFEST_PUBLIC_KEY")
    )

    # --- Cloudflare R2 object storage ---
    r2_account_id: str = field(default_factory=lambda: _env("R2_ACCOUNT_ID"))
    r2_access_key_id: str = field(default_factory=lambda: _env("R2_ACCESS_KEY_ID"))
    r2_secret_access_key: str = field(
        default_factory=lambda: _env("R2_SECRET_ACCESS_KEY")
    )
    r2_bucket_models: str = field(
        default_factory=lambda: _env("R2_BUCKET_MODELS")
        or _env("R2_BUCKET", "medora-models")
    )
    r2_bucket_documents: str = field(
        default_factory=lambda: _env(
            "R2_BUCKET_DOCUMENTS", "medora-documents-private"
        )
    )
    # Compatibility aliases for the bucket fields above. Other modules were
    # written against these names; ``__post_init__`` keeps every alias in
    # sync with the canonical field, whichever one was set explicitly.
    r2_model_bucket: str = ""
    r2_models_bucket: str = ""
    r2_documents_bucket: str = ""
    r2_document_bucket: str = ""
    r2_health_bucket: str = ""
    r2_private_bucket: str = ""
    r2_bucket: str = ""

    # --- HTTP behaviour ---
    rate_limit_per_minute: int = field(
        default_factory=lambda: _env_int("RATE_LIMIT_PER_MINUTE", 120)
    )
    cors_origins: list[str] = field(default_factory=lambda: _env_list("CORS_ORIGINS"))

    def __post_init__(self) -> None:
        self.environment = self.environment.strip().lower() or "development"
        if self.database_url.startswith("postgresql://"):
            self.database_url = "postgresql+psycopg://" + self.database_url[len("postgresql://"):]
        self.oidc_issuer = self.oidc_issuer.rstrip("/")
        if not self.oidc_jwks_url and self.oidc_issuer:
            self.oidc_jwks_url = f"{self.oidc_issuer}/.well-known/jwks.json"
        if self.rate_limit_per_minute <= 0:
            raise ValueError("rate_limit_per_minute must be positive")

        # Resolve bucket aliases: an explicitly set alias wins over the
        # canonical field, then every alias mirrors the canonical value.
        model_alias = self.r2_model_bucket or self.r2_models_bucket or self.r2_bucket
        if model_alias:
            self.r2_bucket_models = model_alias
        self.r2_model_bucket = self.r2_bucket_models
        self.r2_models_bucket = self.r2_bucket_models
        self.r2_bucket = self.r2_bucket_models

        documents_alias = (
            self.r2_documents_bucket
            or self.r2_document_bucket
            or self.r2_health_bucket
            or self.r2_private_bucket
        )
        if documents_alias:
            self.r2_bucket_documents = documents_alias
        self.r2_documents_bucket = self.r2_bucket_documents
        self.r2_document_bucket = self.r2_bucket_documents
        self.r2_health_bucket = self.r2_bucket_documents
        self.r2_private_bucket = self.r2_bucket_documents

        if self.is_production:
            if self.dev_auth_enabled:
                raise ValueError(
                    "MEDORA_DEV_AUTH must never be enabled in production"
                )
            if self.database_url.startswith("sqlite"):
                raise ValueError(
                    "SQLite is not allowed in production; set DATABASE_URL "
                    "to the Neon PostgreSQL connection string"
                )

    @property
    def is_production(self) -> bool:
        return self.environment == "production"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return the process-wide settings, built once from the environment."""
    return Settings()


def get_settings_dep(request: Request) -> Settings:
    """FastAPI dependency: the app's settings, honouring test overrides.

    ``create_app`` stores its settings on ``app.state.settings``; routes
    depend on this function so a test can build an app with explicit
    settings (or replace ``app.state.settings``) without touching the
    process environment.
    """
    settings = getattr(request.app.state, "settings", None)
    if isinstance(settings, Settings):
        return settings
    return get_settings()
