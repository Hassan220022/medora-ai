"""Domain enumerations for Medora AI backend (PRD section 6).

Values are stored as plain strings in the database so migrations and RLS
policies stay readable and stable across clients.
"""

from __future__ import annotations

from enum import StrEnum


class Role(StrEnum):
    GUEST = "guest"
    PATIENT = "patient"
    CLINICIAN = "clinician"
    ADMIN = "admin"


class VerificationStatus(StrEnum):
    NOT_SUBMITTED = "not_submitted"
    PENDING = "pending"
    VERIFIED = "verified"
    REJECTED = "rejected"
    EXPIRED = "expired"
    REVOKED = "revoked"


class ConsentScope(StrEnum):
    READ_RECORDS = "read_records"
    READ_DOCUMENTS = "read_documents"
    WRITE_NOTES = "write_notes"
    SHARE_EXPORT = "share_export"


#: All valid consent scope values, for subset validation.
CONSENT_SCOPES: frozenset[str] = frozenset(scope.value for scope in ConsentScope)


class AppointmentStatus(StrEnum):
    REQUESTED = "requested"
    CONFIRMED = "confirmed"
    CANCELLED = "cancelled"
    COMPLETED = "completed"


class OrganizationKind(StrEnum):
    CLINIC = "clinic"
    HOSPITAL = "hospital"
    PRACTICE = "practice"
    OTHER = "other"


class MembershipRole(StrEnum):
    OWNER = "owner"
    ADMIN = "admin"
    CLINICIAN = "clinician"
    STAFF = "staff"
    MEMBER = "member"


class DeletionStatus(StrEnum):
    PENDING = "pending"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    REJECTED = "rejected"
    LEGAL_HOLD = "legal_hold"
    # Legacy terminal-failure marker from the self-service deletion path;
    # the admin console maps it back to "pending" (needs operator action).
    FAILED = "failed"


class DeletionScope(StrEnum):
    ACCOUNT = "account"
    CONNECTED_DATA = "connected_data"
    VERIFICATION_DOCUMENTS = "verification_documents"


class ModelReleaseStatus(StrEnum):
    DRAFT = "draft"
    STAGED = "staged"
    RELEASED = "released"
    REVOKED = "revoked"
    SUPERSEDED = "superseded"


class ReferencePackStatus(StrEnum):
    DRAFT = "draft"
    PUBLISHED = "published"
    EXPIRED = "expired"
    REVOKED = "revoked"


class OrganizationStatus(StrEnum):
    ACTIVE = "active"
    SUSPENDED = "suspended"
    CLOSED = "closed"


class AuditOutcome(StrEnum):
    SUCCESS = "success"
    DENIED = "denied"
    FAILURE = "failure"


class EntitlementStatus(StrEnum):
    ACTIVE = "active"
    EXPIRED = "expired"
    CANCELLED = "cancelled"
    REVOKED = "revoked"
