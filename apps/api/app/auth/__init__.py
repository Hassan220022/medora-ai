"""Authentication and authorization for the Medora AI API."""

from app.auth.dependencies import (
    ensure_mfa,
    get_principal,
    optional_principal,
    require_roles,
)
from app.auth.oidc import (
    build_authorization_url,
    exchange_code,
    generate_pkce_pair,
    refresh_token,
    verify_bearer_token,
)
from app.auth.principal import VALID_ROLES, AuthPrincipal, normalize_roles

__all__ = [
    "VALID_ROLES",
    "AuthPrincipal",
    "build_authorization_url",
    "ensure_mfa",
    "exchange_code",
    "generate_pkce_pair",
    "get_principal",
    "normalize_roles",
    "optional_principal",
    "refresh_token",
    "require_roles",
    "verify_bearer_token",
]
