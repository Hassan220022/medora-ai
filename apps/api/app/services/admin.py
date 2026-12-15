"""Admin console service: payload builders + release-management operations.

Every payload here matches the Zod schemas in ``apps/admin/src/lib/types.ts``
exactly (camelCase, optional fields omitted rather than null). Admin data is
minimal metadata only: no patient records, no PHI, register numbers masked,
emails and OIDC subjects never exposed.

Routes (``app/api/admin_routes.py``) own auth (admin role + MFA), the
transaction, idempotency replay/store, and the audit event for each
mutation; this module owns shapes and state rules.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.domain.enums import (
    DeletionScope,
    DeletionStatus,
    ModelReleaseStatus,
    OrganizationStatus,
    ReferencePackStatus,
    VerificationStatus,
)
from app.domain.models import (
    AuditEvent,
    DeletionRequest,
    DocumentMetadata,
    Entitlement,
    Identity,
    Membership,
    ModelVersion,
    Organization,
    ProfessionalProfile,
    ReferenceVersion,
)
from app.errors import ApiError
from app.services.manifest import model_manifest_payload
from app.services.verification import effective_status

_SHA256_RE = re.compile(r"^[a-f0-9]{64}$", re.IGNORECASE)
_FEATURES = {"text", "vision", "audio", "tool_calling"}
_VERIFICATION_DOC_KINDS = ("license", "credential", "verification")
_MIME_EXT = {
    "application/pdf": "pdf",
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
}


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:  # SQLite naive datetimes are stored as UTC.
        return value.replace(tzinfo=UTC)
    return value


def iso(value: datetime | None) -> str | None:
    aware = _aware(value)
    if aware is None:
        return None
    return aware.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _put(payload: dict[str, Any], key: str, value: Any) -> None:
    """Set an optional contract field only when it has a real value."""
    if value is not None and value != "":
        payload[key] = value


# --------------------------------------------------------------------------- #
# Verifications
# --------------------------------------------------------------------------- #
def verification_payload(
    session: Session,
    profile: ProfessionalProfile,
    identity: Identity | None = None,
) -> dict[str, Any]:
    if identity is None:
        identity = session.get(Identity, profile.identity_id)
    documents = list(
        session.scalars(
            select(DocumentMetadata)
            .where(
                DocumentMetadata.owner_identity_id == profile.identity_id,
                DocumentMetadata.tombstone.is_(False),
            )
            .order_by(DocumentMetadata.created_at.asc())
        )
    )
    doc_payloads = [
        {
            "id": doc.id,
            "kind": doc.kind,
            # Opaque generated name: original file names may contain PHI and
            # are never stored server-side.
            "fileName": f"{doc.kind}-{doc.id[:8]}.{_MIME_EXT.get(doc.mime_type, 'bin')}",
            "sha256": doc.sha256,
            "uploadedAt": iso(doc.created_at),
            "sizeBytes": max(0, int(doc.byte_size or 0)),
        }
        for doc in documents
        if any(kind in doc.kind for kind in _VERIFICATION_DOC_KINDS)
    ]
    payload: dict[str, Any] = {
        "id": profile.id,
        "subjectId": profile.identity_id,
        "displayName": (identity.display_name if identity else None)
        or "Unnamed professional",
        "profession": profile.profession or profile.specialty or "Healthcare professional",
        "jurisdiction": profile.jurisdiction or "unknown",
        "status": effective_status(profile),
        "submittedAt": iso(profile.submitted_at or profile.created_at),
        "documents": doc_payloads,
    }
    _put(payload, "registerName", profile.register_name)
    _put(payload, "registerNumberMasked", profile.license_number_masked)
    _put(payload, "reviewedAt", iso(profile.reviewed_at))
    _put(payload, "reviewedBy", profile.reviewer_identity_id)
    _put(payload, "expiresAt", iso(profile.expires_at))
    _put(payload, "decisionReason", profile.decision_reason)
    return payload


def list_verification_profiles(session: Session) -> list[ProfessionalProfile]:
    """Review queue: pending first, then most recently submitted."""
    pending_first = (
        ProfessionalProfile.status != VerificationStatus.PENDING.value
    )
    return list(
        session.scalars(
            select(ProfessionalProfile)
            .where(
                ProfessionalProfile.status
                != VerificationStatus.NOT_SUBMITTED.value
            )
            .order_by(
                pending_first.asc(),
                ProfessionalProfile.submitted_at.desc().nulls_last(),
                ProfessionalProfile.created_at.desc(),
            )
        )
    )


def get_verification_profile(
    session: Session, verification_id: str
) -> ProfessionalProfile | None:
    """Resolve by profile id, falling back to identity id (the pre-existing
    ``/professionals/{identity_id}/review`` seam used identity ids)."""
    profile = session.get(ProfessionalProfile, verification_id)
    if profile is not None:
        return profile
    return session.scalar(
        select(ProfessionalProfile).where(
            ProfessionalProfile.identity_id == verification_id
        )
    )


# --------------------------------------------------------------------------- #
# Model releases
# --------------------------------------------------------------------------- #
def model_release_status(row: ModelVersion) -> str:
    if row.revoked or row.status == ModelReleaseStatus.REVOKED.value:
        return ModelReleaseStatus.REVOKED.value
    if row.status in {status.value for status in ModelReleaseStatus}:
        return row.status
    return ModelReleaseStatus.RELEASED.value


def _manifest_if_valid(row: ModelVersion, settings: Any) -> dict[str, Any] | None:
    """Embed the manifest only when it satisfies ModelManifestSchema
    (positive bytes, hex sha256, >=1 chunk with a real URL)."""
    if int(row.download_bytes or 0) <= 0 or not _SHA256_RE.match(row.sha256 or ""):
        return None
    manifest = model_manifest_payload(row, settings)
    chunks = manifest.get("chunks") or []
    if not chunks:
        return None
    for chunk in chunks:
        url = str(chunk.get("url") or "")
        if not url.startswith(("https://", "http://")):
            return None
        if int(chunk.get("bytes") or 0) <= 0 or not _SHA256_RE.match(
            str(chunk.get("sha256") or "")
        ):
            return None
    manifest["supportedFeatures"] = [
        feature
        for feature in manifest.get("supportedFeatures", [])
        if feature in _FEATURES
    ]
    manifest["revoked"] = model_release_status(row) == "revoked"
    return manifest


def model_release_payload(
    row: ModelVersion, settings: Any = None
) -> dict[str, Any]:
    status = model_release_status(row)
    payload: dict[str, Any] = {
        "id": row.id,
        "modelId": row.model_id,
        "revision": row.revision,
        "status": status,
        "rolloutPercent": max(0, min(100, int(row.rollout_percent or 0))),
        "policyVersion": row.policy_version,
        "runtimeMinVersion": row.runtime_min_version,
        "downloadBytes": max(1, int(row.download_bytes or 0)),
        "sha256": row.sha256,
        "createdAt": iso(row.created_at),
    }
    released_at = row.released_at or (
        row.signed_at if status in ("staged", "released", "superseded") else None
    )
    _put(payload, "releasedAt", iso(released_at))
    _put(payload, "revokedAt", iso(row.revoked_at))
    _put(payload, "revocationReason", row.revocation_reason)
    manifest = _manifest_if_valid(row, settings)
    if manifest is not None:
        payload["manifest"] = manifest
    return payload


_TERMINAL_RELEASE = {
    ModelReleaseStatus.REVOKED.value,
    ModelReleaseStatus.SUPERSEDED.value,
}


def update_model_rollout(
    session: Session, row: ModelVersion, rollout_percent: int
) -> ModelVersion:
    """Staged rollout. 100% releases and supersedes older live releases of
    the same model; revoked/superseded releases are terminal (409)."""
    status = model_release_status(row)
    if status in _TERMINAL_RELEASE:
        raise ApiError(
            409,
            "terminal_release",
            f"A {status} release cannot be rolled out.",
        )
    if not 0 <= rollout_percent <= 100:
        raise ApiError(
            422,
            "invalid_rollout_percent",
            "Rollout percent must be a whole number between 0 and 100.",
        )
    row.rollout_percent = rollout_percent
    row.status = (
        ModelReleaseStatus.RELEASED.value
        if rollout_percent >= 100
        else ModelReleaseStatus.STAGED.value
    )
    if rollout_percent >= 100:
        row.released_at = row.released_at or _now()
        others = list(
            session.scalars(
                select(ModelVersion).where(
                    ModelVersion.model_id == row.model_id,
                    ModelVersion.id != row.id,
                    ModelVersion.revoked.is_(False),
                    ModelVersion.status.in_(("staged", "released")),
                )
            )
        )
        for other in others:
            other.status = ModelReleaseStatus.SUPERSEDED.value
            other.rollout_percent = 0
    session.flush()
    return row


def revoke_model_release(
    session: Session,
    row: ModelVersion,
    reason: str,
    confirm_revision: str | None = None,
) -> ModelVersion:
    """Revoke a release: manifest selection then refuses this row (and the
    chunk download-session route with it). Terminal states 409."""
    status = model_release_status(row)
    if status in _TERMINAL_RELEASE:
        raise ApiError(
            409,
            "terminal_release",
            f"This release is already {status}.",
        )
    if confirm_revision is not None and confirm_revision != row.revision:
        raise ApiError(
            422,
            "confirmation_mismatch",
            "Confirmation does not match the release revision.",
        )
    row.revoked = True
    row.status = ModelReleaseStatus.REVOKED.value
    row.rollout_percent = 0
    row.revoked_at = _now()
    row.revocation_reason = reason
    session.flush()
    return row


# --------------------------------------------------------------------------- #
# Reference packs / organizations
# --------------------------------------------------------------------------- #
def reference_pack_payload(row: ReferenceVersion) -> dict[str, Any]:
    manifest = row.manifest if isinstance(row.manifest, dict) else {}
    if row.revoked or row.status == ReferencePackStatus.REVOKED.value:
        status = ReferencePackStatus.REVOKED.value
    elif row.status == ReferencePackStatus.EXPIRED.value or (
        (expiry := _aware(row.expires_at)) is not None and expiry <= _now()
    ):
        status = ReferencePackStatus.EXPIRED.value
    elif row.status in {item.value for item in ReferencePackStatus}:
        status = row.status
    else:
        status = ReferencePackStatus.PUBLISHED.value
    chunk_count = int(row.chunk_count or 0)
    if chunk_count == 0:
        raw_chunks = manifest.get("chunks")
        if isinstance(raw_chunks, list):
            chunk_count = len(raw_chunks)
        elif isinstance(manifest.get("chunkCount"), int):
            chunk_count = int(manifest["chunkCount"])
    payload: dict[str, Any] = {
        "id": row.id,
        "name": row.name or manifest.get("name") or manifest.get("title") or row.pack_id,
        "version": row.version,
        "jurisdiction": row.jurisdiction or manifest.get("jurisdiction") or "unknown",
        "language": row.locale,
        "status": status,
        "chunkCount": max(0, chunk_count),
        "sha256": row.sha256 or manifest.get("sha256") or "",
        "owner": row.owner or manifest.get("owner") or "unassigned",
    }
    published_at = row.published_at or (
        row.created_at if status == ReferencePackStatus.PUBLISHED.value else None
    )
    _put(payload, "publishedAt", iso(published_at))
    _put(payload, "reviewDueAt", iso(row.review_due_at))
    _put(payload, "expiresAt", iso(row.expires_at))
    return payload


_ENTITLEMENT_STATUS = {
    "active": "active",
    "trial": "trial",
    "expired": "expired",
    "revoked": "revoked",
    "cancelled": "revoked",
}


def organization_payload(session: Session, org: Organization) -> dict[str, Any]:
    member_ids = list(
        session.scalars(
            select(Membership.identity_id).where(
                Membership.organization_id == org.id
            )
        )
    )
    conditions = [Entitlement.organization_id == org.id]
    if member_ids:
        conditions.append(Entitlement.identity_id.in_(member_ids))
    entitlements = list(
        session.scalars(
            select(Entitlement)
            .where(or_(*conditions))
            .order_by(Entitlement.created_at.asc())
        )
    )
    status = (
        org.status
        if org.status in {item.value for item in OrganizationStatus}
        else OrganizationStatus.ACTIVE.value
    )
    payload: dict[str, Any] = {
        "id": org.id,
        "name": org.name,
        "jurisdiction": org.jurisdiction or "unknown",
        "status": status,
        "memberCount": len(member_ids),
        "entitlements": [
            {
                "id": ent.id,
                "plan": ent.plan,
                "status": _ENTITLEMENT_STATUS.get(ent.status, "expired"),
                "seats": max(0, int(ent.seats or 0)),
                **(
                    {"expiresAt": iso(ent.expires_at)}
                    if ent.expires_at is not None
                    else {}
                ),
            }
            for ent in entitlements
        ],
        "createdAt": iso(org.created_at),
    }
    return payload


# --------------------------------------------------------------------------- #
# Audit / deletion requests
# --------------------------------------------------------------------------- #
def audit_event_payload(
    event: AuditEvent, actor_roles: dict[str, str] | None = None
) -> dict[str, Any]:
    metadata = event.event_metadata if isinstance(event.event_metadata, dict) else {}
    actor_role = event.actor_role
    if (not actor_role or actor_role == "system") and actor_roles:
        actor_role = actor_roles.get(event.actor_identity_id or "", actor_role)
    outcome = event.outcome or metadata.get("outcome") or "success"
    if outcome not in ("success", "denied", "failure"):
        outcome = "success"
    payload: dict[str, Any] = {
        "id": event.id,
        "occurredAt": iso(event.created_at),
        "actorId": event.actor_identity_id or "system",
        "actorRole": actor_role or "system",
        "action": event.action,
        "entityType": event.resource_type,
        "entityId": event.resource_id or "",
        "outcome": outcome,
    }
    _put(payload, "reason", event.reason or metadata.get("reason"))
    _put(payload, "requestId", event.request_id)
    return payload


def audit_actor_roles(
    session: Session, events: list[AuditEvent]
) -> dict[str, str]:
    ids = {event.actor_identity_id for event in events if event.actor_identity_id}
    if not ids:
        return {}
    rows = session.execute(
        select(Identity.id, Identity.role).where(Identity.id.in_(ids))
    ).all()
    return {str(row[0]): str(row[1]) for row in rows}


_DELETION_STATUS = {
    DeletionStatus.PENDING.value: "pending",
    DeletionStatus.IN_PROGRESS.value: "in_progress",
    DeletionStatus.COMPLETED.value: "completed",
    DeletionStatus.REJECTED.value: "rejected",
    DeletionStatus.LEGAL_HOLD.value: "legal_hold",
    # Legacy failure rows need operator action again.
    DeletionStatus.FAILED.value: "pending",
}


def deletion_request_payload(row: DeletionRequest) -> dict[str, Any]:
    scope = (
        row.scope
        if row.scope in {item.value for item in DeletionScope}
        else DeletionScope.ACCOUNT.value
    )
    due_at = row.due_at or (
        (_aware(row.requested_at) or _now()) + timedelta(days=30)
    )
    payload: dict[str, Any] = {
        "id": row.id,
        "subjectId": row.identity_id,
        "scope": scope,
        "status": _DELETION_STATUS.get(row.status, "pending"),
        "requestedAt": iso(row.requested_at),
        "dueAt": iso(due_at),
    }
    _put(payload, "completedAt", iso(row.completed_at))
    _put(payload, "handledBy", row.handled_by_identity_id)
    _put(payload, "note", row.note)
    return payload


# --------------------------------------------------------------------------- #
# Dashboard
# --------------------------------------------------------------------------- #
def dashboard_payload(session: Session, settings: Any = None) -> dict[str, Any]:
    now = _now()
    pending_verifications = session.scalar(
        select(func.count())
        .select_from(ProfessionalProfile)
        .where(
            ProfessionalProfile.status == VerificationStatus.PENDING.value
        )
    )
    verified = session.scalar(
        select(func.count())
        .select_from(ProfessionalProfile)
        .where(
            ProfessionalProfile.status == VerificationStatus.VERIFIED.value,
            or_(
                ProfessionalProfile.expires_at.is_(None),
                ProfessionalProfile.expires_at > now,
            ),
        )
    )
    pending_deletions = session.scalar(
        select(func.count())
        .select_from(DeletionRequest)
        .where(
            DeletionRequest.status.in_(
                (DeletionStatus.PENDING.value, DeletionStatus.FAILED.value)
            )
        )
    )
    active_orgs = session.scalar(
        select(func.count())
        .select_from(Organization)
        .where(Organization.status == OrganizationStatus.ACTIVE.value)
    )
    models = list(
        session.scalars(
            select(ModelVersion)
            .order_by(ModelVersion.created_at.desc())
            .limit(20)
        )
    )
    recent = list(
        session.scalars(
            select(AuditEvent)
            .order_by(AuditEvent.created_at.desc())
            .limit(5)
        )
    )
    roles = audit_actor_roles(session, recent)
    return {
        "pendingVerifications": int(pending_verifications or 0),
        "verifiedProfessionals": int(verified or 0),
        "pendingDeletions": int(pending_deletions or 0),
        "activeOrganizations": int(active_orgs or 0),
        "modelReleases": [
            model_release_payload(row, settings) for row in models
        ],
        "recentAudit": [audit_event_payload(event, roles) for event in recent],
    }
