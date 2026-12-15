"""OIDC authorization-code + PKCE flow and bearer-token verification.

Tokens are verified locally against the IdP's JWKS (fetched over HTTPS and
cached). Only RS256/ES256 are accepted — symmetric algorithms (HS256) and
``none`` are rejected before any key material is touched, so a token can
never be verified with a public key abused as an HMAC secret.

Refresh-token rotation: ``exchange_code`` and ``refresh_token`` return the
provider's token response verbatim. When the provider rotates refresh
tokens (the expected configuration), each response contains a *new*
refresh token and the previously issued one is invalidated by the provider
on use. Callers must therefore persist the newest refresh token from every
response (in the platform key store / secure storage, never in logs) and
discard the old one; replaying an old token will fail and may revoke the
whole token family.
"""

from __future__ import annotations

import base64
import hashlib
import json
import secrets
import threading
import time
from typing import Any
from urllib.parse import urlencode

import httpx
from authlib.jose import JsonWebKey, JsonWebToken

from app.auth.principal import AuthPrincipal, normalize_roles
from app.config import Settings
from app.errors import ApiError

ALLOWED_ALGORITHMS: tuple[str, ...] = ("RS256", "ES256")
_JWKS_CACHE_TTL_SECONDS = 600.0
_CLOCK_LEEWAY_SECONDS = 60
_MFA_AMR_VALUES = frozenset(
    {"mfa", "otp", "totp", "webauthn", "hwk", "swk", "fpt", "face", "pin"}
)

# url -> (expires_at_monotonic, raw_jwks, key_set)
_jwks_cache: dict[str, tuple[float, dict[str, Any], Any]] = {}
_jwks_lock = threading.Lock()


def _invalid_token() -> ApiError:
    # One generic failure for every verification problem: the response must
    # not tell an attacker which check failed.
    return ApiError(401, "invalid_token", "The access token is invalid or expired.")


# ---------------------------------------------------------------------------
# JWKS fetching / caching
# ---------------------------------------------------------------------------


def _fetch_jwks(jwks_url: str) -> tuple[dict[str, Any], Any]:
    try:
        response = httpx.get(jwks_url, timeout=5.0)
        response.raise_for_status()
        raw = response.json()
        key_set = JsonWebKey.import_key_set(raw)
    except Exception as exc:
        raise _invalid_token() from exc
    return raw, key_set


def _get_jwks(jwks_url: str, *, force_refresh: bool = False) -> tuple[dict[str, Any], Any]:
    now = time.monotonic()
    with _jwks_lock:
        cached = _jwks_cache.get(jwks_url)
        if (
            cached is not None
            and not force_refresh
            and cached[0] > now
        ):
            return cached[1], cached[2]
    raw, key_set = _fetch_jwks(jwks_url)
    with _jwks_lock:
        _jwks_cache[jwks_url] = (now + _JWKS_CACHE_TTL_SECONDS, raw, key_set)
    return raw, key_set


def clear_jwks_cache() -> None:
    """Drop cached JWKS documents (key rotation, tests)."""
    with _jwks_lock:
        _jwks_cache.clear()


def _token_header(token: str) -> dict[str, Any]:
    """Decode the unverified JOSE header (alg/kid routing only)."""
    try:
        header_segment = token.split(".")[0]
        padded = header_segment + "=" * (-len(header_segment) % 4)
        header = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")))
    except Exception as exc:
        raise _invalid_token() from exc
    if not isinstance(header, dict):
        raise _invalid_token()
    return header


# ---------------------------------------------------------------------------
# Claim interpretation
# ---------------------------------------------------------------------------


