"""Repository queries. Flush-only: callers own the transaction/commit."""

from __future__ import annotations

import hashlib
import uuid
from datetime import UTC, datetime
from typing import TYPE_CHECKING

from sqlalchemy import or_, select, text
from sqlalchemy.orm import Session

from app.domain.enums import Role
from app.domain.models import (
    Identity,
    Membership,
    ModelVersion,
    ProfessionalProfile,
    ReferenceVersion,
)
from app.errors import ApiError

if TYPE_CHECKING:  # pragma: no cover - typing only, avoids import cycles
    from app.auth.principal import AuthPrincipal

# Highest-privilege role wins when a principal carries several roles.
_ROLE_PRIORITY: tuple[str, ...] = (
    Role.ADMIN.value,
    Role.CLINICIAN.value,
    Role.PATIENT.value,
    Role.GUEST.value,
)


def _primary_role(roles: object) -> str | None:
    if not isinstance(roles, (list, tuple, set, frozenset)):
        return None
    if not roles:
        return None
    values = {str(getattr(role, "value", role)) for role in roles}
    for candidate in _ROLE_PRIORITY:
        if candidate in values:
            return candidate
    return None


def deleted_subject_marker(subject: str) -> str:
    """Tombstone stored in ``oidc_subject`` after account deletion.

    A hash (not the raw subject, not the row id) so the deleted account can
    be recognised -- and rejected -- if the same OIDC subject ever logs in
    again, without retaining the original identifier.
    """
    digest = hashlib.sha256(subject.encode("utf-8")).hexdigest()
    return f"deleted:{digest}"


def set_rls_setting(session: Session, name: str, value: str) -> None:
    """Transaction-local ``set_config`` for RLS policies (Postgres only).

    Used for the bootstrap lookups that happen before ``app.identity_id``
    is known: identity-by-subject and refresh-token-by-hash. The ``true``
    flag scopes the setting to the current transaction, so it cannot leak
    across pooled (PgBouncer/Neon pooler) connections.
    """
    bind = session.get_bind()
    if bind is None or bind.dialect.name != "postgresql":
        return
    session.execute(
        text("SELECT set_config(:name, :value, true)"),
        {"name": name, "value": value},
    )


def get_identity_by_subject(session: Session, subject: str) -> Identity | None:
    return session.scalar(
        select(Identity).where(Identity.oidc_subject == subject)
    )


def get_identity(session: Session, identity_id: str) -> Identity | None:
    return session.get(Identity, identity_id)


def get_or_create_identity(session: Session, principal: AuthPrincipal) -> Identity:
    """Resolve the local identity for an authenticated OIDC principal.

    Syncs email / role / MFA flag from the token on every login. A deleted
    (anonymized) account is rejected with 403 ``account_deleted`` and is
    never silently resurrected.
    """
    # RLS bootstrap: the identities policy allows reading/inserting the row
    # whose oidc_subject matches this transaction-local setting, before
    # app.identity_id exists.
    set_rls_setting(session, "app.oidc_subject", principal.subject)
    identity = get_identity_by_subject(session, principal.subject)
    if identity is None:
        tombstone = get_identity_by_subject(
            session, deleted_subject_marker(principal.subject)
        )
        if tombstone is not None:
            raise ApiError(403, "account_deleted", "This account has been deleted.")
    role = _primary_role(getattr(principal, "roles", None))
    claims = getattr(principal, "claims", None) or {}
    display_name = claims.get("name") if isinstance(claims, dict) else None

    if identity is None:
        # Assign the id up front so the RLS identity context is set before
        # the INSERT/any flush (identities policies require it).
        identity = Identity(
            id=str(uuid.uuid4()),
            oidc_subject=principal.subject,
            email=getattr(principal, "email", None),
            display_name=display_name,
            role=role or Role.PATIENT.value,
            mfa_enabled=bool(getattr(principal, "mfa", False)),
        )
        set_rls_setting(session, "app.identity_id", identity.id)
        session.add(identity)
        session.flush()
        return identity

    if identity.deleted_at is not None:
        raise ApiError(403, "account_deleted", "This account has been deleted.")

    # RLS: identities_update requires id = current_setting('app.identity_id').
    # Set it before mutating or flushing, or the UPDATE matches 0 rows on
    # Neon and SQLAlchemy raises StaleDataError (500).
    set_rls_setting(session, "app.identity_id", identity.id)

    email = getattr(principal, "email", None)
    if email:
        identity.email = email
    if role:
        identity.role = role
    identity.mfa_enabled = bool(getattr(principal, "mfa", False))
    if display_name:
        identity.display_name = display_name
    session.flush()
    return identity


def get_professional_profile(
    session: Session, identity_id: str
) -> ProfessionalProfile | None:
    return session.scalar(
        select(ProfessionalProfile).where(
            ProfessionalProfile.identity_id == identity_id
        )
    )


def latest_model_version(
    session: Session, model_id: str | None = None
) -> ModelVersion | None:
    """Newest servable model version (optionally for one ``model_id``).

    Revoked, superseded and draft releases are never served, and neither is
    a release rolled out to 0%. Revoking the newest release therefore
    falls back to the newest still-approved release (PRD rollback rule);
    if none is approved the manifest endpoint refuses with 404.
    """
    stmt = select(ModelVersion).where(
        ModelVersion.revoked.is_(False),
        ModelVersion.status.in_(("staged", "released")),
        ModelVersion.rollout_percent > 0,
    )
    if model_id:
        stmt = stmt.where(ModelVersion.model_id == model_id)
    stmt = stmt.order_by(
        ModelVersion.signed_at.desc().nulls_last(),
        ModelVersion.created_at.desc(),
    ).limit(1)
    return session.scalar(stmt)


def latest_reference_version(
    session: Session,
    pack_id: str | None = None,
    locale: str | None = None,
) -> ReferenceVersion | None:
    """Newest non-revoked, unexpired reference pack version."""
    now = datetime.now(UTC)
    stmt = select(ReferenceVersion).where(
        ReferenceVersion.revoked.is_(False),
        or_(
            ReferenceVersion.expires_at.is_(None),
            ReferenceVersion.expires_at > now,
        ),
    )
    if pack_id:
        stmt = stmt.where(ReferenceVersion.pack_id == pack_id)
    if locale:
        stmt = stmt.where(ReferenceVersion.locale == locale)
    stmt = stmt.order_by(ReferenceVersion.created_at.desc()).limit(1)
    return session.scalar(stmt)


def list_memberships(session: Session, identity_id: str) -> list[Membership]:
    return list(
        session.scalars(
            select(Membership)
            .where(Membership.identity_id == identity_id)
            .order_by(Membership.created_at.asc())
        )
    )
