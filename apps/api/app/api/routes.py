"""API v1 routes (PRD v2 §API). Router has NO prefix; ``app.main`` mounts it.

Transaction ownership: routes own the transaction. Services flush but do not
commit; every mutating route commits on success and rolls back on ApiError.

Authorization notes:
- Role/MFA/consent/org checks are enforced here via services, never by
  trusting client-supplied ids. ``ownerId``/``patientScope`` from the client
  are only ever *requests* that must pass ``require_patient_access`` (or the
  sync service's per-upload consent re-check) when they name someone else.
- Document download for a non-owner without consent returns
  404 ``document_not_found`` (not 403) so document ids cannot be probed for
  existence. Sync uploads for another owner without consent return 403 from
  the sync service, since the caller explicitly named that owner.
- Sync conflicts are explicit: 409 with ``{applied, conflicts}``; there is
  no last-write-wins on medical records.
- There is deliberately NO /chat/completions route: inference is on-device.
"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime
from enum import Enum
from typing import Any

from fastapi import APIRouter, Depends, Header, Path, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.schemas import (
    AppointmentCreateRequest,
    ConsentCreateRequest,
    DocumentUploadSessionRequest,
    SyncBatchRequest,
    VerificationReviewRequest,
    VerificationSubmitRequest,
)
from app.auth.dependencies import ensure_mfa, get_principal, optional_principal, require_roles
from app.auth.principal import AuthPrincipal
from app.config import Settings, get_settings_dep
from app.db import get_db_dep, set_identity_context
from app.domain.models import (
    Appointment,
    ConsentGrant,
    DocumentMetadata,
    Entitlement,
    Identity,
)
from app.errors import ApiError
from app.repositories.repositories import (
    get_or_create_identity,
    get_professional_profile,
    latest_model_version,
    latest_reference_version,
    list_memberships,
)
from app.services.audit import record_audit
from app.services.authorization import require_org_member, require_patient_access
from app.services.consent import create_consent, revoke_consent
from app.services.deletion import delete_account
from app.services.idempotency import get_stored_response, store_response
from app.services.manifest import model_manifest_payload, reference_manifest_payload
from app.services.r2 import document_key, model_chunk_key, presign_r2_url
from app.services.sync import apply_sync_batch, changes_since
from app.services.verification import (
    status_payload,
    submit_verification,
    transition_verification,
)

router = APIRouter(tags=["api-v1"])

PRESIGN_EXPIRES_SECONDS = 900


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def iso(value: Any) -> str | None:
    """Datetime -> ISO8601 UTC with trailing Z. Naive values are assumed UTC."""
    if value is None:
        return None
    if isinstance(value, str):
        return value
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        formatted: str = value.astimezone(UTC).isoformat().replace("+00:00", "Z")
        return formatted
    result: str = str(value)
    return result


def _plain(value: Any) -> Any:
    """Make a value JSON-serializable (uuid/enum/datetime/dict/list/row)."""
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, datetime):
        return iso(value)
    if isinstance(value, dict):
        return {str(k): _plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    return str(value)


def _camel(name: str) -> str:
    head, *tail = name.split("_")
    return head + "".join(part[:1].upper() + part[1:] for part in tail)


def _row_payload(row: Any, fields: list[str] | None = None) -> dict[str, Any]:
    """Serialize an ORM row (or dict) to camelCase, ISO8601-Z payload."""
    if isinstance(row, dict):
        return {_camel(str(k)): _plain(v) for k, v in row.items()}
    if fields is None:
        table = getattr(row, "__table__", None)
        fields = [c.name for c in table.columns] if table is not None else []
    return {_camel(f): _plain(getattr(row, f, None)) for f in fields}


def _make(model: Any, **kwargs: Any) -> Any:
    """Instantiate an ORM model with only the kwargs it actually has columns
    for, so route code is resilient to optional column naming."""
    table = getattr(model, "__table__", None)
    if table is not None:
        allowed = {c.name for c in table.columns}
        kwargs = {k: v for k, v in kwargs.items() if k in allowed}
        for key, value in list(kwargs.items()):
            col = table.columns.get(key)
            if col is not None and isinstance(value, uuid.UUID) and \
                    col.type.__class__.__name__ in ("String", "Text", "VARCHAR"):
                kwargs[key] = str(value)
    return model(**kwargs)


def _request_id(request: Request) -> str | None:
    return request.headers.get("x-request-id") or getattr(
        request.state, "request_id", None
    )


def current_identity(session: Session, principal: AuthPrincipal) -> Identity:
    """Resolve (creating on first sight) the caller's identity and set the
    transaction-local identity context used by Postgres RLS."""
    identity = get_or_create_identity(session, principal)
    if getattr(identity, "deleted_at", None) is not None:
        raise ApiError(403, "account_deleted", "This account has been deleted.")
    set_identity_context(session, identity.id, getattr(principal, "org_id", None))
    return identity


def _audit(
    session: Session,
    request: Request,
    actor_id: Any,
    action: str,
    resource_type: str,
    resource_id: Any = None,
    org_id: Any = None,
) -> None:
    # Metadata intentionally empty: no PHI in audit payloads from routes.
    record_audit(
        session,
        actor_id,
        action,
        resource_type,
        resource_id=str(resource_id) if resource_id is not None else None,
        org_id=org_id,
        request_id=_request_id(request),
        metadata=None,
    )


def _commit(session: Session) -> None:
    session.commit()


# --- idempotency ----------------------------------------------------------- #
def _idem_replay(
    session: Session, identity: Identity, key: str | None, request: Request
) -> JSONResponse | None:
    if not key:
        return None
    stored = get_stored_response(
        session, identity.id, key, request.method, request.url.path
    )
    if stored is None:
        return None
    status, body = stored
    if isinstance(body, str):
        try:
            body = json.loads(body)
        except (ValueError, TypeError):
            body = {"result": body}
    return JSONResponse(status_code=status, content=_plain(body))


def _idem_store(
    session: Session,
    identity: Identity,
    key: str | None,
    request: Request,
    status: int,
    body: dict[str, Any],
) -> None:
    if key:
        store_response(
            session, identity.id, key, request.method, request.url.path, status, _plain(body)
        )


# --- payload builders ------------------------------------------------------ #
def _status_dict(profile: Any) -> dict[str, Any]:
    if profile is None:
        return {"status": "not_submitted"}
    payload = status_payload(profile)
    if isinstance(payload, dict):
        return {_camel(str(k)): _plain(v) for k, v in payload.items()}
    return {"status": _plain(payload)}


def _profile_for(session: Session, identity_id: Any) -> Any:
    try:
        return get_professional_profile(session, identity_id)
    except TypeError:
        return get_professional_profile(session, str(identity_id))


def _consent_payload(grant: Any) -> dict[str, Any]:
    payload = _row_payload(
        grant,
        [
            "id",
            "grantor_identity_id",
            "grantee_identity_id",
            "patient_scope",
            "scopes",
            "created_at",
            "expires_at",
            "revoked_at",
        ],
    )
    # Contract naming (packages/contracts ConsentGrantSchema) alongside the
    # domain naming: grantorId/granteeId and scope (singular) as an alias.
    payload["grantorId"] = payload.pop("grantorIdentityId", payload.get("grantorId"))
    payload["granteeId"] = payload.pop("granteeIdentityId", payload.get("granteeId"))
    scopes = payload.get("scopes") or payload.get("scope") or []
    payload["scopes"] = _plain(scopes)
    payload["scope"] = payload["scopes"]
    return payload


def _appointment_payload(appt: Any) -> dict[str, Any]:
    payload = _row_payload(
        appt,
        [
            "id",
            "patient_identity_id",
            "clinician_identity_id",
            "organization_id",
            "starts_at",
            "ends_at",
            "status",
            "reason_code",
            "created_at",
        ],
    )
    payload["patientId"] = payload.pop("patientIdentityId", None)
    payload["clinicianId"] = payload.pop("clinicianIdentityId", None)
    return payload


def _bucket(settings: Settings, kind: str) -> str:
    names = (
        ["r2_bucket_models", "r2_model_bucket", "r2_models_bucket", "r2_bucket"]
        if kind == "model"
        else [
            "r2_bucket_documents",
            "r2_documents_bucket",
            "r2_document_bucket",
            "r2_health_bucket",
            "r2_private_bucket",
            "r2_bucket",
        ]
    )
    for name in names:
        value = getattr(settings, name, None)
        if value:
            return str(value)
    return "medora-models" if kind == "model" else "medora-documents"


class _ChangeInput(dict):
    """Sync change passed to the sync service as both a mapping and an
    attribute object, with camelCase and snake_case keys, so the service
    contract is honoured whichever access style it uses."""

    def __getattr__(self, name: str) -> Any:
        try:
            return self[name]
        except KeyError as exc:
            raise AttributeError(name) from exc


def _change_input(change: Any) -> _ChangeInput:
    data = {
        "entity": change.entity,
        "entity_id": change.entity_id,
        "entityId": change.entity_id,
        "base_version": change.base_version,
        "baseVersion": change.base_version,
        "version": change.version,
        "tombstone": change.tombstone,
        "payload": change.payload,
        "patient_scope": change.patient_scope,
        "patientScope": change.patient_scope,
        "owner_id": change.owner_id,
        "ownerId": change.owner_id,
    }
    return _ChangeInput(data)


def _sync_change_payload(change: Any) -> dict[str, Any]:
    if isinstance(change, dict):
        raw = {_camel(str(k)): _plain(v) for k, v in change.items()}
    else:
        raw = _row_payload(
            change,
            [
                "seq",
                "owner_identity_id",
                "patient_scope",
                "entity",
                "entity_id",
                "version",
                "tombstone",
                "payload",
                "created_at",
                "updated_at",
            ],
        )
    if "ownerIdentityId" in raw:
        raw["ownerId"] = raw.pop("ownerIdentityId")
    raw.setdefault("tombstone", False)
    return raw


def _get_by_id(session: Session, model: Any, raw_id: str) -> Any:
    """Load by primary key, respecting whether the id column is a UUID type
    or a plain string (both appear in SQLAlchemy designs)."""
    table = getattr(model, "__table__", None)
    col_type = table.c.id.type if table is not None and "id" in table.c else None
    if col_type is not None and col_type.__class__.__name__ in ("String", "Text", "VARCHAR"):
        return session.execute(
            select(model).where(model.id == raw_id)
        ).scalars().first()
    try:
        return session.get(model, uuid.UUID(raw_id))
    except (ValueError, TypeError):
        return None


# --------------------------------------------------------------------------- #
# Manifests (optional auth: guests may check for model/reference updates)
# --------------------------------------------------------------------------- #
@router.get("/models/manifest")
def get_model_manifest(
    request: Request,
    model_id: str | None = Query(default=None, alias="modelId"),
    principal: AuthPrincipal | None = Depends(optional_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    row = latest_model_version(session, model_id)
    if row is None:
        raise ApiError(404, "manifest_not_found", "No model manifest is published.")
    return JSONResponse(content=_plain(model_manifest_payload(row, settings)))


@router.get("/references/manifest")
def get_reference_manifest(
    request: Request,
    pack_id: str | None = Query(default=None, alias="packId"),
    locale: str | None = Query(default=None),
    principal: AuthPrincipal | None = Depends(optional_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    row = latest_reference_version(session, pack_id, locale)
    if row is None:
        raise ApiError(404, "manifest_not_found", "No reference manifest is published.")
    return JSONResponse(content=_plain(reference_manifest_payload(row, settings)))


# --------------------------------------------------------------------------- #
# Identity
# --------------------------------------------------------------------------- #
@router.get("/me")
def get_me(
    request: Request,
    principal: AuthPrincipal = Depends(get_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        identity = current_identity(session, principal)
        profile = _profile_for(session, identity.id)
        memberships = list_memberships(session, identity.id)
        entitlements: list[Any] = []
        table = getattr(Entitlement, "__table__", None)
        if table is not None:
            owner_col = next(
                (c for c in ("identity_id", "owner_identity_id", "subject_id")
                 if c in table.columns),
                None,
            )
            if owner_col:
                entitlements = list(
                    session.execute(
                        select(Entitlement).where(
                            getattr(Entitlement, owner_col) == identity.id
                        )
                    ).scalars()
                )
        role = _plain(getattr(identity, "role", None)) or (
            principal.roles[0] if principal.roles else "patient"
        )
        body = {
            "id": str(identity.id),
            "subject": getattr(identity, "oidc_subject", principal.subject),
            "email": getattr(identity, "email", principal.email),
            "displayName": getattr(identity, "display_name", None),
            "role": role,
            "roles": list(principal.roles),
            "mfa": bool(principal.mfa),
            "professionalStatus": _status_dict(profile),
            "memberships": [
                {
                    "organizationId": _plain(getattr(m, "organization_id", None)),
                    "role": _plain(getattr(m, "role", None)),
                }
                for m in (memberships or [])
            ],
            "entitlements": [_row_payload(e) for e in entitlements],
        }
        _commit(session)  # persist first-sight identity creation
        return JSONResponse(content=body)
    except ApiError:
        session.rollback()
        raise


@router.delete("/account")
def delete_my_account(
    request: Request,
    principal: AuthPrincipal = Depends(get_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        identity = current_identity(session, principal)
        result = delete_account(session, identity, request_id=_request_id(request))
        if isinstance(result, dict):
            request_id = result.get("deletionRequestId") or result.get("id")
        elif isinstance(result, (str, uuid.UUID)):
            request_id = result
        else:
            request_id = getattr(result, "id", None)
        _commit(session)
        return JSONResponse(
            content={
                "status": "deleted",
                "deletionRequestId": str(request_id) if request_id else None,
            }
        )
    except ApiError:
        session.rollback()
        raise


# --------------------------------------------------------------------------- #
# Professional verification
# --------------------------------------------------------------------------- #
@router.post("/professionals/verification", status_code=201)
def submit_professional_verification(
    body: VerificationSubmitRequest,
    request: Request,
    principal: AuthPrincipal = Depends(get_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> JSONResponse:
    try:
        # Submitting for professional status is itself clinician intent, so
        # MFA is required here regardless of the caller's current role.
        ensure_mfa(principal, settings, force=True)
        identity = current_identity(session, principal)
        replay = _idem_replay(session, identity, idempotency_key, request)
        if replay is not None:
            return replay
        profile = submit_verification(
            session, identity, body.jurisdiction, body.specialty, body.license_number
        )
        payload = _status_dict(profile)
        _audit(session, request, identity.id, "professional.verification_submitted",
               "professional_profile", getattr(profile, "id", identity.id))
        _idem_store(session, identity, idempotency_key, request, 201, payload)
        _commit(session)
        return JSONResponse(status_code=201, content=payload)
    except ApiError:
        session.rollback()
        raise


@router.get("/professionals/status")
def get_professional_status(
    request: Request,
    principal: AuthPrincipal = Depends(get_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        identity = current_identity(session, principal)
        payload = _status_dict(_profile_for(session, identity.id))
        _commit(session)
        return JSONResponse(content=payload)
    except ApiError:
        session.rollback()
        raise


@router.post("/professionals/{identity_id}/review")
def review_professional(
    identity_id: str,
    body: VerificationReviewRequest,
    request: Request,
    principal: AuthPrincipal = Depends(require_roles("admin")),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    """Admin extension beyond the PRD P0 list: the only way the verification
    state machine reaches verified/rejected/revoked/expired. Admin + MFA."""
    try:
        ensure_mfa(principal, settings)
        actor = current_identity(session, principal)
        target = _get_by_id(session, Identity, identity_id)
        if target is None:
            target = session.execute(
                select(Identity).where(Identity.oidc_subject == identity_id)
            ).scalars().first()
        profile = _profile_for(session, target.id) if target is not None else None
        if profile is None:
            raise ApiError(
                404, "professional_not_found", "No professional profile for that identity."
            )
        profile = transition_verification(
            session, profile, body.decision.value, actor.id, body.reason
        ) or profile
        payload = _status_dict(profile)
        _audit(session, request, actor.id, "professional.verification_reviewed",
               "professional_profile", getattr(profile, "id", identity_id))
        _commit(session)
        return JSONResponse(content=payload)
    except ApiError:
        session.rollback()
        raise


# --------------------------------------------------------------------------- #
# Consents
# --------------------------------------------------------------------------- #
@router.post("/consents", status_code=201)
def create_consent_route(
    body: ConsentCreateRequest,
    request: Request,
    principal: AuthPrincipal = Depends(get_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> JSONResponse:
    try:
        identity = current_identity(session, principal)
        replay = _idem_replay(session, identity, idempotency_key, request)
        if replay is not None:
            return replay
        grant = create_consent(
            session,
            identity,
            body.grantee_id,
            body.patient_scope,
            [s.value for s in body.scopes],
            body.expires_at,
        )
        payload = _consent_payload(grant)
        _audit(session, request, identity.id, "consent.created", "consent_grant",
               getattr(grant, "id", None))
        _idem_store(session, identity, idempotency_key, request, 201, payload)
        _commit(session)
        return JSONResponse(status_code=201, content=payload)
    except ApiError:
        session.rollback()
        raise


@router.get("/consents")
def list_consents(
    request: Request,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    principal: AuthPrincipal = Depends(get_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        identity = current_identity(session, principal)
        condition = or_(
            ConsentGrant.grantor_identity_id == identity.id,
            ConsentGrant.grantee_identity_id == identity.id,
        )
        total = session.execute(
            select(func.count()).select_from(ConsentGrant).where(condition)
        ).scalar_one()
        query = select(ConsentGrant).where(condition)
        if hasattr(ConsentGrant, "created_at"):
            query = query.order_by(ConsentGrant.created_at.desc())
        rows = list(session.execute(query.limit(limit).offset(offset)).scalars())
        _commit(session)
        return JSONResponse(
            content={
                "items": [_consent_payload(r) for r in rows],
                "total": int(total),
                "limit": limit,
                "offset": offset,
            }
        )
    except ApiError:
        session.rollback()
        raise


@router.post("/consents/{id}/revoke")
def revoke_consent_route(
    id: str,
    request: Request,
    principal: AuthPrincipal = Depends(get_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        identity = current_identity(session, principal)
        grant = _get_by_id(session, ConsentGrant, id)
        if grant is None:
            raise ApiError(404, "consent_not_found", "Consent grant not found.")
        if str(grant.grantor_identity_id) != str(identity.id):
            raise ApiError(403, "forbidden", "Only the grantor can revoke this consent.")
        grant = revoke_consent(session, grant, identity.id) or grant
        payload = _consent_payload(grant)
        _audit(session, request, identity.id, "consent.revoked", "consent_grant", grant.id)
        _commit(session)
        return JSONResponse(content=payload)
    except ApiError:
        session.rollback()
        raise


# --------------------------------------------------------------------------- #
# Sync (explicit conflicts, tombstones, consent re-check per upload)
# --------------------------------------------------------------------------- #
@router.get("/sync/changes")
def get_sync_changes(
    request: Request,
    cursor: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
    principal: AuthPrincipal = Depends(get_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        identity = current_identity(session, principal)
        changes, next_cursor = changes_since(session, identity, cursor, limit)
        _commit(session)
        return JSONResponse(
            content={
                "changes": [_sync_change_payload(c) for c in (changes or [])],
                "nextCursor": int(next_cursor) if next_cursor is not None else cursor,
            }
        )
    except ApiError:
        session.rollback()
        raise


@router.post("/sync/batch")
def post_sync_batch(
    body: SyncBatchRequest,
    request: Request,
    principal: AuthPrincipal = Depends(get_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> JSONResponse:
    try:
        identity = current_identity(session, principal)
        replay = _idem_replay(session, identity, idempotency_key, request)
        if replay is not None:
            return replay
        result = apply_sync_batch(
            session,
            identity,
            [_change_input(c) for c in body.changes],
            request_id=_request_id(request),
        )
        applied = _plain(result.get("applied", []) if isinstance(result, dict) else [])
        conflicts = _plain(result.get("conflicts", []) if isinstance(result, dict) else [])
        if isinstance(applied, list):
            applied = [
                _sync_change_payload(a)
                if not isinstance(a, (str, int))
                else a
                for a in applied
            ]
        if isinstance(conflicts, list):
            conflicts = [
                _sync_change_payload(c) if isinstance(c, dict) else _plain(c)
                for c in conflicts
            ]
        payload = {"applied": applied, "conflicts": conflicts}
        has_conflicts = bool(conflicts) and (
            len(conflicts) > 0 if hasattr(conflicts, "__len__") else conflicts > 0
        )
        status = 409 if has_conflicts else 200
        if has_conflicts:
            payload["error"] = {
                "code": "sync_conflict",
                "message": "One or more changes conflict with the server version; "
                           "no last-write-wins was applied.",
            }
        _idem_store(session, identity, idempotency_key, request, status, payload)
        _commit(session)
        return JSONResponse(status_code=status, content=payload)
    except ApiError:
        session.rollback()
        raise


# --------------------------------------------------------------------------- #
# Documents (private R2, opaque keys, short-lived presigned URLs)
# --------------------------------------------------------------------------- #
@router.post("/documents/upload-session", status_code=201)
def create_document_upload_session(
    body: DocumentUploadSessionRequest,
    request: Request,
    principal: AuthPrincipal = Depends(get_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        identity = current_identity(session, principal)
        owner_id = body.owner_id or str(identity.id)
        if str(owner_id) != str(identity.id):
            require_patient_access(
                session, identity, owner_id, body.patient_scope, "write_notes"
            )
        document_id = uuid.uuid4()
        storage_key = document_key(owner_id, str(document_id))
        # Presign first: if R2 is not configured the service raises 503 and
        # no orphan metadata row is created.
        upload_url = presign_r2_url(
            settings,
            _bucket(settings, "documents"),
            storage_key,
            expires_seconds=PRESIGN_EXPIRES_SECONDS,
            method="PUT",
        )
        document = _make(
            DocumentMetadata,
            id=document_id,
            owner_identity_id=owner_id,
            patient_scope=body.patient_scope,
            kind=body.kind.value,
            mime_type=body.mime_type,
            byte_size=body.byte_size,
            sha256=body.sha256,
            storage_key=storage_key,
            version=1,
            tombstone=False,
        )
        session.add(document)
        session.flush()
        _audit(session, request, identity.id, "document.upload_session_created",
               "document", document_id)
        _commit(session)
        return JSONResponse(
            status_code=201,
            content={
                "documentId": str(document_id),
                "uploadUrl": upload_url,
                "storageKey": storage_key,
                "expiresInSeconds": PRESIGN_EXPIRES_SECONDS,
            },
        )
    except ApiError:
        session.rollback()
        raise


@router.get("/documents/{id}/download-session")
def create_document_download_session(
    id: str,
    request: Request,
    principal: AuthPrincipal = Depends(get_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        identity = current_identity(session, principal)
        document = _get_by_id(session, DocumentMetadata, id)
        if document is None or getattr(document, "tombstone", False):
            raise ApiError(404, "document_not_found", "Document not found.")
        if str(document.owner_identity_id) != str(identity.id):
            try:
                require_patient_access(
                    session,
                    identity,
                    document.owner_identity_id,
                    document.patient_scope,
                    "read_documents",
                )
            except ApiError:
                # Do not leak existence to unauthorized callers (ID probing).
                raise ApiError(404, "document_not_found", "Document not found.") from None
        download_url = presign_r2_url(
            settings,
            _bucket(settings, "documents"),
            document.storage_key,
            expires_seconds=PRESIGN_EXPIRES_SECONDS,
            method="GET",
        )
        _audit(session, request, identity.id, "document.download_session_created",
               "document", document.id)
        _commit(session)
        return JSONResponse(
            content={
                "documentId": str(document.id),
                "downloadUrl": download_url,
                "expiresInSeconds": PRESIGN_EXPIRES_SECONDS,
            }
        )
    except ApiError:
        session.rollback()
        raise


# --------------------------------------------------------------------------- #
# Appointments
# --------------------------------------------------------------------------- #
@router.post("/appointments", status_code=201)
def create_appointment(
    body: AppointmentCreateRequest,
    request: Request,
    principal: AuthPrincipal = Depends(get_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> JSONResponse:
    try:
        if body.ends_at <= body.starts_at:
            raise ApiError(
                422, "invalid_appointment_range", "endsAt must be after startsAt."
            )
        identity = current_identity(session, principal)
        replay = _idem_replay(session, identity, idempotency_key, request)
        if replay is not None:
            return replay
        if body.organization_id:
            require_org_member(session, identity.id, body.organization_id)
        appointment = _make(
            Appointment,
            id=uuid.uuid4(),
            patient_identity_id=identity.id,
            clinician_identity_id=body.clinician_id,
            organization_id=body.organization_id,
            starts_at=body.starts_at,
            ends_at=body.ends_at,
            status="requested",  # domain default (AppointmentStatus.REQUESTED)
            reason_code=body.reason_code,
        )
        session.add(appointment)
        session.flush()
        payload = _appointment_payload(appointment)
        _audit(session, request, identity.id, "appointment.created", "appointment",
               appointment.id, org_id=body.organization_id)
        _idem_store(session, identity, idempotency_key, request, 201, payload)
        _commit(session)
        return JSONResponse(status_code=201, content=payload)
    except ApiError:
        session.rollback()
        raise


@router.get("/appointments")
def list_appointments(
    request: Request,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    status: str | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        identity = current_identity(session, principal)
        condition = or_(
            Appointment.patient_identity_id == identity.id,
            Appointment.clinician_identity_id == identity.id,
        )
        if status:
            condition = condition & (Appointment.status == status)
        total = session.execute(
            select(func.count()).select_from(Appointment).where(condition)
        ).scalar_one()
        query = select(Appointment).where(condition)
        if hasattr(Appointment, "starts_at"):
            query = query.order_by(Appointment.starts_at.asc())
        rows = list(session.execute(query.limit(limit).offset(offset)).scalars())
        _commit(session)
        return JSONResponse(
            content={
                "items": [_appointment_payload(r) for r in rows],
                "total": int(total),
                "limit": limit,
                "offset": offset,
            }
        )
    except ApiError:
        session.rollback()
        raise


# --------------------------------------------------------------------------- #
# Model chunk download (authorized, audited, presigned; model bucket only)
# --------------------------------------------------------------------------- #
@router.get("/models/{model_id}/chunks/{index}/download-session")
def create_model_chunk_download_session(
    model_id: str,
    request: Request,
    index: int = Path(ge=0),
    principal: AuthPrincipal = Depends(get_principal),
    session: Session = Depends(get_db_dep),
    settings: Settings = Depends(get_settings_dep),
) -> JSONResponse:
    try:
        identity = current_identity(session, principal)
        row = latest_model_version(session, model_id)
        if row is None:
            raise ApiError(404, "manifest_not_found", "No such model is published.")
        revision = str(getattr(row, "revision", "latest"))
        key = model_chunk_key(model_id, revision, index)
        download_url = presign_r2_url(
            settings,
            _bucket(settings, "model"),
            key,
            expires_seconds=PRESIGN_EXPIRES_SECONDS,
            method="GET",
        )
        _audit(session, request, identity.id, "model.chunk_download_session_created",
               "model_version", getattr(row, "id", model_id))
        _commit(session)
        return JSONResponse(
            content={
                "modelId": model_id,
                "revision": revision,
                "index": index,
                "downloadUrl": download_url,
                "expiresInSeconds": PRESIGN_EXPIRES_SECONDS,
            }
        )
    except ApiError:
        session.rollback()
        raise
