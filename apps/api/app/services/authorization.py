"""Server-side authorization checks (PRD 6): organization, patient grants,
action and scope are checked per request, never only hidden in the UI."""

from __future__ import annotations

from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.enums import ConsentScope
from app.domain.models import Identity, Membership
from app.errors import ApiError
from app.services.consent import has_consent


def require_org_member(
    session: Session,
    identity_id: str,
    org_id: str,
    roles: Iterable[str] | None = None,
) -> Membership:
    """Return the membership or raise 403 ``org_access_denied``."""
    membership = session.scalar(
        select(Membership).where(
            Membership.organization_id == org_id,
            Membership.identity_id == identity_id,
        )
    )
    if membership is None:
        raise ApiError(
            403, "org_access_denied", "Not a member of this organization."
        )
    if roles is not None:
        allowed = {str(getattr(role, "value", role)) for role in roles}
        if membership.role not in allowed:
            raise ApiError(
                403,
                "org_access_denied",
                "Organization role does not permit this action.",
            )
    return membership


def require_patient_access(
    session: Session,
    identity: Identity,
    owner_id: str,
    patient_scope: str,
    scope: str | ConsentScope,
) -> None:
    """Owner always passes; anyone else needs a live consent grant.

    Admins get NO blanket patient-data access: the admin role exists for
    professional verification, and break-glass record access would need its
    own audited governance path. This also prevents patient-ID swapping --
    the owner/scope pair is authorized, not just the caller's role.
    """
    if identity.id == owner_id:
        return
    if has_consent(session, owner_id, identity.id, patient_scope, scope):
        return
    raise ApiError(
        403,
        "patient_access_denied",
        "No consent grant covers this patient scope and action.",
    )
