"""Request schemas for API v1.

Wire format is camelCase (matching ``packages/contracts``); Python code uses
snake_case. ``populate_by_name`` lets internal callers/tests use either.
No schema here accepts medical free-text beyond opaque sync payloads, and no
schema exists for chat/completions: inference is on-device only (PRD v2).
"""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator


class _Base(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="ignore")


class ConsentScope(StrEnum):
    read_records = "read_records"
    read_documents = "read_documents"
    write_notes = "write_notes"
    share_export = "share_export"


class DocumentKind(StrEnum):
    lab_report = "lab_report"
    medical_letter = "medical_letter"
    prescription = "prescription"
    imaging_report = "imaging_report"
    other = "other"


class ReviewDecision(StrEnum):
    verified = "verified"
    rejected = "rejected"
    revoked = "revoked"
    expired = "expired"


class VerificationSubmitRequest(_Base):
    jurisdiction: str = Field(min_length=1, max_length=120)
    specialty: str = Field(min_length=1, max_length=200)
    license_number: str = Field(alias="licenseNumber", min_length=1, max_length=120)


class VerificationReviewRequest(_Base):
    """Admin extension (not in PRD P0 list): drives the verification state
    machine. Admin role + MFA enforced in the route."""

    decision: ReviewDecision
    reason: str | None = Field(default=None, max_length=1000)


class ConsentCreateRequest(_Base):
    grantee_id: str = Field(alias="granteeId", min_length=1, max_length=200)
    patient_scope: str = Field(default="self", alias="patientScope", max_length=200)
    scopes: list[ConsentScope] = Field(min_length=1)
    expires_at: datetime | None = Field(default=None, alias="expiresAt")

    @field_validator("scopes")
    @classmethod
    def _dedupe(cls, value: list[ConsentScope]) -> list[ConsentScope]:
        seen: list[ConsentScope] = []
        for item in value:
            if item not in seen:
                seen.append(item)
        return seen


class SyncChangeInput(_Base):
    entity: str = Field(min_length=1, max_length=120)
    entity_id: str = Field(alias="entityId", min_length=1, max_length=200)
    base_version: int = Field(default=0, alias="baseVersion", ge=0)
    version: int = Field(ge=1)
    tombstone: bool = False
    payload: dict[str, Any] | None = None
    patient_scope: str = Field(default="self", alias="patientScope", max_length=200)
    owner_id: str | None = Field(default=None, alias="ownerId", max_length=200)


class SyncBatchRequest(_Base):
    changes: list[SyncChangeInput] = Field(min_length=1, max_length=500)


class DocumentUploadSessionRequest(_Base):
    patient_scope: str = Field(default="self", alias="patientScope", max_length=200)
    kind: DocumentKind = DocumentKind.other
    mime_type: str = Field(
        alias="mimeType",
        min_length=3,
        max_length=200,
        pattern=r"^[\w.+-]+/[\w.+-]+$",
    )
    byte_size: int = Field(alias="byteSize", gt=0, le=200 * 1024 * 1024)
    sha256: str = Field(pattern=r"^[a-fA-F0-9]{64}$")
    owner_id: str | None = Field(default=None, alias="ownerId", max_length=200)

    @field_validator("sha256")
    @classmethod
    def _lower_sha(cls, value: str) -> str:
        return value.lower()


class AppointmentCreateRequest(_Base):
    clinician_id: str | None = Field(default=None, alias="clinicianId", max_length=200)
    organization_id: str | None = Field(
        default=None, alias="organizationId", max_length=200
    )
    starts_at: datetime = Field(alias="startsAt")
    ends_at: datetime = Field(alias="endsAt")
    reason_code: str | None = Field(default=None, alias="reasonCode", max_length=120)


# --------------------------------------------------------------------------- #
# Admin console (apps/admin) request schemas. Shapes mirror the Zod schemas
# in apps/admin/src/lib/types.ts exactly; responses are built by
# app/services/admin.py to the same contract.
# --------------------------------------------------------------------------- #
class VerificationDecisionAction(StrEnum):
    approve = "approve"
    reject = "reject"
    expire = "expire"
    revoke = "revoke"


class _ReasonedRequest(_Base):
    """Base for admin mutations: an operator reason/note is always required
    (admin Zod schemas: trimmed, 3-1000 chars). Subclasses name the field
    ``reason`` or ``note``; both are validated when present."""

    @field_validator("reason", "note", mode="before", check_fields=False)
    @classmethod
    def _trim_reason(cls, value: object) -> object:
        if isinstance(value, str):
            trimmed = value.strip()
            if len(trimmed) < 3:
                raise ValueError(
                    "A reason of at least 3 characters is required."
                )
            return trimmed
        return value


class AdminVerificationDecisionRequest(_ReasonedRequest):
    action: VerificationDecisionAction
    reason: str = Field(min_length=3, max_length=1000)
    expires_at: datetime | None = Field(default=None, alias="expiresAt")



class AdminModelRolloutRequest(_ReasonedRequest):
    rollout_percent: int = Field(alias="rolloutPercent", ge=0, le=100)
    reason: str = Field(min_length=3, max_length=1000)



class AdminModelRevokeRequest(_ReasonedRequest):
    reason: str = Field(min_length=3, max_length=1000)
    # The admin UI confirms by typing the revision; the client currently
    # sends only the reason, so this is optional but enforced when present.
    confirm_revision: str | None = Field(default=None, alias="confirmRevision", max_length=128)



class DeletionAction(StrEnum):
    start = "start"
    complete = "complete"
    reject = "reject"
    legal_hold = "legal_hold"


class AdminDeletionActionRequest(_ReasonedRequest):
    action: DeletionAction
    note: str = Field(min_length=3, max_length=1000)

