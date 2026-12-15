-- Medora AI -- Row Level Security policies (Neon PostgreSQL).
--
-- Standalone mirror of the policies created by Alembic revision
-- 0001_initial (apps/api/migrations/versions/0001_initial.py). Keep the two
-- in sync: change the migration for new environments, apply this file to
-- repair/verify an existing environment. Idempotent: safe to re-run.
--
-- Run as medora_migrator (table owner) on the DIRECT connection.
-- The application role (medora_app) must NOT own these tables and must NOT
-- have BYPASSRLS. FORCE RLS means even the owner is subject to policies
-- for data queries (DDL/migrations are unaffected).
--
-- Transaction-local settings set by the API per request:
--   app.identity_id        authenticated identity UUID
--   app.org_id             active organization (optional)
--   app.oidc_subject       bootstrap identity lookup/insert
--   app.refresh_token_hash bootstrap refresh rotation (SHA-256 hash only)
--   app.refresh_family_id  family-wide refresh revocation
-- Admin is derived from the caller's own identity row (role='admin') via
-- medora_is_admin(); admins have NO blanket access to patient records,
-- documents, or sync data. Audit and sync logs are append-only for the
-- app role (no UPDATE/DELETE policy = denied).

BEGIN;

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
$$;
REVOKE ALL ON FUNCTION medora_is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION medora_is_admin() TO medora_app;


ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointments FORCE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
ALTER TABLE consent_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent_grants FORCE ROW LEVEL SECURITY;
ALTER TABLE deletion_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE deletion_requests FORCE ROW LEVEL SECURITY;
ALTER TABLE document_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_metadata FORCE ROW LEVEL SECURITY;
ALTER TABLE encounter_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE encounter_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE entitlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE entitlements FORCE ROW LEVEL SECURITY;
ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE idempotency_keys FORCE ROW LEVEL SECURITY;
ALTER TABLE identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE identities FORCE ROW LEVEL SECURITY;
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;
ALTER TABLE model_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE model_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
ALTER TABLE patient_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_records FORCE ROW LEVEL SECURITY;
ALTER TABLE professional_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE professional_profiles FORCE ROW LEVEL SECURITY;
ALTER TABLE reference_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE reference_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE refresh_token_families ENABLE ROW LEVEL SECURITY;
ALTER TABLE refresh_token_families FORCE ROW LEVEL SECURITY;
ALTER TABLE sync_change_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_change_log FORCE ROW LEVEL SECURITY;
ALTER TABLE verification_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE verification_events FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS identities_select ON identities;
CREATE POLICY identities_select ON identities FOR SELECT
  USING (id = nullif(current_setting('app.identity_id', true), '') OR oidc_subject = nullif(current_setting('app.oidc_subject', true), '') OR oidc_subject = 'deleted:' || encode(sha256(convert_to(nullif(current_setting('app.oidc_subject', true), ''), 'UTF8')), 'hex') OR medora_is_admin());

DROP POLICY IF EXISTS identities_insert ON identities;
CREATE POLICY identities_insert ON identities FOR INSERT
  WITH CHECK (oidc_subject = nullif(current_setting('app.oidc_subject', true), ''));

DROP POLICY IF EXISTS identities_update ON identities;
CREATE POLICY identities_update ON identities FOR UPDATE
  USING (id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin())
  WITH CHECK (id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin());

DROP POLICY IF EXISTS professional_profiles_all ON professional_profiles;
CREATE POLICY professional_profiles_all ON professional_profiles FOR ALL
  USING (identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin())
  WITH CHECK (identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin());

DROP POLICY IF EXISTS verification_events_select ON verification_events;
CREATE POLICY verification_events_select ON verification_events FOR SELECT
  USING (EXISTS (SELECT 1 FROM professional_profiles pp WHERE pp.id = verification_events.profile_id AND (pp.identity_id = nullif(current_setting('app.identity_id', true), ''))) OR actor_identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin());

