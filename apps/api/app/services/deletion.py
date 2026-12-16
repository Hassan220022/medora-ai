"""Account deletion (PRD 6): revoke, tombstone, anonymize, audit.

Remote deletion cannot erase information already exported or sitting on an
offline device; tombstones in the sync log make connected devices remove
their copies on next sync. Document object bytes in R2 are purged by a
separate storage job keyed on tombstoned ``document_metadata`` rows --
``storage_key`` is retained (opaque, no PHI) precisely so that job can
find and delete the objects.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime

from sqlalchemy import func, or_, select, text, update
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
from app.repositories.repositories import deleted_subject_marker, set_rls_setting
from app.services.audit import record_audit


_DELETION_RLS_IDENTITY = "app.identity_id"


def _now() -> datetime:
    return datetime.now(UTC)


def _is_postgres(session: Session) -> bool:
    bind = session.get_bind()
    return bind is not None and bind.dialect.name == "postgresql"


@contextmanager
def _subject_rls_context(session: Session, identity_id: str) -> Iterator[None]:
    """Bind the transaction-local RLS identity to the deletion subject.

    Admin requests carry the admin's identity, but consent/record/document/
    sync-log policies are owner-scoped, so an admin-context deletion selects
    0 rows, updates 0 rows, and fails sync-log inserts. Set ``app.identity_id``
    to the subject for the deletion work, verify the setting on Postgres, and
    restore the caller's value afterwards so subsequent admin audit writes
    keep the admin RLS context.
    """
    previous: str | None = None
    if _is_postgres(session):
        previous = session.execute(
            text("SELECT current_setting('app.identity_id', true)")
        ).scalar()
    set_rls_setting(session, _DELETION_RLS_IDENTITY, identity_id)
    if _is_postgres(session):
        current = session.execute(
            text("SELECT current_setting('app.identity_id', true)")
        ).scalar()
        if current != identity_id:
            raise ApiError(
                500,
                "deletion_incomplete",
                "Deletion could not bind the subject RLS context.",
            )
    try:
        yield
    finally:
        if _is_postgres(session):
            set_rls_setting(session, _DELETION_RLS_IDENTITY, previous or "")


def _require_rowcount(result, expected: int, operation: str) -> None:
    """Fail the transaction when an RLS-scoped mutation touched wrong rows."""
    updated = getattr(result, "rowcount", None)
    if updated != expected:
        raise ApiError(
            500,
            "deletion_incomplete",
            f"Deletion could not {operation}: expected {expected} row(s), "
            f"updated {updated if updated is not None else 'unknown'}.",
        )


def _count(session: Session, model, *filters) -> int:
    return int(
        session.scalar(
            select(func.count()).select_from(model).where(*filters)
        )
        or 0
    )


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
    with _subject_rls_context(session, identity.id):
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
    consent_filters = (
        or_(
            ConsentGrant.grantor_identity_id == identity.id,
            ConsentGrant.grantee_identity_id == identity.id,
        ),
        ConsentGrant.revoked_at.is_(None),
    )
    expected_consents = _count(session, ConsentGrant, *consent_filters)
    result = session.execute(
        update(ConsentGrant)
        .where(*consent_filters)
        .values(revoked_at=now)
        .execution_options(synchronize_session=False)
    )
    _require_rowcount(result, expected_consents, "revoke consent grants")

    # Revoke all refresh-token families and cancel entitlements.
    family_filters = (RefreshTokenFamily.identity_id == identity.id,)
    expected_families = _count(session, RefreshTokenFamily, *family_filters)
    result = session.execute(
        update(RefreshTokenFamily)
        .where(*family_filters)
        .values(revoked=True)
        .execution_options(synchronize_session=False)
    )
    _require_rowcount(
        result, expected_families, "revoke refresh-token families"
    )

    entitlement_filters = (Entitlement.identity_id == identity.id,)
    expected_entitlements = _count(session, Entitlement, *entitlement_filters)
    result = session.execute(
        update(Entitlement)
        .where(*entitlement_filters)
        .values(status="cancelled")
        .execution_options(synchronize_session=False)
    )
    _require_rowcount(result, expected_entitlements, "cancel entitlements")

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
        next_version = int(record.version or 0) + 1
        result = session.execute(
            update(PatientRecord)
            .where(
                PatientRecord.id == record.id,
                PatientRecord.owner_identity_id == identity.id,
                PatientRecord.tombstone.is_(False),
            )
            .values(payload={}, tombstone=True, version=next_version)
            .execution_options(synchronize_session=False)
        )
        _require_rowcount(result, 1, "tombstone patient record")
        session.add(
            SyncChangeLog(
                owner_identity_id=identity.id,
                patient_scope=record.patient_scope,
                entity=record.entity_type,
                entity_id=record.id,
                version=next_version,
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
        next_version = int(document.version or 0) + 1
        result = session.execute(
            update(DocumentMetadata)
            .where(
                DocumentMetadata.id == document.id,
                DocumentMetadata.owner_identity_id == identity.id,
                DocumentMetadata.tombstone.is_(False),
            )
            .values(tombstone=True, version=next_version)
            .execution_options(synchronize_session=False)
        )
        _require_rowcount(result, 1, "tombstone document")

    # Professional profile: revoke if it conferred (or sought) authority.
    # Deletion bypasses the review state machine (pending -> revoked is not
    # a reviewer transition) but still writes a verification event.
    profile = session.scalar(
        select(ProfessionalProfile).where(
            ProfessionalProfile.identity_id == identity.id
        )
    )
    if profile is not None:
        new_status = profile.status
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
            new_status = VerificationStatus.REVOKED.value
        result = session.execute(
            update(ProfessionalProfile)
            .where(
                ProfessionalProfile.id == profile.id,
                ProfessionalProfile.identity_id == identity.id,
            )
            .values(
                status=new_status,
                license_number_hash=None,
                license_number_masked=None,
                offline_authorization_expires_at=now,
            )
            .execution_options(synchronize_session=False)
        )
        _require_rowcount(result, 1, "anonymize professional profile")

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
    # (get_or_create_identity also rejects deleted_at rows). The RLS
    # identity context was bound to this subject by the caller (or by
    # delete_account's current_identity), so the UPDATE matches exactly 1.
    tombstoned_subject = deleted_subject_marker(identity.oidc_subject)
    result = session.execute(
        update(Identity)
        .where(Identity.id == identity.id)
        .values(
            email=None,
            display_name=None,
            oidc_subject=tombstoned_subject,
            role=Role.PATIENT.value,
            mfa_enabled=False,
            deleted_at=now,
        )
        .execution_options(synchronize_session=False)
    )
    _require_rowcount(result, 1, "anonymize identity")
    # Keep the ORM instance consistent with the row just written.
    session.expire(identity)

    request.status = DeletionStatus.COMPLETED.value
    request.completed_at = now
    session.flush()

    # Post-condition: nothing of the subject remains visible/active under
    # the subject RLS context after the flush.
    remaining = (
        _count(
            session,
            PatientRecord,
            PatientRecord.owner_identity_id == identity.id,
            PatientRecord.tombstone.is_(False),
        )
        + _count(
            session,
            DocumentMetadata,
            DocumentMetadata.owner_identity_id == identity.id,
            DocumentMetadata.tombstone.is_(False),
        )
        + _count(session, ConsentGrant, *consent_filters)
    )
    if remaining:
        raise ApiError(
            500,
            "deletion_incomplete",
            "Account deletion left subject data behind.",
        )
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
    """Execute a non-account deletion scope (connected data / documents).

    Caller must hold the subject RLS context (see _subject_rls_context).
    Every mutation asserts its affected rowcount so an RLS mismatch cannot
    silently delete nothing.
    """
    now = _now()
    if scope == DeletionScope.VERIFICATION_DOCUMENTS.value:
        profile = session.scalar(
            select(ProfessionalProfile).where(
                ProfessionalProfile.identity_id == identity.id
            )
        )
        if profile is not None:
            result = session.execute(
                update(ProfessionalProfile)
                .where(
                    ProfessionalProfile.id == profile.id,
                    ProfessionalProfile.identity_id == identity.id,
                )
                .values(
                    license_number_hash=None,
                    license_number_masked=None,
                    register_name=None,
                )
                .execution_options(synchronize_session=False)
            )
            _require_rowcount(result, 1, "clear verification profile")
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
                next_version = int(document.version or 0) + 1
                result = session.execute(
                    update(DocumentMetadata)
                    .where(
                        DocumentMetadata.id == document.id,
                        DocumentMetadata.owner_identity_id == identity.id,
                        DocumentMetadata.tombstone.is_(False),
                    )
                    .values(tombstone=True, version=next_version)
                    .execution_options(synchronize_session=False)
                )
                _require_rowcount(
                    result, 1, "tombstone verification document"
                )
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
        next_version = int(record.version or 0) + 1
        result = session.execute(
            update(PatientRecord)
            .where(
                PatientRecord.id == record.id,
                PatientRecord.owner_identity_id == identity.id,
                PatientRecord.tombstone.is_(False),
            )
            .values(payload={}, tombstone=True, version=next_version)
            .execution_options(synchronize_session=False)
        )
        _require_rowcount(result, 1, "tombstone patient record")
        session.add(
            SyncChangeLog(
                owner_identity_id=identity.id,
                patient_scope=record.patient_scope,
                entity=record.entity_type,
                entity_id=record.id,
                version=next_version,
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
        next_version = int(document.version or 0) + 1
        result = session.execute(
            update(DocumentMetadata)
            .where(
                DocumentMetadata.id == document.id,
                DocumentMetadata.owner_identity_id == identity.id,
                DocumentMetadata.tombstone.is_(False),
            )
            .values(tombstone=True, version=next_version)
            .execution_options(synchronize_session=False)
        )
        _require_rowcount(result, 1, "tombstone document")
    consent_filters = (
        or_(
            ConsentGrant.grantor_identity_id == identity.id,
            ConsentGrant.grantee_identity_id == identity.id,
        ),
        ConsentGrant.revoked_at.is_(None),
    )
    expected_consents = _count(session, ConsentGrant, *consent_filters)
    result = session.execute(
        update(ConsentGrant)
        .where(*consent_filters)
        .values(revoked_at=now)
        .execution_options(synchronize_session=False)
    )
    _require_rowcount(result, expected_consents, "revoke consent grants")
    session.flush()

    remaining = (
        _count(
            session,
            PatientRecord,
            PatientRecord.owner_identity_id == identity.id,
            PatientRecord.tombstone.is_(False),
        )
        + _count(
            session,
            DocumentMetadata,
            DocumentMetadata.owner_identity_id == identity.id,
            DocumentMetadata.tombstone.is_(False),
        )
        + _count(session, ConsentGrant, *consent_filters)
    )
    if remaining:
        raise ApiError(
            500,
            "deletion_incomplete",
            "Scoped deletion left subject data behind.",
        )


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
    until released via ``start``. Completion executes inside the *subject's*
    RLS context (not the admin's) with rowcount assertions, then restores
    the admin context. Caller writes the admin audit event and commits.
    """
    allowed = DELETION_TRANSITIONS.get(request.status, frozenset())
    if action not in allowed:
        raise ApiError(
            409,
            "invalid_state_transition",
            f"Cannot {action} a deletion request with status "
            f'"{request.status}".',
        )
    if action == "complete":
        with _subject_rls_context(session, request.identity_id):
            request.note = note
            request.handled_by_identity_id = actor_id
            identity = session.get(Identity, request.identity_id)
            if identity is None:
                raise ApiError(404, "identity_not_found", "Subject not found.")
            if request.scope == DeletionScope.ACCOUNT.value:
                if identity.deleted_at is None:
                    _execute_account_deletion(
                        session, identity, request, request_id
                    )
                else:
                    request.status = DeletionStatus.COMPLETED.value
                    request.completed_at = _now()
            else:
                _complete_scoped_deletion(session, identity, request.scope)
                request.status = DeletionStatus.COMPLETED.value
                request.completed_at = _now()
            session.flush()
        return request
    request.note = note
    request.handled_by_identity_id = actor_id
    request.status = _DELETION_RESULT[action]
    if action == "reject":
        request.completed_at = None
    session.flush()
    return request
