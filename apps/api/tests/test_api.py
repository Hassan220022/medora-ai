"""API v1 behaviour tests. Synthetic data only, no network, deterministic.

Covers the PRD v2 security test list for the API surface: role escalation,
patient-ID swapping, stale/revoked consent, plus sync conflicts/tombstones,
idempotency, manifests, documents, appointments, deletion and rate limits.
"""

from __future__ import annotations

import uuid
from typing import Any

from conftest import (
    MODEL_ID,
    PACK_ID,
    SHA_A,
    dev_headers,
    seed_model_version,
    seed_reference_version,
)
from fastapi.testclient import TestClient

ALL_SCOPES = ["read_records", "read_documents", "write_notes", "share_export"]


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def err_code(response: Any) -> str:
    body = response.json()
    for candidate in (
        body.get("code"),
        (body.get("error") or {}).get("code") if isinstance(body.get("error"), dict) else None,
        (body.get("detail") or {}).get("code") if isinstance(body.get("detail"), dict) else None,
    ):
        if candidate:
            return str(candidate)
    return ""


def me(client: TestClient, subject: str, roles=("patient",), mfa: bool = True) -> dict:
    response = client.get("/me", headers=dev_headers(subject, roles, mfa=mfa))
    assert response.status_code == 200, response.text
    return response.json()


def status_of(body: dict) -> str:
    value = body.get("status", body)
    if isinstance(value, dict):
        return str(value.get("status"))
    return str(value)


def grant_consent(client, grantor: str, grantee_id: str, scopes=ALL_SCOPES, **kw):
    response = client.post(
        "/consents",
        headers=dev_headers(grantor),
        json={"granteeId": grantee_id, "patientScope": "self", "scopes": list(scopes)},
        **kw,
    )
    assert response.status_code == 201, response.text
    return response.json()


def sync_change(entity_id: str, version: int, base: int, marker: str,
                tombstone: bool = False, owner_id: str | None = None) -> dict:
    change = {
        "entity": "patient_record",
        "entityId": entity_id,
        "baseVersion": base,
        "version": version,
        "tombstone": tombstone,
        "payload": None if tombstone else {"title": "synthetic", "marker": marker},
        "patientScope": "self",
    }
    if owner_id:
        change["ownerId"] = owner_id
    return change


def post_sync(client, subject: str, changes: list[dict], **kw):
    return client.post(
        "/sync/batch", headers=dev_headers(subject), json={"changes": changes}, **kw
    )


# --------------------------------------------------------------------------- #
# Health / auth gates
# --------------------------------------------------------------------------- #
def test_health_and_ready(client):
    raw = TestClient(client.app_ref)
    for path in ("/health", "/ready"):
        response = raw.get(path)
        if response.status_code == 404:  # mounted under the api prefix
            response = client.get(path)
        assert response.status_code == 200, (path, response.text)
        body = response.json()
        if isinstance(body, dict) and "status" in body:
            assert str(body["status"]).lower() in {"ok", "ready", "healthy"}


def test_me_requires_auth(client):
    response = client.get("/me")
    assert response.status_code == 401, response.text


def test_identity_sync_sets_rls_identity_before_flush(client, monkeypatch):
    """P0 regression: app.identity_id must be set before any identity flush.

    On Neon, identities_update requires id = current_setting('app.identity_id');
    a flush before the setting makes the UPDATE match 0 rows (StaleDataError).
    SQLite does not enforce RLS, so we assert the call ordering directly.
    """
    from sqlalchemy import event
    from sqlalchemy.orm import Session as SASession

    from app.domain.models import Identity
    from app.repositories import repositories as repo

    state: dict[str, Any] = {"identity_id": None, "violations": []}

    def fake_set_rls_setting(session, name, value):
        if name == "app.identity_id":
            state["identity_id"] = value

    monkeypatch.setattr(repo, "set_rls_setting", fake_set_rls_setting)

    def before_flush(session, flush_context, instances):
        for obj in list(session.new) + list(session.dirty):
            if isinstance(obj, Identity) and state["identity_id"] != obj.id:
                state["violations"].append((obj.id, state["identity_id"]))

    event.listen(SASession, "before_flush", before_flush)
    try:
        me(client, "rls-order-subject", roles=("patient",))
        # Second login updates the existing identity (the 500 path).
        me(client, "rls-order-subject", roles=("clinician",))
    finally:
        event.remove(SASession, "before_flush", before_flush)

    assert state["identity_id"] is not None
    assert state["violations"] == []