def _extract_roles(claims: dict[str, Any]) -> list[str]:
    """Collect roles from the claim shapes common IdPs emit.

    Supports ``roles`` (list), ``role`` (string or list), Keycloak-style
    ``realm_access.roles``, and ``resource_access.<client>.roles``. The
    result is filtered to the recognised role set.
    """
    collected: list[str] = []
    collected += normalize_roles(claims.get("roles"))
    collected += normalize_roles(claims.get("role"))

    realm_access = claims.get("realm_access")
    if isinstance(realm_access, dict):
        collected += normalize_roles(realm_access.get("roles"))

    resource_access = claims.get("resource_access")
    if isinstance(resource_access, dict):
        for client_access in resource_access.values():
            if isinstance(client_access, dict):
                collected += normalize_roles(client_access.get("roles"))

    roles: list[str] = []
    for role in collected:
        if role not in roles:
            roles.append(role)
    return roles


def _detect_mfa(claims: dict[str, Any]) -> bool:
    """Detect multi-factor authentication from ``amr``/``acr`` claims."""
    if claims.get("mfa") is True:
        return True

    amr = claims.get("amr")
    if isinstance(amr, list):
        methods = {str(value).lower() for value in amr}
        if "mfa" in methods:
            return True
        # A password plus a second factor, or any possession/biometric
        # factor, counts as MFA; a lone password does not.
        if methods & _MFA_AMR_VALUES and methods - {"pwd"}:
            return True

    acr = claims.get("acr")
    if isinstance(acr, str):
        lowered = acr.lower()
        if "mfa" in lowered or "aal2" in lowered or "aal3" in lowered:
            return True
    return False


def _principal_from_claims(claims: dict[str, Any]) -> AuthPrincipal:
    subject = claims.get("sub")
    if not isinstance(subject, str) or not subject:
        raise _invalid_token()

    email = claims.get("email")
    org_id = claims.get("org_id") or claims.get("organization_id") or claims.get("org")

    # An authenticated identity with no recognised role claim is a guest:
    # least privilege, never an implicit patient/clinician.
    roles = _extract_roles(claims) or ["guest"]

    return AuthPrincipal(
        subject=subject,
        email=email if isinstance(email, str) and email else None,
        roles=roles,
        mfa=_detect_mfa(claims),
        org_id=str(org_id) if org_id else None,
        claims=dict(claims),
    )


# ---------------------------------------------------------------------------
# Bearer token verification
# ---------------------------------------------------------------------------


def verify_bearer_token(token: str, settings: Settings) -> AuthPrincipal:
    """Verify a JWT access token and return its principal.

    Validates the signature against the IdP JWKS, the algorithm
    (RS256/ES256 only), issuer, audience, expiry, and not-before. The JWKS
    is cached; an unknown ``kid`` (key rotation) triggers one forced
    refresh before failing. Every failure raises ``ApiError(401,
    "invalid_token", ...)``.
    """
    if not token or not settings.oidc_issuer or not settings.oidc_audience:
        raise _invalid_token()
    jwks_url = settings.oidc_jwks_url or (
        f"{settings.oidc_issuer}/.well-known/jwks.json"
    )

    header = _token_header(token)
    if header.get("alg") not in ALLOWED_ALGORITHMS:
        raise _invalid_token()
    kid = header.get("kid")

    raw_jwks, key_set = _get_jwks(jwks_url)
    known_kids = {
        key.get("kid")
        for key in raw_jwks.get("keys", [])
        if isinstance(key, dict)
    }
    if kid is not None and kid not in known_kids:
        # Possibly a rotated key: refresh once, then give up.
        raw_jwks, key_set = _get_jwks(jwks_url, force_refresh=True)

    jwt = JsonWebToken(list(ALLOWED_ALGORITHMS))
    claims_options = {
        "iss": {"essential": True, "value": settings.oidc_issuer},
        "aud": {"essential": True, "value": settings.oidc_audience},
        "exp": {"essential": True},
        "sub": {"essential": True},
    }
    try:
        claims = jwt.decode(token, key_set, claims_options=claims_options)
        claims.validate(leeway=_CLOCK_LEEWAY_SECONDS)
    except ApiError:
        raise
    except Exception as exc:
        raise _invalid_token() from exc

    claims_dict: dict[str, Any] = dict(claims)

    # Defence in depth: re-check the registered claims explicitly rather
    # than trusting a single library code path.
    if claims_dict.get("iss") != settings.oidc_issuer:
        raise _invalid_token()
    audience = claims_dict.get("aud")
    audiences = audience if isinstance(audience, list) else [audience]
    if settings.oidc_audience not in audiences:
        raise _invalid_token()
    now = time.time()
    exp = claims_dict.get("exp")
    if not isinstance(exp, (int, float)) or exp < now - _CLOCK_LEEWAY_SECONDS:
        raise _invalid_token()
    nbf = claims_dict.get("nbf")
    if isinstance(nbf, (int, float)) and nbf > now + _CLOCK_LEEWAY_SECONDS:
        raise _invalid_token()

    return _principal_from_claims(claims_dict)