DROP POLICY IF EXISTS verification_events_insert ON verification_events;
CREATE POLICY verification_events_insert ON verification_events FOR INSERT
  WITH CHECK (actor_identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin());

DROP POLICY IF EXISTS organizations_select ON organizations;
CREATE POLICY organizations_select ON organizations FOR SELECT
  USING (medora_is_admin() OR EXISTS (SELECT 1 FROM memberships m WHERE m.organization_id = organizations.id AND m.identity_id = nullif(current_setting('app.identity_id', true), '')));

DROP POLICY IF EXISTS organizations_insert ON organizations;
CREATE POLICY organizations_insert ON organizations FOR INSERT
  WITH CHECK (nullif(current_setting('app.identity_id', true), '') IS NOT NULL);

DROP POLICY IF EXISTS organizations_update ON organizations;
CREATE POLICY organizations_update ON organizations FOR UPDATE
  USING (medora_is_admin() OR EXISTS (SELECT 1 FROM memberships m WHERE m.organization_id = organizations.id AND m.identity_id = nullif(current_setting('app.identity_id', true), '') AND m.role IN ('owner', 'admin')))
  WITH CHECK (medora_is_admin() OR EXISTS (SELECT 1 FROM memberships m WHERE m.organization_id = organizations.id AND m.identity_id = nullif(current_setting('app.identity_id', true), '') AND m.role IN ('owner', 'admin')));

DROP POLICY IF EXISTS memberships_select ON memberships;
CREATE POLICY memberships_select ON memberships FOR SELECT
  USING (identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin());

DROP POLICY IF EXISTS memberships_insert ON memberships;
CREATE POLICY memberships_insert ON memberships FOR INSERT
  WITH CHECK (identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin());

DROP POLICY IF EXISTS memberships_update ON memberships;
CREATE POLICY memberships_update ON memberships FOR UPDATE
  USING (medora_is_admin())
  WITH CHECK (medora_is_admin());

DROP POLICY IF EXISTS memberships_delete ON memberships;
CREATE POLICY memberships_delete ON memberships FOR DELETE
  USING (identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin());

DROP POLICY IF EXISTS consent_grants_select ON consent_grants;
CREATE POLICY consent_grants_select ON consent_grants FOR SELECT
  USING (grantor_identity_id = nullif(current_setting('app.identity_id', true), '') OR grantee_identity_id = nullif(current_setting('app.identity_id', true), ''));

DROP POLICY IF EXISTS consent_grants_insert ON consent_grants;
CREATE POLICY consent_grants_insert ON consent_grants FOR INSERT
  WITH CHECK (grantor_identity_id = nullif(current_setting('app.identity_id', true), ''));

DROP POLICY IF EXISTS consent_grants_update ON consent_grants;
CREATE POLICY consent_grants_update ON consent_grants FOR UPDATE
  USING (grantor_identity_id = nullif(current_setting('app.identity_id', true), '') OR grantee_identity_id = nullif(current_setting('app.identity_id', true), ''))
  WITH CHECK (grantor_identity_id = nullif(current_setting('app.identity_id', true), '') OR grantee_identity_id = nullif(current_setting('app.identity_id', true), ''));

DROP POLICY IF EXISTS model_versions_select ON model_versions;
CREATE POLICY model_versions_select ON model_versions FOR SELECT
  USING (true);

DROP POLICY IF EXISTS model_versions_write ON model_versions;
CREATE POLICY model_versions_write ON model_versions FOR INSERT
  WITH CHECK (medora_is_admin());

DROP POLICY IF EXISTS model_versions_update ON model_versions;
CREATE POLICY model_versions_update ON model_versions FOR UPDATE
  USING (medora_is_admin())
  WITH CHECK (medora_is_admin());

DROP POLICY IF EXISTS reference_versions_select ON reference_versions;
CREATE POLICY reference_versions_select ON reference_versions FOR SELECT
  USING (true);

DROP POLICY IF EXISTS reference_versions_write ON reference_versions;
CREATE POLICY reference_versions_write ON reference_versions FOR INSERT
  WITH CHECK (medora_is_admin());

