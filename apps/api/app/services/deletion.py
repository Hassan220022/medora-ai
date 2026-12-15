"""Account deletion (PRD 6): revoke, tombstone, anonymize, audit.

Remote deletion cannot erase information already exported or sitting on an
offline device; tombstones in the sync log make connected devices remove
their copies on next sync. Document object bytes in R2 are purged by a
separate storage job keyed on tombstoned ``document_metadata`` rows --
``storage_key`` is retained (opaque, no PHI) precisely so that job can
find and delete the objects.
"""

from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import or_, select, update
from sqlalchemy.orm import Session

from app.domain.enums import (
    DeletionScope,
    DeletionStatus,
    Role,
    VerificationStatus,
)
from app.domain.models import (
    ConsentGrant,
    DeletionRequest,
    DocumentMetadata,
    Entitlement,
    Identity,
    PatientRecord,
    ProfessionalProfile,
    RefreshTokenFamily,
    SyncChangeLog,
    VerificationEvent,
)
from app.errors import ApiError
from app.repositories.repositories import deleted_subject_marker
from app.services.audit import record_audit


def _now() -> datetime:
    return datetime.now(UTC)


def delete_account(
    session: Session,
    identity: Identity,
    request_id: str | None = None,
) -> DeletionRequest:
    """Delete/anonymize an account. Idempotent for an already-deleted
    identity: returns the existing completed request."""
    now = _now()

    if identity.deleted_at is not None:
        existing = session.scalar(
            select(DeletionRequest)
            .where(DeletionRequest.identity_id == identity.id)
            .order_by(DeletionRequest.created_at.desc())
            .limit(1)
        )
        if existing is not None:
            return existing

    request = DeletionRequest(
        identity_id=identity.id,
        scope=DeletionScope.ACCOUNT.value,
        status=DeletionStatus.PENDING.value,
        requested_at=now,
    )
    session.add(request)
    session.flush()
    return _execute_account_deletion(session, identity, request, request_id)


