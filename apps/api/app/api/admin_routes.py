"""Admin console API (``/admin/*``) — the seam between Team D's admin
console (``apps/admin``) and this backend.

Contract: request/response shapes mirror the Zod schemas in
``apps/admin/src/lib/types.ts`` exactly. Every route requires the ``admin``
role **and** MFA. Responses are minimal metadata only (no PHI, masked
register numbers). Every mutation honors ``Idempotency-Key`` and writes an
audit event with the operator's reason. Routes own the transaction;
services flush only.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, Header, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.routes import (
    _idem_replay,
    _idem_store,
    _plain,
    _request_id,
    current_identity,
)
from app.api.schemas import (
    AdminDeletionActionRequest,
    AdminModelRevokeRequest,
    AdminModelRolloutRequest,
    AdminVerificationDecisionRequest,
)
from app.auth.dependencies import ensure_mfa, require_roles
from app.auth.principal import AuthPrincipal
from app.config import Settings, get_settings_dep
from app.db import get_db_dep
from app.domain.models import (
    AuditEvent,
    DeletionRequest,
    Identity,
    ModelVersion,
    Organization,
    ReferenceVersion,
)
from app.errors import ApiError
from app.services.admin import (
    audit_actor_roles,
    audit_event_payload,
    dashboard_payload,
    deletion_request_payload,
    get_verification_profile,
    list_verification_profiles,
    model_release_payload,
    organization_payload,
    reference_pack_payload,
    revoke_model_release,
    update_model_rollout,
    verification_payload,
)
from app.services.audit import record_audit
from app.services.deletion import act_on_deletion_request
from app.services.verification import transition_verification

router = APIRouter(prefix="/admin", tags=["admin"])

_DECISION_TARGET = {
    "approve": "verified",
    "reject": "rejected",
    "expire": "expired",
    "revoke": "revoked",
}


def _require_admin(
    session: Session, principal: AuthPrincipal, settings: Settings
) -> Identity:
    """Admin role is enforced by ``require_roles``; MFA is mandatory for the
    admin console regardless of the professional-MFA policy toggle."""
    ensure_mfa(principal, settings, force=True)
    if not principal.mfa:
        raise ApiError(
            403,
            "mfa_required",
            "Multi-factor authentication is required for this action.",
        )
    return current_identity(session, principal)


def _audit_admin(
    session: Session,
    request: Request,
    actor: Identity,
    action: str,
    entity_type: str,
    entity_id: str,
    reason: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> None:
    record_audit(
        session,
        actor.id,
        action,
        entity_type,
        entity_id,
        request_id=_request_id(request),
        metadata=metadata,
        actor_role="admin",
        outcome="success",
        reason=reason,
    )


# --------------------------------------------------------------------------- #
# Dashboard
# --------------------------------------------------------------------------- #
@router.get("/dashboard")
def get_dashboard(
    request: Request,
    principal: AuthPrincipal = Depends(require_roles("admin")),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        _require_admin(session, principal, settings)
        payload = dashboard_payload(session, settings)
        session.commit()
        return JSONResponse(content=_plain(payload))
    except ApiError:
        session.rollback()
        raise


# --------------------------------------------------------------------------- #
# Verifications
# --------------------------------------------------------------------------- #
@router.get("/verifications")
def list_verifications(
    request: Request,
    principal: AuthPrincipal = Depends(require_roles("admin")),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        _require_admin(session, principal, settings)
        profiles = list_verification_profiles(session)
        identities = {
            identity.id: identity
            for identity in session.scalars(
                select(Identity).where(
                    Identity.id.in_([p.identity_id for p in profiles] or [""])
                )
            )
        }
        payload = [
            verification_payload(session, profile, identities.get(profile.identity_id))
            for profile in profiles
        ]
        session.commit()
        return JSONResponse(content=_plain(payload))
    except ApiError:
        session.rollback()
        raise


@router.get("/verifications/{verification_id}")
def get_verification(
    verification_id: str,
    request: Request,
    principal: AuthPrincipal = Depends(require_roles("admin")),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        _require_admin(session, principal, settings)
        profile = get_verification_profile(session, verification_id)
        if profile is None:
            raise ApiError(
                404, "verification_not_found", "Verification request not found."
            )
        payload = verification_payload(session, profile)
        session.commit()
        return JSONResponse(content=_plain(payload))
    except ApiError:
        session.rollback()
        raise


@router.post("/verifications/{verification_id}/decision")
def decide_verification(
    verification_id: str,
    body: AdminVerificationDecisionRequest,
    request: Request,
    principal: AuthPrincipal = Depends(require_roles("admin")),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> JSONResponse:
    try:
        actor = _require_admin(session, principal, settings)
        replay = _idem_replay(session, actor, idempotency_key, request)
        if replay is not None:
            return replay
        profile = get_verification_profile(session, verification_id)
        if profile is None:
            raise ApiError(
                404, "verification_not_found", "Verification request not found."
            )
        action = body.action.value
        expires_at = body.expires_at
        if action == "approve":
            if expires_at is None:
                raise ApiError(
                    422,
                    "invalid_expiry",
                    "An expiry date is required when approving verification.",
                )
            expiry = (
                expires_at
                if expires_at.tzinfo is not None
                else expires_at.replace(tzinfo=UTC)
            )
            if expiry <= datetime.now(UTC):
                raise ApiError(
                    422,
                    "invalid_expiry",
                    "The expiry date must be in the future.",
                )
            expires_at = expiry
        elif expires_at is not None:
            raise ApiError(
                422,
                "invalid_expiry",
                "An expiry date only applies when approving verification.",
            )
        from_status = profile.status
        profile = transition_verification(
            session,
            profile,
            _DECISION_TARGET[action],
            actor.id,
            body.reason,
            request_id=_request_id(request),
            expires_at=expires_at,
            audit=False,
        )
        _audit_admin(
            session,
            request,
            actor,
            f"verification.{action}",
            "verification",
            profile.id,
            reason=body.reason,
            metadata={
                "from_status": from_status,
                "to_status": _DECISION_TARGET[action],
            },
        )
        payload = verification_payload(session, profile)
        _idem_store(session, actor, idempotency_key, request, 200, payload)
        session.commit()
        return JSONResponse(content=_plain(payload))
    except ApiError:
        session.rollback()
        raise


# --------------------------------------------------------------------------- #
# Model releases
# --------------------------------------------------------------------------- #
@router.get("/models")
def list_models(
    request: Request,
    principal: AuthPrincipal = Depends(require_roles("admin")),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        _require_admin(session, principal, settings)
        rows = list(
            session.scalars(
                select(ModelVersion).order_by(ModelVersion.created_at.desc())
            )
        )
        payload = [model_release_payload(row, settings) for row in rows]
        session.commit()
        return JSONResponse(content=_plain(payload))
    except ApiError:
        session.rollback()
        raise


@router.get("/models/{release_id}")
def get_model(
    release_id: str,
    request: Request,
    principal: AuthPrincipal = Depends(require_roles("admin")),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        _require_admin(session, principal, settings)
        row = session.get(ModelVersion, release_id)
        if row is None:
            raise ApiError(404, "model_not_found", "Model release not found.")
        payload = model_release_payload(row, settings)
        session.commit()
        return JSONResponse(content=_plain(payload))
    except ApiError:
        session.rollback()
        raise


@router.post("/models/{release_id}/rollout")
def update_rollout(
    release_id: str,
    body: AdminModelRolloutRequest,
    request: Request,
    principal: AuthPrincipal = Depends(require_roles("admin")),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> JSONResponse:
    try:
        actor = _require_admin(session, principal, settings)
        replay = _idem_replay(session, actor, idempotency_key, request)
        if replay is not None:
            return replay
        row = session.get(ModelVersion, release_id)
        if row is None:
            raise ApiError(404, "model_not_found", "Model release not found.")
        row = update_model_rollout(session, row, body.rollout_percent)
        _audit_admin(
            session,
            request,
            actor,
            "model.rollout_updated",
            "model_release",
            row.id,
            reason=body.reason,
            metadata={
                "model_id": row.model_id,
                "revision": row.revision,
                "rollout_percent": row.rollout_percent,
                "status": row.status,
            },
        )
        payload = model_release_payload(row, settings)
        _idem_store(session, actor, idempotency_key, request, 200, payload)
        session.commit()
        return JSONResponse(content=_plain(payload))
    except ApiError:
        session.rollback()
        raise


@router.post("/models/{release_id}/revoke")
def revoke_model(
    release_id: str,
    body: AdminModelRevokeRequest,
    request: Request,
    principal: AuthPrincipal = Depends(require_roles("admin")),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> JSONResponse:
    try:
        actor = _require_admin(session, principal, settings)
        replay = _idem_replay(session, actor, idempotency_key, request)
        if replay is not None:
            return replay
        row = session.get(ModelVersion, release_id)
        if row is None:
            raise ApiError(404, "model_not_found", "Model release not found.")
        row = revoke_model_release(
            session, row, body.reason, body.confirm_revision
        )
        _audit_admin(
            session,
            request,
            actor,
            "model.revoked",
            "model_release",
            row.id,
            reason=body.reason,
            metadata={"model_id": row.model_id, "revision": row.revision},
        )
        payload = model_release_payload(row, settings)
        _idem_store(session, actor, idempotency_key, request, 200, payload)
        session.commit()
        return JSONResponse(content=_plain(payload))
    except ApiError:
        session.rollback()
        raise


# --------------------------------------------------------------------------- #
# References / organizations
# --------------------------------------------------------------------------- #
@router.get("/references")
def list_references(
    request: Request,
    principal: AuthPrincipal = Depends(require_roles("admin")),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        _require_admin(session, principal, settings)
        rows = list(
            session.scalars(
                select(ReferenceVersion).order_by(
                    ReferenceVersion.created_at.desc()
                )
            )
        )
        payload = [reference_pack_payload(row) for row in rows]
        session.commit()
        return JSONResponse(content=_plain(payload))
    except ApiError:
        session.rollback()
        raise


@router.get("/organizations")
def list_organizations(
    request: Request,
    principal: AuthPrincipal = Depends(require_roles("admin")),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        _require_admin(session, principal, settings)
        rows = list(
            session.scalars(
                select(Organization).order_by(Organization.name.asc())
            )
        )
        payload = [organization_payload(session, row) for row in rows]
        session.commit()
        return JSONResponse(content=_plain(payload))
    except ApiError:
        session.rollback()
        raise


# --------------------------------------------------------------------------- #
# Audit log
# --------------------------------------------------------------------------- #
@router.get("/audit")
def list_audit(
    request: Request,
    search: str | None = Query(default=None, max_length=200),
    action: str | None = Query(default=None, max_length=128),
    outcome: str | None = Query(default=None, max_length=32),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100, alias="pageSize"),
    principal: AuthPrincipal = Depends(require_roles("admin")),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        _require_admin(session, principal, settings)
        conditions = []
        if action:
            conditions.append(AuditEvent.action == action)
        if outcome:
            conditions.append(AuditEvent.outcome == outcome)
        if search:
            pattern = f"%{search.strip()}%"
            conditions.append(
                or_(
                    AuditEvent.id.ilike(pattern),
                    AuditEvent.action.ilike(pattern),
                    AuditEvent.actor_identity_id.ilike(pattern),
                    AuditEvent.resource_id.ilike(pattern),
                    AuditEvent.reason.ilike(pattern),
                )
            )
        total = session.scalar(
            select(func.count()).select_from(AuditEvent).where(*conditions)
        )
        events = list(
            session.scalars(
                select(AuditEvent)
                .where(*conditions)
                .order_by(AuditEvent.created_at.desc(), AuditEvent.id.desc())
                .limit(page_size)
                .offset((page - 1) * page_size)
            )
        )
        roles = audit_actor_roles(session, events)
        payload = {
            "items": [audit_event_payload(event, roles) for event in events],
            "total": int(total or 0),
            "page": page,
            "pageSize": page_size,
        }
        session.commit()
        return JSONResponse(content=_plain(payload))
    except ApiError:
        session.rollback()
        raise


# --------------------------------------------------------------------------- #
# Deletion requests
# --------------------------------------------------------------------------- #
@router.get("/deletion-requests")
def list_deletion_requests(
    request: Request,
    principal: AuthPrincipal = Depends(require_roles("admin")),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        _require_admin(session, principal, settings)
        rows = list(
            session.scalars(
                select(DeletionRequest).order_by(
                    DeletionRequest.requested_at.desc()
                )
            )
        )
        payload = [deletion_request_payload(row) for row in rows]
        session.commit()
        return JSONResponse(content=_plain(payload))
    except ApiError:
        session.rollback()
        raise


@router.get("/deletion-requests/{deletion_id}")
def get_deletion_request(
    deletion_id: str,
    request: Request,
    principal: AuthPrincipal = Depends(require_roles("admin")),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        _require_admin(session, principal, settings)
        row = session.get(DeletionRequest, deletion_id)
        if row is None:
            raise ApiError(
                404, "deletion_not_found", "Deletion request not found."
            )
        payload = deletion_request_payload(row)
        session.commit()
        return JSONResponse(content=_plain(payload))
    except ApiError:
        session.rollback()
        raise


@router.post("/deletion-requests/{deletion_id}/action")
def act_on_deletion(
    deletion_id: str,
    body: AdminDeletionActionRequest,
    request: Request,
    principal: AuthPrincipal = Depends(require_roles("admin")),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> JSONResponse:
    try:
        actor = _require_admin(session, principal, settings)
        if actor.role != "admin":
            raise ApiError(403, "forbidden", "Admin role required.")
        replay = _idem_replay(session, actor, idempotency_key, request)
        if replay is not None:
            return replay
        row = session.get(DeletionRequest, deletion_id)
        if row is None:
            raise ApiError(
                404, "deletion_not_found", "Deletion request not found."
            )
        action = body.action.value
        # Completion runs inside the subject's RLS context with rowcount
        # assertions (see services.deletion.act_on_deletion_request) and
        # restores the admin context before the audit write below.
        row = act_on_deletion_request(
            session,
            row,
            action,
            actor.id,
            body.note,
            request_id=_request_id(request),
        )
        _audit_admin(
            session,
            request,
            actor,
            f"deletion.{action}",
            "deletion_request",
            row.id,
            reason=body.note,
            metadata={"scope": row.scope, "status": row.status},
        )
        payload = deletion_request_payload(row)
        _idem_store(session, actor, idempotency_key, request, 200, payload)
        session.commit()
        return JSONResponse(content=_plain(payload))
    except ApiError:
        session.rollback()
        raise