DROP POLICY IF EXISTS reference_versions_update ON reference_versions;
CREATE POLICY reference_versions_update ON reference_versions FOR UPDATE
  USING (medora_is_admin())
  WITH CHECK (medora_is_admin());

DROP POLICY IF EXISTS entitlements_select ON entitlements;
CREATE POLICY entitlements_select ON entitlements FOR SELECT
  USING (identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin());

DROP POLICY IF EXISTS entitlements_write ON entitlements;
CREATE POLICY entitlements_write ON entitlements FOR INSERT
  WITH CHECK (medora_is_admin());

DROP POLICY IF EXISTS entitlements_update ON entitlements;
CREATE POLICY entitlements_update ON entitlements FOR UPDATE
  USING (identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin())
  WITH CHECK (identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin());

DROP POLICY IF EXISTS deletion_requests_all ON deletion_requests;
CREATE POLICY deletion_requests_all ON deletion_requests FOR ALL
  USING (identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin())
  WITH CHECK (identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin());

DROP POLICY IF EXISTS idempotency_keys_all ON idempotency_keys;
CREATE POLICY idempotency_keys_all ON idempotency_keys FOR ALL
  USING (identity_id = nullif(current_setting('app.identity_id', true), ''))
  WITH CHECK (identity_id = nullif(current_setting('app.identity_id', true), ''));

DROP POLICY IF EXISTS audit_events_select ON audit_events;
CREATE POLICY audit_events_select ON audit_events FOR SELECT
  USING (actor_identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin());

DROP POLICY IF EXISTS audit_events_insert ON audit_events;
CREATE POLICY audit_events_insert ON audit_events FOR INSERT
  WITH CHECK (actor_identity_id = nullif(current_setting('app.identity_id', true), '') OR actor_identity_id IS NULL);

DROP POLICY IF EXISTS patient_records_select ON patient_records;
CREATE POLICY patient_records_select ON patient_records FOR SELECT
  USING (owner_identity_id = nullif(current_setting('app.identity_id', true), '') OR EXISTS (SELECT 1 FROM consent_grants cg WHERE cg.grantor_identity_id = patient_records.owner_identity_id AND cg.grantee_identity_id = nullif(current_setting('app.identity_id', true), '') AND cg.patient_scope = patient_records.patient_scope AND cg.revoked_at IS NULL AND (cg.expires_at IS NULL OR cg.expires_at > now()) AND cg.scopes @> '["read_records"]'::jsonb));

DROP POLICY IF EXISTS patient_records_insert ON patient_records;
CREATE POLICY patient_records_insert ON patient_records FOR INSERT
  WITH CHECK (owner_identity_id = nullif(current_setting('app.identity_id', true), '') OR EXISTS (SELECT 1 FROM consent_grants cg WHERE cg.grantor_identity_id = patient_records.owner_identity_id AND cg.grantee_identity_id = nullif(current_setting('app.identity_id', true), '') AND cg.patient_scope = patient_records.patient_scope AND cg.revoked_at IS NULL AND (cg.expires_at IS NULL OR cg.expires_at > now()) AND cg.scopes @> '["write_notes"]'::jsonb));

DROP POLICY IF EXISTS patient_records_update ON patient_records;
CREATE POLICY patient_records_update ON patient_records FOR UPDATE
  USING (owner_identity_id = nullif(current_setting('app.identity_id', true), '') OR EXISTS (SELECT 1 FROM consent_grants cg WHERE cg.grantor_identity_id = patient_records.owner_identity_id AND cg.grantee_identity_id = nullif(current_setting('app.identity_id', true), '') AND cg.patient_scope = patient_records.patient_scope AND cg.revoked_at IS NULL AND (cg.expires_at IS NULL OR cg.expires_at > now()) AND cg.scopes @> '["write_notes"]'::jsonb))
  WITH CHECK (owner_identity_id = nullif(current_setting('app.identity_id', true), '') OR EXISTS (SELECT 1 FROM consent_grants cg WHERE cg.grantor_identity_id = patient_records.owner_identity_id AND cg.grantee_identity_id = nullif(current_setting('app.identity_id', true), '') AND cg.patient_scope = patient_records.patient_scope AND cg.revoked_at IS NULL AND (cg.expires_at IS NULL OR cg.expires_at > now()) AND cg.scopes @> '["write_notes"]'::jsonb));