def test_me_shape(client):
    body = me(client, "patient-a")
    assert body["id"]
    assert body["email"] == "patient-a@example.test"
    assert "patient" in body["roles"]
    assert status_of(body["professionalStatus"]) == "not_submitted"
    assert body["memberships"] == []
    assert body["entitlements"] == []


def test_dev_auth_disabled_rejects_dev_headers(make_client):
    locked = make_client(dev_auth_enabled=False)
    response = locked.get("/me", headers=dev_headers("patient-a"))
    assert response.status_code == 401, response.text


def test_patient_cannot_review_professionals(client):
    clinician = me(client, "clinician-a", roles=("clinician",))
    response = client.post(
        f"/professionals/{clinician['id']}/review",
        headers=dev_headers("patient-a", ("patient",)),
        json={"decision": "verified"},
    )
    assert response.status_code == 403, response.text


def test_clinician_without_mfa_cannot_submit_verification(client):
    response = client.post(
        "/professionals/verification",
        headers=dev_headers("clinician-a", ("clinician",), mfa=False),
        json={"jurisdiction": "EG", "specialty": "internal_medicine",
              "licenseNumber": "SYNTH-001"},
    )
    assert response.status_code == 403, response.text
    assert err_code(response) == "mfa_required"


# --------------------------------------------------------------------------- #
# Professional verification state machine
# --------------------------------------------------------------------------- #
def test_verification_flow_and_invalid_transition(client):
    clinician_headers = dev_headers("clinician-a", ("clinician",), mfa=True)
    clinician = me(client, "clinician-a", roles=("clinician",))

    submitted = client.post(
        "/professionals/verification",
        headers=clinician_headers,
        json={"jurisdiction": "EG", "specialty": "internal_medicine",
              "licenseNumber": "SYNTH-001"},
    )
    assert submitted.status_code == 201, submitted.text
    assert status_of(submitted.json()) == "pending"

    status = client.get("/professionals/status", headers=clinician_headers)
    assert status.status_code == 200
    assert status_of(status.json()) == "pending"

    reviewed = client.post(
        f"/professionals/{clinician['id']}/review",
        headers=dev_headers("admin-a", ("admin",), mfa=True),
        json={"decision": "verified", "reason": "synthetic register check"},
    )
    assert reviewed.status_code == 200, reviewed.text
    assert status_of(reviewed.json()) == "verified"

    status = client.get("/professionals/status", headers=clinician_headers)
    assert status_of(status.json()) == "verified"

    # verified -> rejected is not a legal transition (revoke/expire are).
    invalid = client.post(
        f"/professionals/{clinician['id']}/review",
        headers=dev_headers("admin-a", ("admin",), mfa=True),
        json={"decision": "rejected"},
    )
    assert invalid.status_code == 409, invalid.text


# --------------------------------------------------------------------------- #
# Manifests
# --------------------------------------------------------------------------- #
def test_manifests_unseeded_404(client):
    for path in ("/models/manifest", "/references/manifest"):
        response = client.get(path)
        assert response.status_code == 404, (path, response.text)
        assert err_code(response) == "manifest_not_found"


