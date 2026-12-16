"""Admin console API tests: the /admin/* seam for apps/admin.

Shapes asserted here mirror the Zod schemas in apps/admin/src/lib/types.ts.
Synthetic data only.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from conftest import (
    MODEL_ID,
    dev_headers,
    seed_model_version,
    seed_reference_version,
)
from sqlalchemy import select

from app.domain.models import (
    AuditEvent,
    ConsentGrant,
    DeletionRequest,
    DocumentMetadata,
    Entitlement,
    Identity,
    Membership,
    Organization,
    PatientRecord,
    SyncChangeLog,
)

ADMIN = dev_headers("admin-a", ("admin",), mfa=True)
ADMIN_NO_MFA = dev_headers("admin-b", ("admin",), mfa=False)
PATIENT = dev_headers("patient-a", ("patient",), mfa=True)
CLINICIAN = dev_headers("clinician-a", ("clinician",), mfa=True)


def _submit_clinician(client, subject="clinician-a", license_number="EG-9910-1042"):
    headers = dev_headers(subject, ("clinician",), mfa=True)
    response = client.post(
        "/professionals/verification",
        headers=headers,
        json={
            "jurisdiction": "EG",
            "specialty": "internal_medicine",
            "licenseNumber": license_number,
        },
    )
    assert response.status_code == 201, response.text
    listing = client.get("/admin/verifications", headers=ADMIN)
    assert listing.status_code == 200, listing.text
    return listing.json()[0]


def _seed_identity(client, subject="subject-a", role="patient"):
    identity = Identity(
        id=str(uuid.uuid4()),
        oidc_subject=subject,
        email=f"{subject}@example.test",
        display_name="Synthetic Subject",
        role=role,
    )
    with client.session_factory() as session:
        session.add(identity)
        session.commit()
    return identity


def _seed_deletion(client, identity_id, status="pending", scope="account"):
    row = DeletionRequest(
        id=str(uuid.uuid4()),
        identity_id=identity_id,
        scope=scope,
        status=status,
        requested_at=datetime.now(UTC),
    )
    with client.session_factory() as session:
        session.add(row)
        session.commit()
    return row


def _seed_subject_data(client, identity_id):
    """Seed owner-scoped rows that admin-context RLS would hide."""
    record = PatientRecord(
        id=str(uuid.uuid4()),
        owner_identity_id=identity_id,
        patient_scope="self",
        entity_type="observation",
        payload={"marker": "synthetic-phi"},
        version=1,
        tombstone=False,
    )
    document = DocumentMetadata(
        id=str(uuid.uuid4()),
        owner_identity_id=identity_id,
        patient_scope="self",
        kind="lab_report",
        mime_type="application/pdf",
        byte_size=128,
        sha256="a" * 64,
        storage_key=str(uuid.uuid4()),
        version=1,
        tombstone=False,
    )
    grantee = _seed_identity(
        client, f"grantee-{uuid.uuid4().hex[:8]}", role="clinician"
    )
    consent = ConsentGrant(
        id=str(uuid.uuid4()),
        grantor_identity_id=identity_id,
        grantee_identity_id=grantee.id,
        patient_scope="self",
        scopes=["read_records"],
    )
    entitlement = Entitlement(
        id=str(uuid.uuid4()),
        identity_id=identity_id,
        plan="patient_free",
        seats=1,
        status="active",
    )
    with client.session_factory() as session:
        session.add_all([record, document, consent, entitlement])
        session.commit()
    return record, document, consent, entitlement


# --------------------------------------------------------------------------- #
# Auth gates
# --------------------------------------------------------------------------- #
def test_non_admin_forbidden_on_admin_routes(client):
    for path in (
        "/admin/dashboard",
        "/admin/verifications",
        "/admin/models",
        "/admin/references",
        "/admin/organizations",
        "/admin/audit",
        "/admin/deletion-requests",
    ):
        response = client.get(path, headers=PATIENT)
        assert response.status_code == 403, (path, response.text)
        assert response.json()["error"]["code"] == "forbidden"
    # Clinician is not admin either.
    assert client.get("/admin/dashboard", headers=CLINICIAN).status_code == 403
    # Unauthenticated.
    assert client.get("/admin/dashboard").status_code == 401


def test_admin_without_mfa_rejected(client):
    response = client.get("/admin/dashboard", headers=ADMIN_NO_MFA)
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "mfa_required"
    # Mutations too.
    response = client.post(
        "/admin/models/some-id/revoke",
        headers=ADMIN_NO_MFA,
        json={"reason": "safety concern"},
    )
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "mfa_required"


# --------------------------------------------------------------------------- #
# Verifications
# --------------------------------------------------------------------------- #
def test_verification_list_shape_and_masking(client):
    item = _submit_clinician(client)
    assert item["status"] == "pending"
    assert item["jurisdiction"] == "EG"
    assert item["profession"] == "internal_medicine"
    assert item["registerNumberMasked"] == "EG-****-1042"
    assert "9910" not in str(item)  # raw register number never exposed
    assert item["documents"] == []
    assert item["subjectId"]
    detail = client.get(f"/admin/verifications/{item['id']}", headers=ADMIN)
    assert detail.status_code == 200
    assert detail.json()["id"] == item["id"]
    missing = client.get("/admin/verifications/nope", headers=ADMIN)
    assert missing.status_code == 404


def test_verification_decision_approve_happy_path_and_audit(client):
    item = _submit_clinician(client)
    expires = (datetime.now(UTC) + timedelta(days=365)).isoformat()
    response = client.post(
        f"/admin/verifications/{item['id']}/decision",
        headers={**ADMIN, "Idempotency-Key": "decision-1"},
        json={
            "action": "approve",
            "reason": "Register entry confirmed.",
            "expiresAt": expires,
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "verified"
    assert body["decisionReason"] == "Register entry confirmed."
    assert body["reviewedBy"]
    assert body["expiresAt"].startswith(expires[:10])

    # Idempotent replay: same response, no second audit event.
    replay = client.post(
        f"/admin/verifications/{item['id']}/decision",
        headers={**ADMIN, "Idempotency-Key": "decision-1"},
        json={
            "action": "approve",
            "reason": "Register entry confirmed.",
            "expiresAt": expires,
        },
    )
    assert replay.status_code == 200
    assert replay.json() == body
    with client.session_factory() as session:
        events = list(
            session.scalars(
                select(AuditEvent).where(AuditEvent.action == "verification.approve")
            )
        )
    assert len(events) == 1
    assert events[0].actor_role == "admin"
    assert events[0].outcome == "success"
    assert events[0].reason == "Register entry confirmed."
    assert events[0].resource_type == "verification"
    assert events[0].resource_id == item["id"]


def test_verification_decision_invalid_transition_and_validation(client):
    item = _submit_clinician(client)
    # pending -> expire is not an allowed transition.
    response = client.post(
        f"/admin/verifications/{item['id']}/decision",
        headers=ADMIN,
        json={"action": "expire", "reason": "should not work"},
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "invalid_state_transition"
    # Approve requires a future expiry.
    past = (datetime.now(UTC) - timedelta(days=1)).isoformat()
    response = client.post(
        f"/admin/verifications/{item['id']}/decision",
        headers=ADMIN,
        json={"action": "approve", "reason": "ok reason", "expiresAt": past},
    )
    assert response.status_code == 422
    response = client.post(
        f"/admin/verifications/{item['id']}/decision",
        headers=ADMIN,
        json={"action": "approve", "reason": "ok reason"},
    )
    assert response.status_code == 422
    # Reject requires a real reason; expiry must not ride along.
    response = client.post(
        f"/admin/verifications/{item['id']}/decision",
        headers=ADMIN,
        json={"action": "reject", "reason": "x"},
    )
    assert response.status_code == 422
    future = (datetime.now(UTC) + timedelta(days=30)).isoformat()
    response = client.post(
        f"/admin/verifications/{item['id']}/decision",
        headers=ADMIN,
        json={"action": "reject", "reason": "not confirmed", "expiresAt": future},
    )
    assert response.status_code == 422
    # Clean reject works and is terminal for decisions.
    response = client.post(
        f"/admin/verifications/{item['id']}/decision",
        headers=ADMIN,
        json={"action": "reject", "reason": "Register entry not confirmed."},
    )
    assert response.status_code == 200
    assert response.json()["status"] == "rejected"
    response = client.post(
        f"/admin/verifications/{item['id']}/decision",
        headers=ADMIN,
        json={
            "action": "approve",
            "reason": "changed my mind",
            "expiresAt": future,
        },
    )
    assert response.status_code == 409


# --------------------------------------------------------------------------- #
# Model releases
# --------------------------------------------------------------------------- #
def test_model_rollout_validation_and_supersede(client):
    older = seed_model_version(client, revision="2026.11.1")
    newer = seed_model_version(
        client,
        revision="2026.12.1",
        status="draft",
        rollout_percent=0,
        signed_at=datetime.now(UTC) + timedelta(days=1),
    )
    # Out-of-range percent and short reason are 422.
    response = client.post(
        f"/admin/models/{newer.id}/rollout",
        headers=ADMIN,
        json={"rolloutPercent": 101, "reason": "full release"},
    )
    assert response.status_code == 422
    response = client.post(
        f"/admin/models/{newer.id}/rollout",
        headers=ADMIN,
        json={"rolloutPercent": 10, "reason": "x"},
    )
    assert response.status_code == 422
    # Staged rollout.
    response = client.post(
        f"/admin/models/{newer.id}/rollout",
        headers=ADMIN,
        json={"rolloutPercent": 10, "reason": "Staged pilot rollout."},
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "staged"
    assert response.json()["rolloutPercent"] == 10
    # Full release supersedes the older live release.
    response = client.post(
        f"/admin/models/{newer.id}/rollout",
        headers=ADMIN,
        json={"rolloutPercent": 100, "reason": "Pilot clean, full release."},
    )
    assert response.status_code == 200
    assert response.json()["status"] == "released"
    older_now = client.get(f"/admin/models/{older.id}", headers=ADMIN).json()
    assert older_now["status"] == "superseded"
    assert older_now["rolloutPercent"] == 0
    # Superseded is terminal.
    response = client.post(
        f"/admin/models/{older.id}/rollout",
        headers=ADMIN,
        json={"rolloutPercent": 50, "reason": "bring it back"},
    )
    assert response.status_code == 409
    with client.session_factory() as session:
        actions = [
            event.action
            for event in session.scalars(
                select(AuditEvent).where(
                    AuditEvent.action == "model.rollout_updated"
                )
            )
        ]
    assert len(actions) == 2


def test_model_revoke_blocks_manifest_and_chunks(client):
    row = seed_model_version(client)
    assert client.get("/models/manifest").status_code == 200
    response = client.post(
        f"/admin/models/{row.id}/revoke",
        headers={**ADMIN, "Idempotency-Key": "revoke-1"},
        json={"reason": "Safety regression in evaluation."},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "revoked"
    assert body["rolloutPercent"] == 0
    assert body["revokedAt"]
    assert body["revocationReason"] == "Safety regression in evaluation."
    assert body["manifest"]["revoked"] is True
    # Manifest and chunk download now refuse the revoked model.
    manifest = client.get(f"/models/manifest?modelId={MODEL_ID}")
    assert manifest.status_code == 404
    chunk = client.get(
        f"/models/{MODEL_ID}/chunks/0/download-session", headers=PATIENT
    )
    assert chunk.status_code == 404
    # Re-revoke is a conflict; replay with the same key returns the original.
    response = client.post(
        f"/admin/models/{row.id}/revoke",
        headers=ADMIN,
        json={"reason": "again"},
    )
    assert response.status_code == 409
    replay = client.post(
        f"/admin/models/{row.id}/revoke",
        headers={**ADMIN, "Idempotency-Key": "revoke-1"},
        json={"reason": "Safety regression in evaluation."},
    )
    assert replay.status_code == 200
    assert replay.json()["status"] == "revoked"
    with client.session_factory() as session:
        events = list(
            session.scalars(
                select(AuditEvent).where(AuditEvent.action == "model.revoked")
            )
        )
    assert len(events) == 1


def test_model_revoke_confirm_revision_enforced_when_sent(client):
    row = seed_model_version(client)
    response = client.post(
        f"/admin/models/{row.id}/revoke",
        headers=ADMIN,
        json={"reason": "safety issue", "confirmRevision": "wrong-rev"},
    )
    assert response.status_code == 422
    response = client.post(
        f"/admin/models/{row.id}/revoke",
        headers=ADMIN,
        json={"reason": "safety issue", "confirmRevision": row.revision},
    )
    assert response.status_code == 200


# --------------------------------------------------------------------------- #
# References / organizations / audit
# --------------------------------------------------------------------------- #
def test_references_and_organizations_shapes(client):
    seed_reference_version(client)
    response = client.get("/admin/references", headers=ADMIN)
    assert response.status_code == 200
    pack = response.json()[0]
    assert pack["version"] == "2026.12.1"
    assert pack["language"] == "en"
    assert pack["status"] == "published"
    assert pack["chunkCount"] == 0
    assert pack["sha256"]
    assert pack["owner"]

    org = Organization(
        id=str(uuid.uuid4()), name="Synthetic Clinic", jurisdiction="EG"
    )
    member = _seed_identity(client, "member-a", role="clinician")
    with client.session_factory() as session:
        session.add(org)
        session.add(
            Membership(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                identity_id=member.id,
                role="owner",
            )
        )
        session.add(
            Entitlement(
                id=str(uuid.uuid4()),
                identity_id=member.id,
                organization_id=org.id,
                plan="professional",
                seats=5,
                status="active",
            )
        )
        session.commit()
    response = client.get("/admin/organizations", headers=ADMIN)
    assert response.status_code == 200
    payload = response.json()[0]
    assert payload["name"] == "Synthetic Clinic"
    assert payload["jurisdiction"] == "EG"
    assert payload["status"] == "active"
    assert payload["memberCount"] == 1
    assert payload["entitlements"][0]["plan"] == "professional"
    assert payload["entitlements"][0]["seats"] == 5


def test_audit_list_filters_and_pagination(client):
    item = _submit_clinician(client)
    client.post(
        f"/admin/verifications/{item['id']}/decision",
        headers=ADMIN,
        json={"action": "reject", "reason": "Register entry not confirmed."},
    )
    response = client.get("/admin/audit", headers=ADMIN)
    assert response.status_code == 200
    body = response.json()
    assert body["page"] == 1 and body["pageSize"] == 25
    assert body["total"] >= 2
    reject = next(e for e in body["items"] if e["action"] == "verification.reject")
    assert reject["actorRole"] == "admin"
    assert reject["outcome"] == "success"
    assert reject["entityType"] == "verification"
    assert reject["reason"] == "Register entry not confirmed."

    filtered = client.get(
        "/admin/audit?action=verification.reject", headers=ADMIN
    ).json()
    assert filtered["total"] == 1
    searched = client.get("/admin/audit?search=not+confirmed", headers=ADMIN).json()
    assert searched["total"] == 1
    paged = client.get("/admin/audit?page=1&pageSize=1", headers=ADMIN).json()
    assert len(paged["items"]) == 1 and paged["total"] >= 2


# --------------------------------------------------------------------------- #
# Deletion requests
# --------------------------------------------------------------------------- #
def test_deletion_action_legal_hold_then_complete(client):
    identity = _seed_identity(client)
    record, document, consent, entitlement = _seed_subject_data(
        client, identity.id
    )
    row = _seed_deletion(client, identity.id)
    listing = client.get("/admin/deletion-requests", headers=ADMIN).json()
    assert listing[0]["status"] == "pending"
    assert listing[0]["scope"] == "account"
    assert listing[0]["dueAt"]

    # Cannot complete from pending; must start first.
    response = client.post(
        f"/admin/deletion-requests/{row.id}/action",
        headers=ADMIN,
        json={"action": "complete", "note": "done already"},
    )
    assert response.status_code == 409
    # Legal hold blocks completion until released.
    response = client.post(
        f"/admin/deletion-requests/{row.id}/action",
        headers=ADMIN,
        json={"action": "legal_hold", "note": "Court order received."},
    )
    assert response.status_code == 200
    assert response.json()["status"] == "legal_hold"
    response = client.post(
        f"/admin/deletion-requests/{row.id}/action",
        headers=ADMIN,
        json={"action": "complete", "note": "try anyway"},
    )
    assert response.status_code == 409
    # Release hold -> in_progress -> complete runs the account deletion.
    response = client.post(
        f"/admin/deletion-requests/{row.id}/action",
        headers=ADMIN,
        json={"action": "start", "note": "Hold released by counsel."},
    )
    assert response.json()["status"] == "in_progress"
    response = client.post(
        f"/admin/deletion-requests/{row.id}/action",
        headers={**ADMIN, "Idempotency-Key": "deletion-complete-1"},
        json={"action": "complete", "note": "Deletion executed."},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "completed"
    assert body["completedAt"]
    assert body["handledBy"]
    with client.session_factory() as session:
        subject = session.get(Identity, identity.id)
        assert subject.deleted_at is not None
        assert subject.email is None
        record_now = session.get(PatientRecord, record.id)
        assert record_now.tombstone is True
        assert record_now.payload == {}
        assert record_now.version == 2
        document_now = session.get(DocumentMetadata, document.id)
        assert document_now.tombstone is True
        assert document_now.version == 2
        consent_now = session.get(ConsentGrant, consent.id)
        assert consent_now.revoked_at is not None
        entitlement_now = session.get(Entitlement, entitlement.id)
        assert entitlement_now.status == "cancelled"
        sync_rows = list(
            session.scalars(
                select(SyncChangeLog).where(
                    SyncChangeLog.entity_id == record.id
                )
            )
        )
        assert len(sync_rows) == 1
        assert sync_rows[0].tombstone is True
        assert sync_rows[0].payload is None
        events = list(
            session.scalars(
                select(AuditEvent).where(
                    AuditEvent.action.like("deletion.%")
                )
            )
        )
        account_events = list(
            session.scalars(
                select(AuditEvent).where(
                    AuditEvent.action == "account.deleted"
                )
            )
        )
    assert {e.action for e in events} == {
        "deletion.legal_hold",
        "deletion.start",
        "deletion.complete",
    }
    assert len(account_events) == 1
    assert account_events[0].actor_identity_id == identity.id
    # Terminal: no further actions (new idempotency key).
    response = client.post(
        f"/admin/deletion-requests/{row.id}/action",
        headers=ADMIN,
        json={"action": "start", "note": "reopen please"},
    )
    assert response.status_code == 409


def test_deletion_connected_data_tombstones_records_and_consents(client):
    identity = _seed_identity(client, "subject-connected")
    record, document, consent, entitlement = _seed_subject_data(
        client, identity.id
    )
    row = _seed_deletion(client, identity.id, scope="connected_data")
    start = client.post(
        f"/admin/deletion-requests/{row.id}/action",
        headers=ADMIN,
        json={"action": "start", "note": "Starting scoped deletion."},
    )
    assert start.status_code == 200, start.text
    complete = client.post(
        f"/admin/deletion-requests/{row.id}/action",
        headers=ADMIN,
        json={"action": "complete", "note": "Connected data deleted."},
    )
    assert complete.status_code == 200, complete.text
    assert complete.json()["status"] == "completed"
    with client.session_factory() as session:
        subject = session.get(Identity, identity.id)
        assert subject.deleted_at is None
        record_now = session.get(PatientRecord, record.id)
        assert record_now.tombstone is True
        assert record_now.payload == {}
        document_now = session.get(DocumentMetadata, document.id)
        assert document_now.tombstone is True
        consent_now = session.get(ConsentGrant, consent.id)
        assert consent_now.revoked_at is not None
        entitlement_now = session.get(Entitlement, entitlement.id)
        assert entitlement_now.status == "active"
        sync_rows = list(
            session.scalars(
                select(SyncChangeLog).where(
                    SyncChangeLog.entity_id == record.id
                )
            )
        )
        assert len(sync_rows) == 1
        assert sync_rows[0].tombstone is True


def test_deletion_reject_path(client):
    identity = _seed_identity(client, "subject-b")
    row = _seed_deletion(client, identity.id, scope="connected_data")
    response = client.post(
        f"/admin/deletion-requests/{row.id}/action",
        headers=ADMIN,
        json={"action": "reject", "note": "Identity could not be verified."},
    )
    assert response.status_code == 200
    assert response.json()["status"] == "rejected"
    detail = client.get(f"/admin/deletion-requests/{row.id}", headers=ADMIN)
    assert detail.json()["note"] == "Identity could not be verified."


# --------------------------------------------------------------------------- #
# Dashboard
# --------------------------------------------------------------------------- #
def test_dashboard_counts_are_real(client):
    _submit_clinician(client, "clinician-a")
    _submit_clinician(client, "clinician-b", "EG-7710-7781")
    listing = client.get("/admin/verifications", headers=ADMIN).json()
    assert len(listing) == 2
    target = listing[0]
    expires = (datetime.now(UTC) + timedelta(days=365)).isoformat()
    client.post(
        f"/admin/verifications/{target['id']}/decision",
        headers=ADMIN,
        json={"action": "approve", "reason": "Confirmed.", "expiresAt": expires},
    )
    identity = _seed_identity(client, "subject-c")
    _seed_deletion(client, identity.id)
    org = Organization(id=str(uuid.uuid4()), name="Synthetic Org", jurisdiction="EG")
    suspended = Organization(
        id=str(uuid.uuid4()),
        name="Suspended Org",
        jurisdiction="EG",
        status="suspended",
    )
    with client.session_factory() as session:
        session.add_all([org, suspended])
        session.commit()
    seed_model_version(client)

    response = client.get("/admin/dashboard", headers=ADMIN)
    assert response.status_code == 200
    body = response.json()
    assert body["pendingVerifications"] == 1
    assert body["verifiedProfessionals"] == 1
    assert body["pendingDeletions"] == 1
    assert body["activeOrganizations"] == 1
    assert len(body["modelReleases"]) == 1
    assert body["modelReleases"][0]["modelId"] == MODEL_ID
    assert 1 <= len(body["recentAudit"]) <= 5
    assert body["recentAudit"][0]["action"]