DROP POLICY IF EXISTS encounter_versions_select ON encounter_versions;
CREATE POLICY encounter_versions_select ON encounter_versions FOR SELECT
  USING (owner_identity_id = nullif(current_setting('app.identity_id', true), '') OR EXISTS (SELECT 1 FROM consent_grants cg WHERE cg.grantor_identity_id = encounter_versions.owner_identity_id AND cg.grantee_identity_id = nullif(current_setting('app.identity_id', true), '') AND cg.patient_scope = encounter_versions.patient_scope AND cg.revoked_at IS NULL AND (cg.expires_at IS NULL OR cg.expires_at > now()) AND cg.scopes @> '["read_records"]'::jsonb));

DROP POLICY IF EXISTS encounter_versions_insert ON encounter_versions;
CREATE POLICY encounter_versions_insert ON encounter_versions FOR INSERT
  WITH CHECK (owner_identity_id = nullif(current_setting('app.identity_id', true), '') OR EXISTS (SELECT 1 FROM consent_grants cg WHERE cg.grantor_identity_id = encounter_versions.owner_identity_id AND cg.grantee_identity_id = nullif(current_setting('app.identity_id', true), '') AND cg.patient_scope = encounter_versions.patient_scope AND cg.revoked_at IS NULL AND (cg.expires_at IS NULL OR cg.expires_at > now()) AND cg.scopes @> '["write_notes"]'::jsonb));

DROP POLICY IF EXISTS document_metadata_select ON document_metadata;
CREATE POLICY document_metadata_select ON document_metadata FOR SELECT
  USING (owner_identity_id = nullif(current_setting('app.identity_id', true), '') OR EXISTS (SELECT 1 FROM consent_grants cg WHERE cg.grantor_identity_id = document_metadata.owner_identity_id AND cg.grantee_identity_id = nullif(current_setting('app.identity_id', true), '') AND cg.patient_scope = document_metadata.patient_scope AND cg.revoked_at IS NULL AND (cg.expires_at IS NULL OR cg.expires_at > now()) AND cg.scopes @> '["read_documents"]'::jsonb));

DROP POLICY IF EXISTS document_metadata_insert ON document_metadata;
CREATE POLICY document_metadata_insert ON document_metadata FOR INSERT
  WITH CHECK (owner_identity_id = nullif(current_setting('app.identity_id', true), '') OR EXISTS (SELECT 1 FROM consent_grants cg WHERE cg.grantor_identity_id = document_metadata.owner_identity_id AND cg.grantee_identity_id = nullif(current_setting('app.identity_id', true), '') AND cg.patient_scope = document_metadata.patient_scope AND cg.revoked_at IS NULL AND (cg.expires_at IS NULL OR cg.expires_at > now()) AND cg.scopes @> '["write_notes"]'::jsonb));

DROP POLICY IF EXISTS document_metadata_update ON document_metadata;
CREATE POLICY document_metadata_update ON document_metadata FOR UPDATE
  USING (owner_identity_id = nullif(current_setting('app.identity_id', true), '') OR EXISTS (SELECT 1 FROM consent_grants cg WHERE cg.grantor_identity_id = document_metadata.owner_identity_id AND cg.grantee_identity_id = nullif(current_setting('app.identity_id', true), '') AND cg.patient_scope = document_metadata.patient_scope AND cg.revoked_at IS NULL AND (cg.expires_at IS NULL OR cg.expires_at > now()) AND cg.scopes @> '["write_notes"]'::jsonb))
  WITH CHECK (owner_identity_id = nullif(current_setting('app.identity_id', true), '') OR EXISTS (SELECT 1 FROM consent_grants cg WHERE cg.grantor_identity_id = document_metadata.owner_identity_id AND cg.grantee_identity_id = nullif(current_setting('app.identity_id', true), '') AND cg.patient_scope = document_metadata.patient_scope AND cg.revoked_at IS NULL AND (cg.expires_at IS NULL OR cg.expires_at > now()) AND cg.scopes @> '["write_notes"]'::jsonb));

