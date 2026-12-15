"""Audit trail. Metadata must never contain PHI."""

from __future__ import annotations

from typing import Any

from sqlalchemy.orm import Session

from app.domain.models import AuditEvent


def record_audit(
    session: Session,
    actor_id: str | None,
    action: str,
    resource_type: str,
    resource_id: str | None = None,
    org_id: str | None = None,
    request_id: str | None = None,
    metadata: dict[str, Any] | None = None,
    actor_role: str = "system",
    outcome: str = "success",
    reason: str | None = None,
) -> AuditEvent:
    """Append an audit event and flush (never commits).

    ``actor_role``/``outcome``/``reason`` feed the admin audit console;
    reason is an operator note and must never contain PHI.
    """
    event = AuditEvent(
        actor_identity_id=actor_id,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        organization_id=org_id,
        request_id=request_id,
        event_metadata=metadata,
        actor_role=actor_role,
        outcome=outcome,
        reason=reason,
    )
    session.add(event)
    session.flush()
    return event
