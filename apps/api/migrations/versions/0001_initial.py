"""Initial schema: all Medora AI tables + PostgreSQL RLS.

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-15

NOTE on create_all: this initial revision builds tables from the ORM
metadata for reliability across SQLite (dev/tests) and PostgreSQL (Neon).
That is acceptable ONLY for the initial revision. Once this revision has
run anywhere real, freeze it: later schema changes must be new revisions
with explicit op.create_table / op.add_column calls, because create_all
here would otherwise silently absorb future model changes on fresh
databases while existing databases never see them.

RLS (PostgreSQL only, guarded by dialect): ENABLE + FORCE row level
security on every table. Policies key off transaction-local settings set
by the application per request:
  app.identity_id        -- authenticated identity UUID
  app.org_id             -- active organization (optional)
  app.oidc_subject       -- bootstrap identity lookup/insert
  app.refresh_token_hash -- bootstrap refresh rotation (hash only)
  app.refresh_family_id  -- family-wide refresh revocation
Admin access is derived from the caller's own identity row
(role='admin'), never from a client-settable flag. Admins get NO blanket
access to patient records/documents/sync data. The same policies are
maintained as standalone SQL in infra/neon/02_rls_policies.sql.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0001_initial"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_CTX = "nullif(current_setting('app.identity_id', true), '')"
_SUBJECT = "nullif(current_setting('app.oidc_subject', true), '')"
# SECURITY DEFINER helper (created in _apply_rls): deriving admin from the
# caller's own identity row inside the identities policy itself would
# recurse, so all policies call this function instead.
_ADMIN = "medora_is_admin()"


def _consent(table: str, scope: str) -> str:
    return (
        f"EXISTS (SELECT 1 FROM consent_grants cg "
        f"WHERE cg.grantor_identity_id = {table}.owner_identity_id "
        f"AND cg.grantee_identity_id = {_CTX} "
        f"AND cg.patient_scope = {table}.patient_scope "
        f"AND cg.revoked_at IS NULL "
        f"AND (cg.expires_at IS NULL OR cg.expires_at > now()) "
        f"AND cg.scopes @> '[\"{scope}\"]'::jsonb)"
    )


# (table, policy, command, USING expr or None, WITH CHECK expr or None)
_POLICIES: list[tuple[str, str, str, str | None, str | None]] = [
    # identities: own row, bootstrap by subject, deleted-subject tombstone.
    (
        "identities", "identities_select", "SELECT",
        f"id = {_CTX} OR oidc_subject = {_SUBJECT} OR oidc_subject = "
        f"'deleted:' || encode(sha256(convert_to({_SUBJECT}, 'UTF8')), 'hex') "
        f"OR {_ADMIN}",
        None,
    ),
    (
        "identities", "identities_insert", "INSERT", None,
        f"oidc_subject = {_SUBJECT}",
    ),
    (
        "identities", "identities_update", "UPDATE",
        f"id = {_CTX} OR {_ADMIN}", f"id = {_CTX} OR {_ADMIN}",
    ),
    # professional verification: owner or admin reviewer.
    (
        "professional_profiles", "professional_profiles_all", "ALL",
        f"identity_id = {_CTX} OR {_ADMIN}", f"identity_id = {_CTX} OR {_ADMIN}",
    ),
    (
        "verification_events", "verification_events_select", "SELECT",
        "EXISTS (SELECT 1 FROM professional_profiles pp "
        f"WHERE pp.id = verification_events.profile_id "
        f"AND (pp.identity_id = {_CTX})) OR actor_identity_id = {_CTX} OR {_ADMIN}",
        None,
    ),
    (
        "verification_events", "verification_events_insert", "INSERT", None,
        f"actor_identity_id = {_CTX} OR {_ADMIN}",
    ),
    # organizations / memberships.
    (
        "organizations", "organizations_select", "SELECT",
        f"{_ADMIN} OR EXISTS (SELECT 1 FROM memberships m "
        f"WHERE m.organization_id = organizations.id AND m.identity_id = {_CTX})",
        None,
    ),
    (
        "organizations", "organizations_insert", "INSERT", None,
        f"{_CTX} IS NOT NULL",
    ),
    (
        "organizations", "organizations_update", "UPDATE",
        f"{_ADMIN} OR EXISTS (SELECT 1 FROM memberships m "
        f"WHERE m.organization_id = organizations.id AND m.identity_id = {_CTX} "
        "AND m.role IN ('owner', 'admin'))",
        f"{_ADMIN} OR EXISTS (SELECT 1 FROM memberships m "
        f"WHERE m.organization_id = organizations.id AND m.identity_id = {_CTX} "
        "AND m.role IN ('owner', 'admin'))",
    ),
    (
        "memberships", "memberships_select", "SELECT",
        f"identity_id = {_CTX} OR {_ADMIN}", None,
    ),
    (
        "memberships", "memberships_insert", "INSERT", None,
        f"identity_id = {_CTX} OR {_ADMIN}",
    ),
    (
        "memberships", "memberships_update", "UPDATE",
        f"{_ADMIN}", f"{_ADMIN}",
    ),
    (
        "memberships", "memberships_delete", "DELETE",
        f"identity_id = {_CTX} OR {_ADMIN}", None,
    ),
    # consent grants: grantor/grantee read, grantor writes/revokes.
    (
        "consent_grants", "consent_grants_select", "SELECT",
        f"grantor_identity_id = {_CTX} OR grantee_identity_id = {_CTX}", None,
    ),
    (
        "consent_grants", "consent_grants_insert", "INSERT", None,
        f"grantor_identity_id = {_CTX}",
    ),
    (
        "consent_grants", "consent_grants_update", "UPDATE",
        f"grantor_identity_id = {_CTX} OR grantee_identity_id = {_CTX}",
        f"grantor_identity_id = {_CTX} OR grantee_identity_id = {_CTX}",
    ),
    # catalogs: readable by the app role, writable by admins only.
    ("model_versions", "model_versions_select", "SELECT", "true", None),
    ("model_versions", "model_versions_write", "INSERT", None, _ADMIN),
    ("model_versions", "model_versions_update", "UPDATE", _ADMIN, _ADMIN),
    ("reference_versions", "reference_versions_select", "SELECT", "true", None),
    ("reference_versions", "reference_versions_write", "INSERT", None, _ADMIN),
    ("reference_versions", "reference_versions_update", "UPDATE", _ADMIN, _ADMIN),
    # entitlements / deletion / idempotency: own rows (admin for support).
    (
        "entitlements", "entitlements_select", "SELECT",
        f"identity_id = {_CTX} OR {_ADMIN}", None,
    ),
    ("entitlements", "entitlements_write", "INSERT", None, _ADMIN),
    ("entitlements", "entitlements_update", "UPDATE",
     f"identity_id = {_CTX} OR {_ADMIN}", f"identity_id = {_CTX} OR {_ADMIN}"),
    (
        "deletion_requests", "deletion_requests_all", "ALL",
        f"identity_id = {_CTX} OR {_ADMIN}", f"identity_id = {_CTX} OR {_ADMIN}",
    ),
    (
        "idempotency_keys", "idempotency_keys_all", "ALL",
        f"identity_id = {_CTX}", f"identity_id = {_CTX}",
    ),
    # audit: append-only for the app role (no UPDATE/DELETE policy = deny).
    (
        "audit_events", "audit_events_select", "SELECT",
        f"actor_identity_id = {_CTX} OR {_ADMIN}", None,
    ),
    (
        "audit_events", "audit_events_insert", "INSERT", None,
        f"actor_identity_id = {_CTX} OR actor_identity_id IS NULL",
    ),
    # patient data: owner, or live consent grant. No admin blanket access.
    (
        "patient_records", "patient_records_select", "SELECT",
        f"owner_identity_id = {_CTX} OR {_consent('patient_records', 'read_records')}",
        None,
    ),
    (
        "patient_records", "patient_records_insert", "INSERT", None,
        f"owner_identity_id = {_CTX} OR {_consent('patient_records', 'write_notes')}",
    ),
    (
        "patient_records", "patient_records_update", "UPDATE",
        f"owner_identity_id = {_CTX} OR {_consent('patient_records', 'write_notes')}",
        f"owner_identity_id = {_CTX} OR {_consent('patient_records', 'write_notes')}",
    ),
    (
        "encounter_versions", "encounter_versions_select", "SELECT",
        f"owner_identity_id = {_CTX} OR {_consent('encounter_versions', 'read_records')}",
        None,
    ),
    (
        "encounter_versions", "encounter_versions_insert", "INSERT", None,
        f"owner_identity_id = {_CTX} OR {_consent('encounter_versions', 'write_notes')}",
    ),
    (
        "document_metadata", "document_metadata_select", "SELECT",
        f"owner_identity_id = {_CTX} OR {_consent('document_metadata', 'read_documents')}",
        None,
    ),
    (
        "document_metadata", "document_metadata_insert", "INSERT", None,
        f"owner_identity_id = {_CTX} OR {_consent('document_metadata', 'write_notes')}",
    ),
    (
        "document_metadata", "document_metadata_update", "UPDATE",
        f"owner_identity_id = {_CTX} OR {_consent('document_metadata', 'write_notes')}",
        f"owner_identity_id = {_CTX} OR {_consent('document_metadata', 'write_notes')}",
    ),
    # sync log: append-only.
    (
        "sync_change_log", "sync_change_log_select", "SELECT",
        f"owner_identity_id = {_CTX} OR {_consent('sync_change_log', 'read_records')}",
        None,
    ),
    (
        "sync_change_log", "sync_change_log_insert", "INSERT", None,
        f"owner_identity_id = {_CTX} OR {_consent('sync_change_log', 'write_notes')}",
    ),
    # appointments: patient, clinician, or admin.
    (
        "appointments", "appointments_select", "SELECT",
        f"patient_identity_id = {_CTX} OR clinician_identity_id = {_CTX} OR {_ADMIN}",
        None,
    ),
    (
        "appointments", "appointments_insert", "INSERT", None,
        f"patient_identity_id = {_CTX} OR clinician_identity_id = {_CTX} OR {_ADMIN}",
    ),
    (
        "appointments", "appointments_update", "UPDATE",
        f"patient_identity_id = {_CTX} OR clinician_identity_id = {_CTX} OR {_ADMIN}",
        f"patient_identity_id = {_CTX} OR clinician_identity_id = {_CTX} OR {_ADMIN}",
    ),
    # refresh tokens: own rows, or bootstrap by presented-token hash/family.
    (
        "refresh_token_families", "refresh_token_families_select", "SELECT",
        f"identity_id = {_CTX} OR token_hash = "
        "nullif(current_setting('app.refresh_token_hash', true), '') OR "
        "family_id = nullif(current_setting('app.refresh_family_id', true), '')",
        None,
    ),
    (
        "refresh_token_families", "refresh_token_families_insert", "INSERT", None,
        f"identity_id = {_CTX}",
    ),
    (
        "refresh_token_families", "refresh_token_families_update", "UPDATE",
        f"identity_id = {_CTX} OR token_hash = "
        "nullif(current_setting('app.refresh_token_hash', true), '') OR "
        "family_id = nullif(current_setting('app.refresh_family_id', true), '')",
        f"identity_id = {_CTX} OR token_hash = "
        "nullif(current_setting('app.refresh_token_hash', true), '') OR "
        "family_id = nullif(current_setting('app.refresh_family_id', true), '')",
    ),
]

_TABLES = sorted({table for table, *_ in _POLICIES})


def _apply_rls() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return
    op.execute(
        """
        CREATE OR REPLACE FUNCTION medora_is_admin() RETURNS boolean
        LANGUAGE sql STABLE SECURITY DEFINER
        SET search_path = public
        SET row_security = off
        AS $$
          SELECT EXISTS (
            SELECT 1 FROM identities
            WHERE id = nullif(current_setting('app.identity_id', true), '')
              AND role = 'admin'
          )
        $$
        """
    )
    op.execute("REVOKE ALL ON FUNCTION medora_is_admin() FROM PUBLIC")
    op.execute(
        """
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'medora_app') THEN
            GRANT EXECUTE ON FUNCTION medora_is_admin() TO medora_app;
          END IF;
        END
        $$
        """
    )
    for table in _TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
    for table, policy, command, using, check in _POLICIES:
        clauses = ""
        if using is not None:
            clauses += f" USING ({using})"
        if check is not None:
            clauses += f" WITH CHECK ({check})"
        op.execute(f"DROP POLICY IF EXISTS {policy} ON {table}")
        op.execute(
            f"CREATE POLICY {policy} ON {table} FOR {command}{clauses}"
        )


def upgrade() -> None:
    from app.db import Base
    from app.domain import models  # noqa: F401  (registers all tables)

    Base.metadata.create_all(bind=op.get_bind())
    _apply_rls()


def downgrade() -> None:
    from app.db import Base
    from app.domain import models  # noqa: F401

    # Policies drop with their tables.
    Base.metadata.drop_all(bind=op.get_bind())
    if op.get_bind().dialect.name == "postgresql":
        op.execute("DROP FUNCTION IF EXISTS medora_is_admin()")
