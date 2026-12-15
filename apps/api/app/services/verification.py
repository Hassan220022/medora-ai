"""Professional verification state machine (PRD section 6).

not_submitted -> pending -> verified / rejected
verified -> expired / revoked;  rejected -> pending (resubmit)
expired -> pending (renew) / revoked;  revoked is terminal.

The raw license number is never stored, only its SHA-256 hash. Offline
doctor access is governed by a short-lived authorization expiry that is
cut off immediately on revocation/expiry.
"""

from __future__ import annotations

import hashlib
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.domain.enums import VerificationStatus
from app.domain.models import Identity, ProfessionalProfile, VerificationEvent
from app.errors import ApiError
from app.repositories.repositories import get_professional_profile
from app.services.audit import record_audit

ALLOWED_TRANSITIONS: dict[str, frozenset[str]] = {
    VerificationStatus.NOT_SUBMITTED.value: frozenset(
        {VerificationStatus.PENDING.value}
    ),
    VerificationStatus.PENDING.value: frozenset(
        {VerificationStatus.VERIFIED.value, VerificationStatus.REJECTED.value}
    ),
    VerificationStatus.VERIFIED.value: frozenset(
        {VerificationStatus.EXPIRED.value, VerificationStatus.REVOKED.value}
    ),
    VerificationStatus.REJECTED.value: frozenset(
        {VerificationStatus.PENDING.value}
    ),
    # Expired may renew via resubmission (pending), be re-verified directly
    # by an admin decision (admin console: expired -> approve), or revoked.
    VerificationStatus.EXPIRED.value: frozenset(
        {
            VerificationStatus.PENDING.value,
            VerificationStatus.VERIFIED.value,
            VerificationStatus.REVOKED.value,
        }
    ),
    # Terminal: no admin reinstate path in v1; a revoked professional must
    # go through a new identity/review process outside this state machine.
    VerificationStatus.REVOKED.value: frozenset(),
}


def _now() -> datetime:
    return datetime.now(UTC)


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:  # SQLite returns naive datetimes; stored as UTC.
        return value.replace(tzinfo=UTC)
    return value


def hash_license_number(license_number: str) -> str:
    normalized = "".join(license_number.split()).upper()
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def mask_license_number(license_number: str, jurisdiction: str | None = None) -> str:
    """Masked register number for the admin queue, e.g. ``EG-****-1042``.

    Only the last four alphanumeric characters survive; the raw number is
    never stored. Short numbers are masked entirely.
    """
    compact = "".join(ch for ch in license_number if ch.isalnum()).upper()
    tail = compact[-4:] if len(compact) > 4 else "****"
    prefix = (jurisdiction or "").strip().upper()
    return f"{prefix}-****-{tail}" if prefix else f"****-{tail}"


def effective_status(
    profile: ProfessionalProfile | None, now: datetime | None = None
) -> str:
    """Stored status, with a verified-but-past-expiry profile read as expired."""
    if profile is None:
        return VerificationStatus.NOT_SUBMITTED.value
    now = _aware(now) or _now()
    expires_at = _aware(profile.expires_at)
    if (
        profile.status == VerificationStatus.VERIFIED.value
        and expires_at is not None
        and expires_at <= now
    ):
        return VerificationStatus.EXPIRED.value
    return profile.status


def _validate_transition(from_status: str, to_status: str) -> None:
    if to_status not in ALLOWED_TRANSITIONS.get(from_status, frozenset()):
        raise ApiError(
            409,
            "invalid_state_transition",
            f"Verification cannot move from {from_status} to {to_status}.",
        )


def _record_event(
    session: Session,
    profile: ProfessionalProfile,
    from_status: str,
    to_status: str,
    actor_id: str | None,
    reason: str | None = None,
) -> None:
    session.add(
        VerificationEvent(
            profile_id=profile.id,
            from_status=from_status,
            to_status=to_status,
            actor_identity_id=actor_id,
            reason=reason,
        )
    )
    session.flush()