def test_model_manifest_seeded_and_signature_verifies(client):
    from app.services.manifest import verify_manifest_signature

    seed_model_version(client)
    response = client.get("/models/manifest", params={"modelId": MODEL_ID})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["modelId"] == MODEL_ID
    assert body["revision"]
    signature = body.get("signature")
    assert signature, body
    unsigned = {k: v for k, v in body.items() if k != "signature"}
    assert verify_manifest_signature(unsigned, signature, "test-signing-key")


def test_reference_manifest_seeded(client):
    seed_reference_version(client)
    response = client.get(
        "/references/manifest", params={"packId": PACK_ID, "locale": "en"}
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert PACK_ID in str(body)


def test_model_chunk_download_session(client):
    seed_model_version(client)
    me(client, "patient-a")
    response = client.get(
        f"/models/{MODEL_ID}/chunks/0/download-session",
        headers=dev_headers("patient-a"),
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert "signature" in body["downloadUrl"].lower()
    assert body["expiresInSeconds"] == 900
    # Unauthenticated chunk download is refused.
    assert client.get(f"/models/{MODEL_ID}/chunks/0/download-session").status_code == 401


# --------------------------------------------------------------------------- #
# Consent + patient-ID swapping
# --------------------------------------------------------------------------- #
def test_consent_create_list_revoke(client):
    a = me(client, "patient-a")
    b = me(client, "patient-b")
    grant = grant_consent(client, "patient-a", b["id"])
    assert grant["grantorId"] == a["id"]
    assert grant["granteeId"] == b["id"]
    assert set(grant["scopes"]) == set(ALL_SCOPES)
    assert grant["revokedAt"] is None

    listed = client.get("/consents", headers=dev_headers("patient-b"))
    assert listed.status_code == 200
    assert listed.json()["total"] == 1

    # Grantee cannot revoke someone else's grant.
    forbidden = client.post(
        f"/consents/{grant['id']}/revoke", headers=dev_headers("patient-b")
    )
    assert forbidden.status_code == 403, forbidden.text

    revoked = client.post(
        f"/consents/{grant['id']}/revoke", headers=dev_headers("patient-a")
    )
    assert revoked.status_code == 200, revoked.text
    assert revoked.json()["revokedAt"] is not None


def test_revoked_consent_blocks_sync_upload_for_other_owner(client):
    a = me(client, "patient-a")
    b = me(client, "patient-b")
    grant = grant_consent(client, "patient-a", b["id"])

    entity_id = str(uuid.uuid4())
    allowed = post_sync(
        client, "patient-b",
        [sync_change(entity_id, 1, 0, "with-consent", owner_id=a["id"])],
    )
    assert allowed.status_code == 200, allowed.text

    client.post(f"/consents/{grant['id']}/revoke", headers=dev_headers("patient-a"))

    blocked = post_sync(
        client, "patient-b",
        [sync_change(str(uuid.uuid4()), 1, 0, "after-revoke", owner_id=a["id"])],
    )
    assert blocked.status_code == 403, blocked.text


def test_patient_id_swapping_sync_without_consent(client):
    a = me(client, "patient-a")
    me(client, "patient-b")
    response = post_sync(
        client, "patient-b",
        [sync_change(str(uuid.uuid4()), 1, 0, "swap", owner_id=a["id"])],
    )
    assert response.status_code == 403, response.text


def test_patient_id_swapping_document_download_is_404(client):
    me(client, "patient-a")
    me(client, "patient-b")
    upload = client.post(
        "/documents/upload-session",
        headers=dev_headers("patient-a"),
        json={"patientScope": "self", "kind": "lab_report",
              "mimeType": "application/pdf", "byteSize": 2048, "sha256": SHA_A},
    )
    assert upload.status_code == 201, upload.text
    assert upload.json()["documentId"]

    swapped = client.get(
        f"/documents/{id}/download-session",
        headers=dev_headers("patient-b"),
    )
    # 404, not 403: existence of another patient's document is not leaked.
    assert swapped.status_code == 404, swapped.text
    assert err_code(swapped) == "document_not_found"


# --------------------------------------------------------------------------- #
# Sync: apply, conflict (no LWW), tombstone propagation
# --------------------------------------------------------------------------- #
def test_sync_apply_conflict_and_tombstone(client):
    me(client, "patient-a")
    entity_id = str(uuid.uuid4())

    created = post_sync(client, "patient-a", [sync_change(entity_id, 1, 0, "v1")])
    assert created.status_code == 200, created.text
    assert created.json()["conflicts"] in ([], 0)

    updated = post_sync(client, "patient-a", [sync_change(entity_id, 2, 1, "v2")])
    assert updated.status_code == 200, updated.text

    # Stale writer based on v1 must conflict explicitly, never overwrite v2.
    stale = post_sync(client, "patient-a", [sync_change(entity_id, 2, 1, "stale")])
    assert stale.status_code == 409, stale.text
    assert stale.json()["conflicts"]

    changes = client.get(
        "/sync/changes", params={"cursor": 0, "limit": 100},
        headers=dev_headers("patient-a"),
    )
    assert changes.status_code == 200, changes.text
    markers = [
        (c.get("payload") or {}).get("marker")
        for c in changes.json()["changes"]
        if c.get("entityId") == entity_id
    ]
    assert "v2" in markers
    assert "stale" not in markers
    next_cursor = changes.json()["nextCursor"]
    assert next_cursor > 0

    deleted = post_sync(
        client, "patient-a",
        [sync_change(entity_id, 3, 2, "gone", tombstone=True)],
    )
    assert deleted.status_code == 200, deleted.text

    tail = client.get(
        "/sync/changes", params={"cursor": next_cursor, "limit": 100},
        headers=dev_headers("patient-a"),
    )
    tombstones = [
        c for c in tail.json()["changes"]
        if c.get("entityId") == entity_id and c.get("tombstone")
    ]
    assert tombstones, tail.text


def test_sync_changes_isolated_per_user(client):
    me(client, "patient-a")
    me(client, "patient-b")
    post_sync(client, "patient-a", [sync_change(str(uuid.uuid4()), 1, 0, "a-only")])
    changes = client.get("/sync/changes", headers=dev_headers("patient-b"))
    assert changes.status_code == 200
    markers = [(c.get("payload") or {}).get("marker") for c in changes.json()["changes"]]
    assert "a-only" not in markers


# --------------------------------------------------------------------------- #
# Idempotency
# --------------------------------------------------------------------------- #
def test_idempotency_replay_consent(client):
    me(client, "patient-a")
    b = me(client, "patient-b")
    headers = {**dev_headers("patient-a"), "Idempotency-Key": "consent-key-1"}
    body = {"granteeId": b["id"], "patientScope": "self", "scopes": ALL_SCOPES}
    first = client.post("/consents", headers=headers, json=body)
    second = client.post("/consents", headers=headers, json=body)
    assert first.status_code == second.status_code == 201
    assert first.json()["id"] == second.json()["id"]

    listed = client.get("/consents", headers=dev_headers("patient-a"))
    assert listed.json()["total"] == 1


# --------------------------------------------------------------------------- #
# Documents
# --------------------------------------------------------------------------- #
def test_document_upload_and_download_sessions(client):
    me(client, "patient-a")
    upload = client.post(
        "/documents/upload-session",
        headers=dev_headers("patient-a"),
        json={"patientScope": "self", "kind": "lab_report",
              "mimeType": "application/pdf", "byteSize": 2048, "sha256": SHA_A},
    )
    assert upload.status_code == 201, upload.text
    body = upload.json()
    assert "signature" in body["uploadUrl"].lower()
    assert body["expiresInSeconds"] == 900
    # Opaque storage key: no email, subject or other PHI in the key.
    assert "@" not in body["storageKey"]
    assert "patient-a" not in body["storageKey"]
    assert "example.test" not in body["storageKey"]

    download = client.get(
        f"/documents/{body['documentId']}/download-session",
        headers=dev_headers("patient-a"),
    )
    assert download.status_code == 200, download.text
    assert "signature" in download.json()["downloadUrl"].lower()


# --------------------------------------------------------------------------- #
# Appointments
# --------------------------------------------------------------------------- #
def _appointment(day: int, start: str = "09:00:00", end: str = "09:30:00") -> dict:
    return {
        "startsAt": f"2027-01-{day:02d}T{start}Z",
        "endsAt": f"2027-01-{day:02d}T{end}Z",
        "reasonCode": "follow_up",
    }


def test_appointments_create_list_isolation_pagination(client):
    me(client, "patient-a")
    me(client, "patient-b")
    for day in (10, 11, 12):
        created = client.post(
            "/appointments", headers=dev_headers("patient-a"), json=_appointment(day)
        )
        assert created.status_code == 201, created.text
        assert created.json()["startsAt"].endswith("Z")
    client.post("/appointments", headers=dev_headers("patient-b"), json=_appointment(10))

    page1 = client.get(
        "/appointments", params={"limit": 2, "offset": 0},
        headers=dev_headers("patient-a"),
    )
    assert page1.status_code == 200
    assert page1.json()["total"] == 3
    assert len(page1.json()["items"]) == 2

    page2 = client.get(
        "/appointments", params={"limit": 2, "offset": 2},
        headers=dev_headers("patient-a"),
    )
    assert len(page2.json()["items"]) == 1
    ids = {i["id"] for i in page1.json()["items"]} | {i["id"] for i in page2.json()["items"]}
    assert len(ids) == 3

    other = client.get("/appointments", headers=dev_headers("patient-b"))
    assert other.json()["total"] == 1


def test_appointment_invalid_range_422(client):
    me(client, "patient-a")
    response = client.post(
        "/appointments",
        headers=dev_headers("patient-a"),
        json=_appointment(10, start="09:30:00", end="09:00:00"),
    )
    assert response.status_code == 422, response.text


# --------------------------------------------------------------------------- #
# Account deletion
# --------------------------------------------------------------------------- #
def test_account_deletion_then_me_forbidden(client):
    me(client, "patient-a")
    deleted = client.delete("/account", headers=dev_headers("patient-a"))
    assert deleted.status_code == 200, deleted.text
    assert deleted.json()["status"] == "deleted"
    assert deleted.json()["deletionRequestId"]

    after = client.get("/me", headers=dev_headers("patient-a"))
    assert after.status_code == 403, after.text
    assert err_code(after) == "account_deleted"


# --------------------------------------------------------------------------- #
# Rate limiting + OpenAPI surface
# --------------------------------------------------------------------------- #
def test_rate_limit_returns_429(make_client):
    limited = make_client(rate_limit_per_minute=3)
    statuses = [
        limited.get("/me", headers=dev_headers("patient-a")).status_code
        for _ in range(12)
    ]
    assert 429 in statuses, statuses


def test_openapi_contains_prd_paths_and_no_chat(client):
    raw = TestClient(client.app_ref)
    response = raw.get("/openapi.json")
    assert response.status_code == 200, response.text
    paths = {
        path[len(client.api_prefix):] if client.api_prefix and path.startswith(client.api_prefix)
        else path
        for path in response.json()["paths"]
    }
    expected = {
        "/models/manifest",
        "/references/manifest",
        "/me",
        "/professionals/verification",
        "/professionals/status",
        "/account",
        "/consents",
        "/consents/{id}/revoke",
        "/sync/changes",
        "/sync/batch",
        "/documents/upload-session",
        "/documents/{id}/download-session",
        "/appointments",
    }
    assert expected <= paths, expected - paths
    assert not any("chat" in path for path in paths)
    assert "/chat/completions" not in paths
