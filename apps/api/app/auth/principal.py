"""The authenticated principal: who is calling, and with what roles."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

#: The only roles the API recognises. Anything an IdP sends outside this set
#: is dropped during normalisation, never trusted as-is.
VALID_ROLES: frozenset[str] = frozenset({"guest", "patient", "clinician", "admin"})

#: Roles that require MFA (when ``require_mfa_for_professionals`` is on).
PROFESSIONAL_ROLES: frozenset[str] = frozenset({"clinician", "admin"})

_ROLE_ALIASES: dict[str, str] = {
    "administrator": "admin",
    "superadmin": "admin",
    "doctor": "clinician",
    "physician": "clinician",
    "provider": "clinician",
    "healthcare_professional": "clinician",
}


def normalize_roles(raw_roles: Any) -> list[str]:
    """Filter arbitrary role claims down to the recognised role set.

    Accepts a list/tuple/set of strings or a single string. Matching is
    case-insensitive, known aliases are mapped (e.g. ``doctor`` ->
    ``clinician``), duplicates are removed, and order is preserved.
    """
    if isinstance(raw_roles, str):
        candidates: list[Any] = [raw_roles]
    elif isinstance(raw_roles, (list, tuple, set)):
        candidates = list(raw_roles)
    else:
        return []

    roles: list[str] = []
    for candidate in candidates:
        if not isinstance(candidate, str):
            continue
        role = candidate.strip().lower()
        role = _ROLE_ALIASES.get(role, role)
        if role in VALID_ROLES and role not in roles:
            roles.append(role)
    return roles


@dataclass
class AuthPrincipal:
    """An authenticated caller, built from a verified token or dev headers.

    ``subject`` is the IdP subject (``sub`` claim) and is the stable
    identity key. ``claims`` carries the raw verified claims for callers
    that need more than the normalised fields; treat it as read-only and
    never log it (it may contain personal data).
    """

    subject: str
    email: str | None = None
    roles: list[str] = field(default_factory=list)
    mfa: bool = False
    org_id: str | None = None
    claims: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.roles = normalize_roles(self.roles)

    def has_role(self, *roles: str) -> bool:
        """True when the principal holds at least one of ``roles``."""
        return any(role in self.roles for role in roles)

    @property
    def is_professional(self) -> bool:
        """True for clinician/admin principals (MFA-gated by policy)."""
        return self.has_role(*PROFESSIONAL_ROLES)