def submit_verification(
    session: Session,
    identity: Identity,
    jurisdiction: str,
    specialty: str | None,
    license_number: str,
    request_id: str | None = None,
    profession: str | None = None,
    register_name: str | None = None,
) -> ProfessionalProfile:
    """Submit (or resubmit after rejection/expiry) for manual review."""
    if not jurisdiction or not jurisdiction.strip():
        raise ApiError(422, "invalid_jurisdiction", "Jurisdiction is required.")
    if not license_number or not license_number.strip():
        raise ApiError(422, "invalid_license_number", "License number is required.")

    profile = get_professional_profile(session, identity.id)
    if profile is None:
        profile = ProfessionalProfile(
            identity_id=identity.id,
            status=VerificationStatus.NOT_SUBMITTED.value,
        )
        session.add(profile)
        session.flush()

    from_status = effective_status(profile)
    _validate_transition(from_status, VerificationStatus.PENDING.value)

    now = _now()
    profile.status = VerificationStatus.PENDING.value
    profile.jurisdiction = jurisdiction.strip()
    profile.specialty = specialty.strip() if specialty else None
    profile.license_number_hash = hash_license_number(license_number)
    profile.license_number_masked = mask_license_number(
        license_number, profile.jurisdiction
    )
    profile.profession = (
        profession.strip() if profession and profession.strip() else profile.specialty
    )
    profile.register_name = (
        register_name.strip() if register_name and register_name.strip() else None
    )
    profile.decision_reason = None
    profile.submitted_at = now
    profile.reviewed_at = None
    profile.reviewer_identity_id = None
    profile.expires_at = None
    profile.offline_authorization_expires_at = None
    session.flush()

    _record_event(
        session, profile, from_status, VerificationStatus.PENDING.value, identity.id
    )
    record_audit(
        session,
        identity.id,
        "professional.verification_submitted",
        "professional_profile",
        profile.id,
        request_id=request_id,
        metadata={"jurisdiction": profile.jurisdiction},
        actor_role=identity.role or "clinician",
    )
    return profile


def transition_verification(
    session: Session,
    profile: ProfessionalProfile,
    to_status: str | VerificationStatus,
    actor_id: str | None,
    reason: str | None = None,
    validity_days: int = 365,
    offline_days: int = 30,
    request_id: str | None = None,
    expires_at: datetime | None = None,
    audit: bool = True,
) -> ProfessionalProfile:
    """Apply a reviewed transition (verify / reject / expire / revoke).

    ``expires_at`` (admin approve decision) must be in the future and sets
    the verification expiry exactly; otherwise ``validity_days`` applies.
    ``audit=False`` lets the admin route write its own single audit event
    (``verification.approve`` etc.) instead of the service-level one.
    """
    target = to_status.value if isinstance(to_status, VerificationStatus) else str(to_status)
    from_status = effective_status(profile)
    _validate_transition(from_status, target)

    now = _now()
    if target == VerificationStatus.VERIFIED.value and expires_at is not None:
        expiry = _aware(expires_at)
        if expiry is None or expiry <= now:
            raise ApiError(
                422,
                "invalid_expiry",
                "Verification expiry must be in the future.",
            )
    profile.status = target
    profile.reviewed_at = now
    profile.reviewer_identity_id = actor_id
    profile.decision_reason = reason
    if target == VerificationStatus.VERIFIED.value:
        profile.expires_at = (
            _aware(expires_at)
            if expires_at is not None
            else now + timedelta(days=validity_days)
        )
        offline_until = now + timedelta(days=offline_days)
        if profile.expires_at is not None and profile.expires_at < offline_until:
            offline_until = profile.expires_at
        profile.offline_authorization_expires_at = offline_until
    elif target in (
        VerificationStatus.REVOKED.value,
        VerificationStatus.EXPIRED.value,
        VerificationStatus.REJECTED.value,
    ):
        # Deny server operations and cut offline authorization immediately.
        # Remote revocation cannot erase already-exported/offline data (PRD 6).
        profile.offline_authorization_expires_at = now
    session.flush()

    _record_event(session, profile, from_status, target, actor_id, reason)
    if audit:
        record_audit(
            session,
            actor_id,
            f"professional.verification_{target}",
            "professional_profile",
            profile.id,
            request_id=request_id,
            metadata={"from_status": from_status, "to_status": target},
            actor_role="admin",
            reason=reason,
        )
    return profile


def _iso(value: datetime | None) -> str | None:
    aware = _aware(value)
    if aware is None:
        return None
    return aware.astimezone(UTC).isoformat().replace("+00:00", "Z")


def status_payload(profile: ProfessionalProfile | None) -> dict[str, Any]:
    """Contract payload: {status, jurisdiction?, expiresAt?,
    offlineAuthorizationExpiresAt?} with None values omitted."""
    if profile is None:
        return {"status": VerificationStatus.NOT_SUBMITTED.value}
    payload: dict[str, Any] = {"status": effective_status(profile)}
    if profile.jurisdiction:
        payload["jurisdiction"] = profile.jurisdiction
    expires_at = _iso(profile.expires_at)
    if expires_at:
        payload["expiresAt"] = expires_at
    offline = _iso(profile.offline_authorization_expires_at)
    if offline:
        payload["offlineAuthorizationExpiresAt"] = offline
    return payload
