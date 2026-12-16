"""SQLAlchemy 2 domain models for Medora AI backend (PRD section 6).

Conventions:
- String UUID primary keys (``uuid4`` hex-with-dashes) so client-generated
  sync UUIDs can be used verbatim as row ids.
- ``DateTime(timezone=True)`` everywhere; all timestamps are UTC.
- JSON columns use JSONB on PostgreSQL and plain JSON elsewhere (SQLite tests).
- ``created_at`` / ``updated_at`` on every table.
- No PHI in opaque keys (``storage_key``); no raw license numbers, refresh
  tokens, or passwords are ever stored -- hashes only.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base
from app.domain.enums import (
    AppointmentStatus,
    AuditOutcome,
    DeletionScope,
    DeletionStatus,
    EntitlementStatus,
    ModelReleaseStatus,
    OrganizationKind,
    OrganizationStatus,
    ReferencePackStatus,
    Role,
    VerificationStatus,
)

#: JSONB on PostgreSQL, JSON on SQLite/other dialects.
JsonType = JSON().with_variant(JSONB(), "postgresql")


def _uuid() -> str:
    return str(uuid.uuid4())


def _now() -> datetime:
    return datetime.now(UTC)


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_now, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_now, onupdate=_now, nullable=False
    )


class UuidPkMixin:
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)


class Identity(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "identities"

    oidc_subject: Mapped[str] = mapped_column(
        String(255), unique=True, index=True, nullable=False
    )
    email: Mapped[str | None] = mapped_column(String(320), nullable=True)
    display_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    role: Mapped[str] = mapped_column(
        String(32), default=Role.PATIENT.value, nullable=False, index=True
    )
    mfa_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    deleted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class ProfessionalProfile(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "professional_profiles"

    identity_id: Mapped[str] = mapped_column(
        ForeignKey("identities.id", ondelete="CASCADE"),
        unique=True,
        index=True,
        nullable=False,
    )
    status: Mapped[str] = mapped_column(
        String(32),
        default=VerificationStatus.NOT_SUBMITTED.value,
        nullable=False,
        index=True,
    )
    jurisdiction: Mapped[str | None] = mapped_column(String(16), nullable=True)
    specialty: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Admin-console metadata (minimal, non-PHI): profession label, the
    # register the license was issued by, and a masked register number
    # (e.g. "EG-****-1042"). The raw number is never stored anywhere.
    profession: Mapped[str | None] = mapped_column(String(120), nullable=True)
    register_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    license_number_masked: Mapped[str | None] = mapped_column(
        String(64), nullable=True
    )
    # SHA-256 hex of the license number only; the raw number is never stored.
    license_number_hash: Mapped[str | None] = mapped_column(
        String(64), nullable=True
    )
    decision_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    submitted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    reviewer_identity_id: Mapped[str | None] = mapped_column(
        ForeignKey("identities.id", ondelete="SET NULL"), nullable=True
    )
    expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    offline_authorization_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class VerificationEvent(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "verification_events"

    profile_id: Mapped[str] = mapped_column(
        ForeignKey("professional_profiles.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    from_status: Mapped[str] = mapped_column(String(32), nullable=False)
    to_status: Mapped[str] = mapped_column(String(32), nullable=False)
    actor_identity_id: Mapped[str | None] = mapped_column(
        ForeignKey("identities.id", ondelete="SET NULL"), nullable=True
    )
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)


class Organization(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "organizations"

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    kind: Mapped[str] = mapped_column(
        String(32), default=OrganizationKind.CLINIC.value, nullable=False
    )
    jurisdiction: Mapped[str | None] = mapped_column(String(16), nullable=True)
    status: Mapped[str] = mapped_column(
        String(32),
        default=OrganizationStatus.ACTIVE.value,
        nullable=False,
        index=True,
    )


class Membership(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "memberships"
    __table_args__ = (
        UniqueConstraint(
            "organization_id", "identity_id", name="uq_membership_org_identity"
        ),
    )

    organization_id: Mapped[str] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), index=True, nullable=False
    )
    identity_id: Mapped[str] = mapped_column(
        ForeignKey("identities.id", ondelete="CASCADE"), index=True, nullable=False
    )
    role: Mapped[str] = mapped_column(String(32), default="member", nullable=False)


class ConsentGrant(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "consent_grants"
    __table_args__ = (
        Index("ix_consent_grantee_scope", "grantee_identity_id", "patient_scope"),
        Index("ix_consent_grantor_scope", "grantor_identity_id", "patient_scope"),
    )

    grantor_identity_id: Mapped[str] = mapped_column(
        ForeignKey("identities.id", ondelete="CASCADE"), index=True, nullable=False
    )
    grantee_identity_id: Mapped[str] = mapped_column(
        ForeignKey("identities.id", ondelete="CASCADE"), index=True, nullable=False
    )
    patient_scope: Mapped[str] = mapped_column(String(255), nullable=False)
    # JSON list of ConsentScope values, e.g. ["read_records", "write_notes"].
    scopes: Mapped[list[Any]] = mapped_column(JsonType, default=list, nullable=False)
    expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class ModelVersion(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "model_versions"
    __table_args__ = (
        UniqueConstraint("model_id", "revision", name="uq_model_version_revision"),
    )

    model_id: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    revision: Mapped[str] = mapped_column(String(128), nullable=False)
    runtime_min_version: Mapped[str] = mapped_column(String(64), nullable=False)
    download_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    # JSON list of {index, bytes, sha256, url}; url may be blank and filled
    # with a short-lived R2 presigned URL at manifest-read time.
    chunks: Mapped[list[Any]] = mapped_column(JsonType, default=list, nullable=False)
    license_notice: Mapped[str | None] = mapped_column(Text, nullable=True)
    policy_version: Mapped[str] = mapped_column(String(128), nullable=False)
    supported_features: Mapped[list[Any]] = mapped_column(
        JsonType, default=list, nullable=False
    )
    signed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    signature: Mapped[str | None] = mapped_column(Text, nullable=True)
    revoked: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, index=True
    )
    # Release management (admin console). Legacy rows default to a fully
    # released model so existing manifests keep serving; the admin rollout
    # endpoint drives staged percentages, revocation sets both ``revoked``
    # and ``status='revoked'`` so manifest selection refuses the row.
    status: Mapped[str] = mapped_column(
        String(32),
        default=ModelReleaseStatus.RELEASED.value,
        nullable=False,
        index=True,
    )
    rollout_percent: Mapped[int] = mapped_column(
        Integer, default=100, nullable=False
    )
    released_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    revocation_reason: Mapped[str | None] = mapped_column(Text, nullable=True)


class ReferenceVersion(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "reference_versions"
    __table_args__ = (
        UniqueConstraint(
            "pack_id", "version", "locale", name="uq_reference_pack_version_locale"
        ),
    )

    pack_id: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    version: Mapped[str] = mapped_column(String(64), nullable=False)
    locale: Mapped[str] = mapped_column(String(35), index=True, nullable=False)
    jurisdiction: Mapped[str | None] = mapped_column(String(16), nullable=True)
    manifest: Mapped[dict[str, Any]] = mapped_column(
        JsonType, default=dict, nullable=False
    )
    sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    signature: Mapped[str | None] = mapped_column(Text, nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    revoked: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, index=True
    )
    # Admin-console metadata. ``name``/``owner``/``chunk_count`` may also be
    # carried inside ``manifest`` JSON; columns win when present.
    name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    status: Mapped[str] = mapped_column(
        String(32),
        default=ReferencePackStatus.PUBLISHED.value,
        nullable=False,
        index=True,
    )
    published_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    review_due_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    chunk_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    owner: Mapped[str | None] = mapped_column(String(255), nullable=True)


class Entitlement(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "entitlements"

    identity_id: Mapped[str] = mapped_column(
        ForeignKey("identities.id", ondelete="CASCADE"), index=True, nullable=False
    )
    # Optional organization the entitlement was granted to (admin console
    # lists entitlements per organization; member-owned ones are merged in).
    organization_id: Mapped[str | None] = mapped_column(
        ForeignKey("organizations.id", ondelete="SET NULL"),
        index=True,
        nullable=True,
    )
    plan: Mapped[str] = mapped_column(String(64), nullable=False)
    seats: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    status: Mapped[str] = mapped_column(
        String(32), default=EntitlementStatus.ACTIVE.value, nullable=False
    )
    expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class AuditEvent(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "audit_events"
    __table_args__ = (
        Index("ix_audit_resource", "resource_type", "resource_id"),
        Index("ix_audit_actor_created", "actor_identity_id", "created_at"),
    )

    actor_identity_id: Mapped[str | None] = mapped_column(
        ForeignKey("identities.id", ondelete="SET NULL"), index=True, nullable=True
    )
    action: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    resource_type: Mapped[str] = mapped_column(String(128), nullable=False)
    resource_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    organization_id: Mapped[str | None] = mapped_column(
        ForeignKey("organizations.id", ondelete="SET NULL"), nullable=True
    )
    request_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    actor_role: Mapped[str] = mapped_column(
        String(32), default="system", nullable=False
    )
    outcome: Mapped[str] = mapped_column(
        String(32),
        default=AuditOutcome.SUCCESS.value,
        nullable=False,
        index=True,
    )
    # Operator-supplied reason/note for admin actions. Never PHI.
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Column is "metadata" (reserved attribute name on SQLAlchemy models, so
    # the Python attribute is event_metadata). Never put PHI in here.
    event_metadata: Mapped[dict[str, Any] | None] = mapped_column(
        "metadata", JsonType, nullable=True
    )


class DeletionRequest(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "deletion_requests"

    identity_id: Mapped[str] = mapped_column(
        ForeignKey("identities.id", ondelete="CASCADE"), index=True, nullable=False
    )
    scope: Mapped[str] = mapped_column(
        String(64), default=DeletionScope.ACCOUNT.value, nullable=False
    )
    status: Mapped[str] = mapped_column(
        String(32),
        default=DeletionStatus.PENDING.value,
        nullable=False,
        index=True,
    )
    requested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_now, nullable=False
    )
    due_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    handled_by_identity_id: Mapped[str | None] = mapped_column(
        ForeignKey("identities.id", ondelete="SET NULL"), nullable=True
    )
    note: Mapped[str | None] = mapped_column(Text, nullable=True)


class PatientRecord(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "patient_records"
    __table_args__ = (
        Index(
            "ix_patient_record_owner_scope_entity",
            "owner_identity_id",
            "patient_scope",
            "entity_type",
        ),
    )

    owner_identity_id: Mapped[str] = mapped_column(
        ForeignKey("identities.id", ondelete="CASCADE"), index=True, nullable=False
    )
    patient_scope: Mapped[str] = mapped_column(String(255), index=True, nullable=False)
    organization_id: Mapped[str | None] = mapped_column(
        ForeignKey("organizations.id", ondelete="SET NULL"), nullable=True
    )
    entity_type: Mapped[str] = mapped_column(String(128), nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(
        JsonType, default=dict, nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    tombstone: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class EncounterVersion(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "encounter_versions"
    __table_args__ = (
        Index("ix_encounter_version_encounter_version", "encounter_id", "version"),
    )

    encounter_id: Mapped[str] = mapped_column(String(36), index=True, nullable=False)
    owner_identity_id: Mapped[str] = mapped_column(
        ForeignKey("identities.id", ondelete="CASCADE"), index=True, nullable=False
    )
    patient_scope: Mapped[str] = mapped_column(String(255), nullable=False)
    author_identity_id: Mapped[str | None] = mapped_column(
        ForeignKey("identities.id", ondelete="SET NULL"), nullable=True
    )
    payload: Mapped[dict[str, Any]] = mapped_column(
        JsonType, default=dict, nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    tombstone: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class DocumentMetadata(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "document_metadata"
    __table_args__ = (
        Index(
            "ix_document_owner_scope", "owner_identity_id", "patient_scope"
        ),
    )

    owner_identity_id: Mapped[str] = mapped_column(
        ForeignKey("identities.id", ondelete="CASCADE"), index=True, nullable=False
    )
    patient_scope: Mapped[str] = mapped_column(String(255), nullable=False)
    organization_id: Mapped[str | None] = mapped_column(
        ForeignKey("organizations.id", ondelete="SET NULL"), nullable=True
    )
    kind: Mapped[str] = mapped_column(String(64), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(128), nullable=False)
    byte_size: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    # Opaque object key (UUID-based). Never embed PHI, names, or titles.
    storage_key: Mapped[str] = mapped_column(String(512), unique=True, nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    tombstone: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class SyncChangeLog(TimestampMixin, Base):
    """Append-only sync log. ``seq`` is the client sync cursor."""

    __tablename__ = "sync_change_log"
    __table_args__ = (
        Index("ix_sync_owner_seq", "owner_identity_id", "seq"),
    )

    seq: Mapped[int] = mapped_column(
        Integer, primary_key=True, autoincrement=True
    )
    owner_identity_id: Mapped[str] = mapped_column(
        ForeignKey("identities.id", ondelete="CASCADE"), index=True, nullable=False
    )
    patient_scope: Mapped[str] = mapped_column(String(255), nullable=False)
    entity: Mapped[str] = mapped_column(String(128), nullable=False)
    entity_id: Mapped[str] = mapped_column(String(36), index=True, nullable=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    tombstone: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # Null for tombstones: deleted content is not retained in the log.
    payload: Mapped[dict[str, Any] | None] = mapped_column(
        JsonType, nullable=True
    )


class Appointment(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "appointments"
    __table_args__ = (
        Index("ix_appointment_patient_starts", "patient_identity_id", "starts_at"),
        Index(
            "ix_appointment_clinician_starts", "clinician_identity_id", "starts_at"
        ),
    )

    patient_identity_id: Mapped[str] = mapped_column(
        ForeignKey("identities.id", ondelete="CASCADE"), index=True, nullable=False
    )
    clinician_identity_id: Mapped[str | None] = mapped_column(
        ForeignKey("identities.id", ondelete="SET NULL"), index=True, nullable=True
    )
    organization_id: Mapped[str | None] = mapped_column(
        ForeignKey("organizations.id", ondelete="SET NULL"), nullable=True
    )
    starts_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(
        String(32), default=AppointmentStatus.REQUESTED.value, nullable=False
    )
    # Coded reason only -- free-text clinical detail does not belong here.
    reason_code: Mapped[str | None] = mapped_column(String(64), nullable=True)


class IdempotencyKey(UuidPkMixin, TimestampMixin, Base):
    __tablename__ = "idempotency_keys"
    __table_args__ = (
        UniqueConstraint(
            "identity_id",
            "key",
            "method",
            "path",
            name="uq_idempotency_identity_key_method_path",
        ),
    )

    identity_id: Mapped[str] = mapped_column(
        ForeignKey("identities.id", ondelete="CASCADE"), index=True, nullable=False
    )
    key: Mapped[str] = mapped_column(String(255), nullable=False)
    method: Mapped[str] = mapped_column(String(16), nullable=False)
    path: Mapped[str] = mapped_column(String(512), nullable=False)
    response_status: Mapped[int] = mapped_column(Integer, nullable=False)
    response_body: Mapped[Any | None] = mapped_column(JsonType, nullable=True)


class RefreshTokenFamily(UuidPkMixin, TimestampMixin, Base):
    """One row per issued refresh token; rows sharing ``family_id`` form the
    rotation chain. Only the SHA-256 hash of the raw token is stored."""

    __tablename__ = "refresh_token_families"
    __table_args__ = (
        Index("ix_refresh_family", "family_id"),
        Index("ix_refresh_identity", "identity_id"),
    )

    identity_id: Mapped[str] = mapped_column(
        ForeignKey("identities.id", ondelete="CASCADE"), nullable=False
    )
    family_id: Mapped[str] = mapped_column(String(36), nullable=False)
    token_hash: Mapped[str] = mapped_column(
        String(64), unique=True, index=True, nullable=False
    )
    revoked: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    rotated_from_id: Mapped[str | None] = mapped_column(
        ForeignKey("refresh_token_families.id", ondelete="SET NULL"), nullable=True
    )


__all__ = [
    "Appointment",
    "AuditEvent",
    "ConsentGrant",
    "DeletionRequest",
    "DocumentMetadata",
    "EncounterVersion",
    "Entitlement",
    "Identity",
    "IdempotencyKey",
    "Membership",
    "ModelVersion",
    "Organization",
    "PatientRecord",
    "ProfessionalProfile",
    "ReferenceVersion",
    "RefreshTokenFamily",
    "SyncChangeLog",
    "VerificationEvent",
]
