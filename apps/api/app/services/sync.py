"""Offline-first sync (PRD 6): outbox + UUIDs + server version + tombstones.

Explicit conflicts for medical edits -- never last-write-wins. Consent is
re-checked on every upload batch, per change. Every applied change appends
to the sync change log whose ``seq`` is the download cursor.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domain.enums import ConsentScope
from app.domain.models import EncounterVersion, Identity, PatientRecord, SyncChangeLog
from app.errors import ApiError
from app.services.audit import record_audit
from app.services.consent import has_consent, live_grants_for_grantee

_ENCOUNTER_ENTITIES = {"encounter", "encounters", "encounter_version"}


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _as_int(value: Any, default: int) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def apply_sync_batch(
    session: Session,
    identity: Identity,
    changes: list[dict[str, Any]],
    request_id: str | None = None,
) -> dict[str, list[dict[str, Any]]]:
    """Apply a client outbox batch.

    Change keys: entity, entityId, baseVersion (0 = create), version,
    tombstone, payload, patientScope, ownerId (optional, default caller).

    Returns {"applied": [...], "conflicts": [...]}. A conflicted change is
    NOT applied and carries the server version/payload for client-side
    resolution. Consent failure aborts the batch with 403
    ``consent_required`` -- the caller must roll back the transaction.
    """
    applied: list[dict[str, Any]] = []
    conflicts: list[dict[str, Any]] = []

    for change in changes or []:
        if not isinstance(change, dict):
            raise ApiError(422, "invalid_sync_change", "Sync change must be an object.")
        entity = change.get("entity")
        entity_id = change.get("entityId") or change.get("entity_id")
        if not entity or not entity_id:
            raise ApiError(
                422, "invalid_sync_change", "Sync change needs entity and entityId."
            )
        entity = str(entity)
        entity_id = str(entity_id)
        owner_id = str(change.get("ownerId") or change.get("owner_id") or identity.id)
        patient_scope = str(
            change.get("patientScope") or change.get("patient_scope") or owner_id
        )
        base_version = _as_int(change.get("baseVersion", change.get("base_version", 0)), 0)
        client_version = _as_int(change.get("version", base_version + 1), base_version + 1)
        tombstone = bool(change.get("tombstone", False))
        payload = change.get("payload")

        # Consent re-checked per upload (per change), including tombstones:
        # deleting another patient's record is a write.
        if owner_id != identity.id and not has_consent(
            session, owner_id, identity.id, patient_scope, ConsentScope.WRITE_NOTES
        ):
            raise ApiError(
                403,
                "consent_required",
                "No live write_notes consent grant for this patient scope.",
            )

        existing = session.get(PatientRecord, entity_id)
        if existing is not None and (
            existing.owner_identity_id != owner_id
            or existing.patient_scope != patient_scope
        ):
            # Patient-ID swapping attempt: never leak the other record.
            raise ApiError(
                403,
                "patient_access_denied",
                "Record does not belong to this patient scope.",
            )

        if existing is None and base_version != 0:
            conflicts.append(
                {
                    "entity": entity,
                    "entityId": entity_id,
                    "serverVersion": 0,
                    "serverPayload": None,
                    "tombstone": False,
                }
            )
            continue
        if existing is not None and existing.version != base_version:
            conflicts.append(
                {
                    "entity": entity,
                    "entityId": entity_id,
                    "serverVersion": existing.version,
                    "serverPayload": None if existing.tombstone else existing.payload,
                    "tombstone": bool(existing.tombstone),
                }
            )
            continue

        new_version = max(client_version, base_version + 1)
        # Tombstones purge content server-side; deleted PHI is not retained.
        stored_payload: dict[str, Any] = {}
        if not tombstone:
            stored_payload = payload if isinstance(payload, dict) else {}

        if existing is None:
            record = PatientRecord(
                id=entity_id,
                owner_identity_id=owner_id,
                patient_scope=patient_scope,
                entity_type=entity,
                payload=stored_payload,
                version=new_version,
                tombstone=tombstone,
            )
            session.add(record)
        else:
            record = existing
            record.payload = stored_payload
            record.version = new_version
            record.tombstone = tombstone
        session.flush()

        if entity in _ENCOUNTER_ENTITIES:
            session.add(
                EncounterVersion(
                    encounter_id=entity_id,
                    owner_identity_id=owner_id,
                    patient_scope=patient_scope,
                    author_identity_id=identity.id,
                    payload=stored_payload,
                    version=new_version,
                    tombstone=tombstone,
                )
            )

        log = SyncChangeLog(
            owner_identity_id=owner_id,
            patient_scope=patient_scope,
            entity=entity,
            entity_id=entity_id,
            version=new_version,
            tombstone=tombstone,
            payload=None if tombstone else stored_payload,
        )
        session.add(log)
        session.flush()

        record_audit(
            session,
            identity.id,
            "sync.tombstone" if tombstone else "sync.apply",
            entity,
            entity_id,
            request_id=request_id,
            metadata={"version": new_version, "owner_id": owner_id},
        )
        applied.append(
            {
                "entity": entity,
                "entityId": entity_id,
                "version": new_version,
                "tombstone": tombstone,
                "seq": log.seq,
            }
        )

    return {"applied": applied, "conflicts": conflicts}


def changes_since(
    session: Session,
    identity: Identity,
    cursor: int,
    limit: int,
) -> tuple[list[dict[str, Any]], int]:
    """Download page: own changes plus changes covered by a live
    ``read_records`` consent grant to the caller. Returns (changes,
    next_cursor). Change dicts are camelCase SyncChange + patientScope /
    ownerId / seq."""
    limit = max(1, min(int(limit or 100), 500))
    cursor = max(0, int(cursor or 0))

    grants = live_grants_for_grantee(session, identity.id, ConsentScope.READ_RECORDS)
    granted_scopes = {(g.grantor_identity_id, g.patient_scope) for g in grants}
    owner_ids = {identity.id} | {grantor for grantor, _ in granted_scopes}

    collected: list[SyncChangeLog] = []
    scanned_max_seq = cursor
    offset = 0
    chunk_size = max(limit * 2, 100)
    while len(collected) < limit:
        rows = list(
            session.scalars(
                select(SyncChangeLog)
                .where(
                    SyncChangeLog.seq > cursor,
                    SyncChangeLog.owner_identity_id.in_(owner_ids),
                )
                .order_by(SyncChangeLog.seq.asc())
                .offset(offset)
                .limit(chunk_size)
            )
        )
        if not rows:
            break
        offset += len(rows)
        scanned_max_seq = max(scanned_max_seq, rows[-1].seq)
        for row in rows:
            if row.owner_identity_id == identity.id or (
                row.owner_identity_id,
                row.patient_scope,
            ) in granted_scopes:
                collected.append(row)
                if len(collected) >= limit:
                    break
        if len(rows) < chunk_size:
            break

    changes: list[dict[str, Any]] = []
    for row in collected:
        change: dict[str, Any] = {
            "seq": row.seq,
            "entity": row.entity,
            "entityId": row.entity_id,
            "version": row.version,
            "tombstone": bool(row.tombstone),
            "patientScope": row.patient_scope,
            "ownerId": row.owner_identity_id,
            "updatedAt": _iso(row.created_at),
        }
        if row.payload is not None:
            change["payload"] = row.payload
        changes.append(change)

    # Exhausted log: advance past scanned (incl. filtered-out) rows.
    next_cursor = collected[-1].seq if collected and len(collected) >= limit else scanned_max_seq
    return changes, next_cursor