# ---------------------------------------------------------------------------
# Authorization code + PKCE
# ---------------------------------------------------------------------------


def generate_pkce_pair() -> tuple[str, str]:
    """Return ``(code_verifier, code_challenge)`` for S256 PKCE.

    Keep the verifier secret on the client until the code exchange; send
    only the challenge in the authorization request.
    """
    verifier = secrets.token_urlsafe(64)  # 86 chars, within RFC 7636 bounds
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


def build_authorization_url(
    settings: Settings,
    redirect_uri: str,
    state: str,
    code_challenge: str,
    nonce: str,
) -> str:
    """Build the IdP authorization URL (authorization code + PKCE, S256).

    ``state`` (CSRF) and ``nonce`` (replay) must be fresh random values the
    caller generated and will verify on the callback / in the ID token.
    """
    base = settings.oidc_authorization_url or f"{settings.oidc_issuer}/authorize"
    params = {
        "response_type": "code",
        "client_id": settings.oidc_client_id,
        "redirect_uri": redirect_uri,
        "scope": settings.oidc_scopes,
        "state": state,
        "nonce": nonce,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
    }
    return f"{base}?{urlencode(params)}"


def _token_endpoint(settings: Settings) -> str:
    return settings.oidc_token_url or f"{settings.oidc_issuer}/token"


def _post_token(settings: Settings, form: dict[str, str]) -> dict[str, Any]:
    if settings.oidc_client_id:
        form.setdefault("client_id", settings.oidc_client_id)
    if settings.oidc_client_secret:
        # Confidential clients only; public PKCE clients leave this unset.
        form.setdefault("client_secret", settings.oidc_client_secret)
    try:
        response = httpx.post(_token_endpoint(settings), data=form, timeout=10.0)
    except httpx.HTTPError as exc:
        raise ApiError(
            502, "identity_provider_unavailable", "The identity provider is unavailable."
        ) from exc
    if response.status_code != 200:
        raise ApiError(401, "invalid_grant", "The authorization grant is invalid.")
    try:
        payload = response.json()
    except ValueError as exc:
        raise ApiError(
            502, "identity_provider_unavailable", "The identity provider is unavailable."
        ) from exc
    if not isinstance(payload, dict):
        raise ApiError(
            502, "identity_provider_unavailable", "The identity provider is unavailable."
        )
    return payload


def exchange_code(
    settings: Settings,
    code: str,
    redirect_uri: str,
    code_verifier: str,
) -> dict[str, Any]:
    """Exchange an authorization code (+ PKCE verifier) for tokens.

    Returns the provider's token response (``access_token``, ``id_token``,
    and usually ``refresh_token``). Store the refresh token in secure
    storage; see the module docstring on rotation.
    """
    return _post_token(
        settings,
        {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": redirect_uri,
            "code_verifier": code_verifier,
        },
    )


def refresh_token(settings: Settings, token: str) -> dict[str, Any]:
    """Exchange a refresh token for a fresh token set.

    Rotation: the response's new ``refresh_token`` replaces ``token``,
    which the provider invalidates on use. Persist the new token
    immediately and never replay the old one.
    """
    return _post_token(
        settings,
        {"grant_type": "refresh_token", "refresh_token": token},
    )
