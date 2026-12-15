"""FastAPI auth dependencies.

Dev auth is a local-development convenience that trusts ``X-Dev-*``
headers. It is impossible to reach unless ``MEDORA_DEV_AUTH`` is explicitly
enabled in the environment, and ``Settings`` refuses that combination in
production. With the flag off, dev headers are ignored entirely and a
verified bearer token is the only way in.
"""

from __future__ import annotations

from collections.abc import Callable

from fastapi import Header, Request

from app.auth.oidc import verify_bearer_token
from app.auth.principal import AuthPrincipal, normalize_roles
from app.config import Settings, get_settings
from app.errors import ApiError

_TRUE_VALUES = frozenset({"1", "true", "yes"})


def _settings_for(request: Request) -> Settings:
    settings = getattr(request.app.state, "settings", None)
    if isinstance(settings, Settings):
        return settings
    return get_settings()


def _dev_principal(request: Request, settings: Settings) -> AuthPrincipal | None:
    """Build a principal from X-Dev-* headers, or None if not applicable.

    Returns a principal only when dev auth is explicitly enabled *and* an
    ``X-Dev-Subject`` header is present.
    """
    if not settings.dev_auth_enabled:
        return None
    subject = request.headers.get("x-dev-subject", "").strip()
    if not subject:
        return None

    raw_roles = request.headers.get("x-dev-roles", "")
    roles = normalize_roles(
        [role.strip() for role in raw_roles.split(",") if role.strip()]
    )
    if not roles:
        roles = ["patient"] if not raw_roles.strip() else ["guest"]

    email = request.headers.get("x-dev-email", "").strip() or None
    mfa = request.headers.get("x-dev-mfa", "").strip().lower() in _TRUE_VALUES
    org_id = request.headers.get("x-dev-org-id", "").strip() or None

    return AuthPrincipal(
        subject=subject,
        email=email,
        roles=roles,
        mfa=mfa,
        org_id=org_id,
        claims={"sub": subject, "dev_auth": True},
    )


def _bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        return None
    return token.strip()


def get_principal(
    request: Request,
    authorization: str | None = Header(default=None),
) -> AuthPrincipal:
    """Require an authenticated principal.

    Dev headers win when dev auth is enabled; otherwise a verified
    ``Authorization: Bearer <jwt>`` is required. Missing credentials raise
    401 ``unauthenticated``; a present-but-invalid token raises 401
    ``invalid_token`` (from token verification).
    """
    settings = _settings_for(request)

    dev_principal = _dev_principal(request, settings)
    if dev_principal is not None:
        return dev_principal

    token = _bearer_token(authorization)
    if token is None:
        raise ApiError(401, "unauthenticated", "Authentication required.")
    return verify_bearer_token(token, settings)


def optional_principal(
    request: Request,
    authorization: str | None = Header(default=None),
) -> AuthPrincipal | None:
    """Return the principal if credentials are present, else ``None``.

    Anonymous access is allowed, but a present-but-invalid token still
    raises 401 — silently downgrading a bad token to anonymous would hide
    attacks and client bugs. Dev headers work exactly as in
    ``get_principal``.
    """
    settings = _settings_for(request)

    dev_principal = _dev_principal(request, settings)
    if dev_principal is not None:
        return dev_principal

    if not authorization:
        return None
    token = _bearer_token(authorization)
    if token is None:
        raise ApiError(401, "invalid_token", "The access token is invalid or expired.")
    return verify_bearer_token(token, settings)


def require_roles(*roles: str) -> Callable[..., AuthPrincipal]:
    """Dependency factory requiring at least one of ``roles``.

    Usage::

        @router.get("/clinician/...",
                    dependencies=[Depends(require_roles("clinician", "admin"))])

    or as a parameter to also receive the principal. Raises 403
    ``forbidden`` when the principal holds none of the required roles.
    Role checks live here and in services — never only in the client UI.
    """
    required = normalize_roles(list(roles))

    def dependency(
        request: Request,
        authorization: str | None = Header(default=None),
    ) -> AuthPrincipal:
        principal = get_principal(request, authorization)
        if not principal.has_role(*required):
            raise ApiError(
                403,
                "forbidden",
                "You do not have permission to perform this action.",
            )
        return principal

    dependency.__name__ = f"require_roles_{'_'.join(required) or 'none'}"
    return dependency


def ensure_mfa(
    principal: AuthPrincipal, settings: Settings, *, force: bool = False
) -> AuthPrincipal:
    """Enforce MFA for clinician/admin principals when policy requires it.

    Raises 403 ``mfa_required`` so clients can step the user up to a
    multi-factor login and retry. Returns the principal for chaining.
    """
    if (
        settings.require_mfa_for_professionals
        and (force or principal.is_professional)
        and not principal.mfa
    ):
        raise ApiError(
            403,
            "mfa_required",
            "Multi-factor authentication is required for this action.",
        )
    return principal