def _execute_account_deletion(
    session: Session,
    identity: Identity,
    request: DeletionRequest,
    request_id: str | None = None,
) -> DeletionRequest:
    """Revoke/tombstone/anonymize for ``identity``, completing ``request``.

    Shared by self-service DELETE /account and the admin deletion queue so
    both paths produce identical effects and audit. Caller commits.
    """
    now = _now()

    # Revoke every consent grant in both directions.
    session.execute(
        update(ConsentGrant)
        .where(
            or_(
                ConsentGrant.grantor_identity_id == identity.id,
                ConsentGrant.grantee_identity_id == identity.id,
            ),
            ConsentGrant.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )

    # Revoke all refresh-token families and cancel entitlements.
    session.execute(
        update(RefreshTokenFamily)
        .where(RefreshTokenFamily.identity_id == identity.id)
        .values(revoked=True)
    )
    session.execute(
        update(Entitlement)
        .where(Entitlement.identity_id == identity.id)
        .values(status="cancelled")
    )

    # Tombstone patient records, purge payloads, and log sync tombstones so
    # connected devices delete their local copies.
    records = list(
        session.scalars(
            select(PatientRecord).where(
                PatientRecord.owner_identity_id == identity.id,
                PatientRecord.tombstone.is_(False),
            )
        )
    )
    for record in records:
        record.payload = {}
        record.tombstone = True
        record.version = int(record.version or 0) + 1
        session.add(
            SyncChangeLog(
                owner_identity_id=identity.id,
                patient_scope=record.patient_scope,
                entity=record.entity_type,
                entity_id=record.id,
                version=record.version,
                tombstone=True,
                payload=None,
            )
        )

    documents = list(
        session.scalars(
            select(DocumentMetadata).where(
                DocumentMetadata.owner_identity_id == identity.id,
                DocumentMetadata.tombstone.is_(False),
            )
        )
    )
    for document in documents:
        document.tombstone = True
        document.version = int(document.version or 0) + 1

    # Professional profile: revoke if it conferred (or sought) authority.
    # Deletion bypasses the review state machine (pending -> revoked is not
    # a reviewer transition) but still writes a verification event.
    profile = session.scalar(
        select(ProfessionalProfile).where(
            ProfessionalProfile.identity_id == identity.id
        )
    )
    if profile is not None:
        if profile.status in (
            VerificationStatus.VERIFIED.value,
            VerificationStatus.PENDING.value,
        ):
            session.add(
                VerificationEvent(
                    profile_id=profile.id,
                    from_status=profile.status,
                    to_status=VerificationStatus.REVOKED.value,
                    actor_identity_id=identity.id,
                    reason="account_deleted",
                )
            )
            profile.status = VerificationStatus.REVOKED.value
        profile.license_number_hash = None
        profile.license_number_masked = None
        profile.offline_authorization_expires_at = now

    # Audit before anonymizing the actor row (actor id itself is retained
    # as an opaque UUID for the audit trail).
    record_audit(
        session,
        identity.id,
        "account.deleted",
        "identity",
        identity.id,
        request_id=request_id,
        metadata={
            "records_tombstoned": len(records),
            "documents_tombstoned": len(documents),
        },
    )

    # Anonymize the identity; the subject can never log in again
    # (get_or_create_identity also rejects deleted_at rows).
    identity.email = None
    identity.display_name = None
    # Hashed tombstone: recognisable on re-login (403 account_deleted)
    # without retaining the raw subject. See repositories.deleted_subject_marker.
    identity.oidc_subject = deleted_subject_marker(identity.oidc_subject)
    identity.role = Role.PATIENT.value
    identity.mfa_enabled = False
    identity.deleted_at = now

    request.status = DeletionStatus.COMPLETED.value
    request.completed_at = now
    session.flush()
    return request


#: Admin deletion-queue transitions (mirrors apps/admin deletion-state.ts).
#: legal_hold -> start releases the hold; completed/rejected are terminal.
DELETION_TRANSITIONS: dict[str, frozenset[str]] = {
    DeletionStatus.PENDING.value: frozenset({"start", "reject", "legal_hold"}),
    DeletionStatus.IN_PROGRESS.value: frozenset(
        {"complete", "reject", "legal_hold"}
    ),
    DeletionStatus.LEGAL_HOLD.value: frozenset({"start"}),
    DeletionStatus.COMPLETED.value: frozenset(),
    DeletionStatus.REJECTED.value: frozenset(),
    # Legacy failure rows re-enter the queue as pending work.
    DeletionStatus.FAILED.value: frozenset({"start", "reject", "legal_hold"}),
}

_DELETION_RESULT: dict[str, str] = {
    "start": DeletionStatus.IN_PROGRESS.value,
    "complete": DeletionStatus.COMPLETED.value,
    "reject": DeletionStatus.REJECTED.value,
    "legal_hold": DeletionStatus.LEGAL_HOLD.value,
}

_VERIFICATION_DOC_KINDS = ("license", "credential", "verification")


def _complete_scoped_deletion(
    session: Session, identity: Identity, scope: str
) -> None:
    """Execute a non-account deletion scope (connected data / documents)."""
    now = _now()
    if scope == DeletionScope.VERIFICATION_DOCUMENTS.value:
        profile = session.scalar(
            select(ProfessionalProfile).where(
                ProfessionalProfile.identity_id == identity.id
            )
        )
        if profile is not None:
            profile.license_number_hash = None
            profile.license_number_masked = None
            profile.register_name = None
        documents = list(
            session.scalars(
                select(DocumentMetadata).where(
                    DocumentMetadata.owner_identity_id == identity.id,
                    DocumentMetadata.tombstone.is_(False),
                )
            )
        )
        for document in documents:
            if any(kind in document.kind for kind in _VERIFICATION_DOC_KINDS):
                document.tombstone = True
                document.version = int(document.version or 0) + 1
        session.flush()
        return
    # connected_data: tombstone synced records/documents, keep the account.
    records = list(
        session.scalars(
            select(PatientRecord).where(
                PatientRecord.owner_identity_id == identity.id,
                PatientRecord.tombstone.is_(False),
            )
        )
    )
    for record in records:
        record.payload = {}
        record.tombstone = True
        record.version = int(record.version or 0) + 1
        session.add(
            SyncChangeLog(
                owner_identity_id=identity.id,
                patient_scope=record.patient_scope,
                entity=record.entity_type,
                entity_id=record.id,
                version=record.version,
                tombstone=True,
                payload=None,
            )
        )
    documents = list(
        session.scalars(
            select(DocumentMetadata).where(
                DocumentMetadata.owner_identity_id == identity.id,
                DocumentMetadata.tombstone.is_(False),
            )
        )
    )
    for document in documents:
        document.tombstone = True
        document.version = int(document.version or 0) + 1
    session.execute(
        update(ConsentGrant)
        .where(
            or_(
                ConsentGrant.grantor_identity_id == identity.id,
                ConsentGrant.grantee_identity_id == identity.id,
            ),
            ConsentGrant.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )
    session.flush()


def act_on_deletion_request(
    session: Session,
    request: DeletionRequest,
    action: str,
    actor_id: str,
    note: str,
    request_id: str | None = None,
) -> DeletionRequest:
    """Drive one admin deletion-queue action through its state machine.

    ``complete`` on an account-scope request runs the full account
    deletion (revoke/tombstone/anonymize) against this same request row;
    other scopes tombstone only their slice. Legal hold blocks completion
    until released via ``start``. Caller writes the admin audit event and
    commits.
    """
    allowed = DELETION_TRANSITIONS.get(request.status, frozenset())
    if action not in allowed:
        raise ApiError(
            409,
            "invalid_state_transition",
            f"Cannot {action} a deletion request with status "
            f'"{request.status}".',
        )
    request.note = note
    request.handled_by_identity_id = actor_id
    if action == "complete":
        identity = session.get(Identity, request.identity_id)
        if identity is None:
            raise ApiError(404, "identity_not_found", "Subject not found.")
        if request.scope == DeletionScope.ACCOUNT.value:
            if identity.deleted_at is None:
                _execute_account_deletion(session, identity, request, request_id)
            else:
                request.status = DeletionStatus.COMPLETED.value
                request.completed_at = _now()
        else:
            _complete_scoped_deletion(session, identity, request.scope)
            request.status = DeletionStatus.COMPLETED.value
            request.completed_at = _now()
    else:
        request.status = _DELETION_RESULT[action]
        if action == "reject":
            request.completed_at = None
    session.flush()
    return request