DROP POLICY IF EXISTS sync_change_log_select ON sync_change_log;
CREATE POLICY sync_change_log_select ON sync_change_log FOR SELECT
  USING (owner_identity_id = nullif(current_setting('app.identity_id', true), '') OR EXISTS (SELECT 1 FROM consent_grants cg WHERE cg.grantor_identity_id = sync_change_log.owner_identity_id AND cg.grantee_identity_id = nullif(current_setting('app.identity_id', true), '') AND cg.patient_scope = sync_change_log.patient_scope AND cg.revoked_at IS NULL AND (cg.expires_at IS NULL OR cg.expires_at > now()) AND cg.scopes @> '["read_records"]'::jsonb));

DROP POLICY IF EXISTS sync_change_log_insert ON sync_change_log;
CREATE POLICY sync_change_log_insert ON sync_change_log FOR INSERT
  WITH CHECK (owner_identity_id = nullif(current_setting('app.identity_id', true), '') OR EXISTS (SELECT 1 FROM consent_grants cg WHERE cg.grantor_identity_id = sync_change_log.owner_identity_id AND cg.grantee_identity_id = nullif(current_setting('app.identity_id', true), '') AND cg.patient_scope = sync_change_log.patient_scope AND cg.revoked_at IS NULL AND (cg.expires_at IS NULL OR cg.expires_at > now()) AND cg.scopes @> '["write_notes"]'::jsonb));

DROP POLICY IF EXISTS appointments_select ON appointments;
CREATE POLICY appointments_select ON appointments FOR SELECT
  USING (patient_identity_id = nullif(current_setting('app.identity_id', true), '') OR clinician_identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin());

DROP POLICY IF EXISTS appointments_insert ON appointments;
CREATE POLICY appointments_insert ON appointments FOR INSERT
  WITH CHECK (patient_identity_id = nullif(current_setting('app.identity_id', true), '') OR clinician_identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin());

DROP POLICY IF EXISTS appointments_update ON appointments;
CREATE POLICY appointments_update ON appointments FOR UPDATE
  USING (patient_identity_id = nullif(current_setting('app.identity_id', true), '') OR clinician_identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin())
  WITH CHECK (patient_identity_id = nullif(current_setting('app.identity_id', true), '') OR clinician_identity_id = nullif(current_setting('app.identity_id', true), '') OR medora_is_admin());

DROP POLICY IF EXISTS refresh_token_families_select ON refresh_token_families;
CREATE POLICY refresh_token_families_select ON refresh_token_families FOR SELECT
  USING (identity_id = nullif(current_setting('app.identity_id', true), '') OR token_hash = nullif(current_setting('app.refresh_token_hash', true), '') OR family_id = nullif(current_setting('app.refresh_family_id', true), ''));

DROP POLICY IF EXISTS refresh_token_families_insert ON refresh_token_families;
CREATE POLICY refresh_token_families_insert ON refresh_token_families FOR INSERT
  WITH CHECK (identity_id = nullif(current_setting('app.identity_id', true), ''));

DROP POLICY IF EXISTS refresh_token_families_update ON refresh_token_families;
CREATE POLICY refresh_token_families_update ON refresh_token_families FOR UPDATE
  USING (identity_id = nullif(current_setting('app.identity_id', true), '') OR token_hash = nullif(current_setting('app.refresh_token_hash', true), '') OR family_id = nullif(current_setting('app.refresh_family_id', true), ''))
  WITH CHECK (identity_id = nullif(current_setting('app.identity_id', true), '') OR token_hash = nullif(current_setting('app.refresh_token_hash', true), '') OR family_id = nullif(current_setting('app.refresh_family_id', true), ''));

COMMIT;
