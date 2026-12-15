"""Patient consent grants: scoped, expiring, revocable sharing (PRD 6)."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.enums import CONSENT_SCOPES, ConsentScope
from app.domain.models import ConsentGrant, Identity
from app.errors import ApiError
from app.services.audit import record_audit


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:  # SQLite returns naive datetimes; stored as UTC.
        return value.replace(tzinfo=UTC)
    return value


def _scope_value(scope: str | ConsentScope) -> str:
    return scope.value if isinstance(scope, ConsentScope) else str(scope)


def normalize_scopes(scopes: Iterable[str | ConsentScope]) -> list[str]:
    values = sorted({_scope_value(scope) for scope in scopes})
    if not values:
        raise ApiError(422, "invalid_scope", "At least one consent scope is required.")
    invalid = [value for value in values if value not in CONSENT_SCOPES]
    if invalid:
        raise ApiError(
            422, "invalid_scope", f"Unknown consent scope(s): {', '.join(invalid)}."
        )
    return values


def create_consent(
    session: Session,
    grantor: Identity,
    grantee_id: str,
    patient_scope: str,
    scopes: Iterable[str | ConsentScope],
    expires_at: datetime | None = None,
    request_id: str | None = None,
) -> ConsentGrant:
    normalized = normalize_scopes(scopes)
    if not patient_scope:
        raise ApiError(422, "invalid_patient_scope", "patient_scope is required.")
    expires_at = _aware(expires_at)
    if expires_at is not None and expires_at <= _now():
        raise ApiError(422, "invalid_expiry", "Consent expiry must be in the future.")

    grantee = session.get(Identity, grantee_id)
    if grantee is None or grantee.deleted_at is not None:
        raise ApiError(404, "grantee_not_found", "Grantee identity not found.")

    grant = ConsentGrant(
        grantor_identity_id=grantor.id,
        grantee_identity_id=grantee_id,
        patient_scope=patient_scope,
        scopes=normalized,
        expires_at=expires_at,
    )
    session.add(grant)
    session.flush()
    record_audit(
        session,
        grantor.id,
        "consent.created",
        "consent_grant",
        grant.id,
        request_id=request_id,
        metadata={"grantee_id": grantee_id, "scopes": normalized},
    )
    return grant


def revoke_consent(
    session: Session,
    grant: ConsentGrant,
    actor_id: str,
    request_id: str | None = None,
) -> ConsentGrant:
    """Only the grantor may revoke. Idempotent: re-revoking is a no-op."""
    if grant.grantor_identity_id != actor_id:
        raise ApiError(
            403, "consent_revoke_forbidden", "Only the grantor can revoke consent."
        )
    if grant.revoked_at is None:
        grant.revoked_at = _now()
        session.flush()
        record_audit(
            session,
            actor_id,
            "consent.revoked",
            "consent_grant",
            grant.id,
            request_id=request_id,
        )
    return grant


def _grant_is_live(grant: ConsentGrant, now: datetime) -> bool:
    if grant.revoked_at is not None:
        return False
    expires_at = _aware(grant.expires_at)
    return expires_at is None or expires_at > now


def has_consent(
    session: Session,
    grantor_id: str,
    grantee_id: str,
    patient_scope: str,
    scope: str | ConsentScope,
) -> bool:
    """True if a live grant covers ``scope``. The owner always has access
    to their own scope (grantor == grantee)."""
    if grantor_id == grantee_id:
        return True
    wanted = _scope_value(scope)
    if wanted not in CONSENT_SCOPES:
        return False
    grants = session.scalars(
        select(ConsentGrant).where(
            ConsentGrant.grantor_identity_id == grantor_id,
            ConsentGrant.grantee_identity_id == grantee_id,
            ConsentGrant.patient_scope == patient_scope,
            ConsentGrant.revoked_at.is_(None),
        )
    )
    now = _now()
    return any(
        _grant_is_live(grant, now) and wanted in (grant.scopes or [])
        for grant in grants
    )


def live_grants_for_grantee(
    session: Session, grantee_id: str, scope: str | ConsentScope
) -> list[ConsentGrant]:
    """All live grants to ``grantee_id`` covering ``scope`` (sync reads)."""
    wanted = _scope_value(scope)
    grants = session.scalars(
        select(ConsentGrant).where(
            ConsentGrant.grantee_identity_id == grantee_id,
            ConsentGrant.revoked_at.is_(None),
        )
    )
    now = _now()
    return [
        grant
        for grant in grants
        if _grant_is_live(grant, now) and wanted in (grant.scopes or [])
    ]
