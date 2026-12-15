# Neon PostgreSQL — Medora AI backend database

Remote database per PRD §6: **Neon PostgreSQL**. Supabase is excluded.
Cloudflare D1 is a documented alternative only (see the end of this file);
nothing here is built on it.

> **Regulated-data warning.** Before uploading any real patient data,
> verify — for the *actual* Neon plan and region you will run — the
> BAA/DPA terms, data-residency options, backup retention, and vendor
> eligibility for health data in your jurisdictions. Do not assume a
> free/dev tier is covered. Non-production environments use synthetic
> data only. No production snapshots in development.

## Roles (least privilege)

| Role | Used by | Connection | Privileges |
|---|---|---|---|
| `medora_migrator` | Alembic migrations, break-glass maintenance | **Direct** (non-pooled) | Owns tables, DDL. `NOBYPASSRLS`, no superuser. |
| `medora_app` | API runtime | **Pooled** (`-pooler` host) | DML only on app tables/sequences, no DDL, no ownership, explicitly `NOBYPASSRLS`. |

The application must never run as the table owner or a bypass role:
row-level security is the second line of defence behind the service-layer
authorization checks, and it only works if the app role cannot bypass it.

Setup per environment:

1. Create the Neon project/branch and database (`medora`).
2. Run [`01_roles.sql`](01_roles.sql) as the Neon owner role on the direct
   connection. Set role passwords in the Neon console / secret manager —
   never commit them.
3. Run migrations as `medora_migrator` on the **direct** connection:

   ```bash
   cd apps/api
   DATABASE_URL='postgresql+psycopg://medora_migrator:<secret>@<direct-host>/medora?sslmode=require' \
     alembic upgrade head
   ```

   Revision `0001_initial` creates all tables, enables + forces RLS, and
   creates every policy. [`02_rls_policies.sql`](02_rls_policies.sql) is
   the standalone, idempotent mirror for verifying/repairing policies on
   an existing database (run as `medora_migrator`, direct connection).
4. Configure the API with the **pooled** connection as `medora_app`:

   ```bash
   DATABASE_URL='postgresql+psycopg://medora_app:<secret>@<host>-pooler.<region>.aws.neon.tech/medora?sslmode=require'
   ```

TLS (`sslmode=require`, or `verify-full` with the Neon CA where the driver
supports it) is mandatory on every connection.

## Pooled vs direct connections, and RLS context

- **App → pooled host** (`-pooler`, PgBouncer in transaction mode).
  Because connections are shared between requests, identity context must
  be **transaction-local**: the API sets
  `set_config('app.identity_id', <uuid>, true)` (third argument `true`)
  inside the same transaction as the queries it governs
  (`app.db.set_identity_context`). Never use session-level `SET` — it
  would leak one patient's identity context to the next request that
  reuses the pooled connection.
- Additional transaction-local settings used by policies for bootstrap
  flows that run before `app.identity_id` exists:
  `app.oidc_subject` (identity lookup/insert),
  `app.refresh_token_hash` + `app.refresh_family_id` (refresh rotation;
  hash only, never the raw token), `app.org_id` (active organization).
- **Migrations → direct host** as `medora_migrator`. DDL, `CREATE INDEX
  CONCURRENTLY`, and advisory locks do not belong behind PgBouncer
  transaction pooling.
- Verify pooled behaviour after any Neon/PgBouncer change: run two
  concurrent transactions with different `app.identity_id` values through
  the pooler and confirm neither can see the other's rows, and that a
  transaction with no identity context sees no tenant rows.

## Row-level security model

- `ENABLE` + `FORCE ROW LEVEL SECURITY` on all 18 tables (FORCE also
  subjects the owner role to policies for data queries).
- Tenant tables key off `app.identity_id`: own rows for
  identities/profiles/entitlements/deletion/idempotency; owner-or-consent
  for `patient_records`, `encounter_versions`, `document_metadata`
  (`read_documents`), and `sync_change_log` — consent subqueries require a
  live (unrevoked, unexpired) grant whose JSONB `scopes` contain the
  action scope (`read_records` to read, `write_notes` to write).
- `model_versions` / `reference_versions` are readable by the app role
  (published catalogs) and writable only by admins.
- Admin (`medora_is_admin()`, derived from the caller's own identity row —
  never a client-settable flag) can review professional profiles and read
  audit events, but has **no blanket access to patient records,
  documents, or sync data**.
- `audit_events` and `sync_change_log` are append-only for the app role
  (no UPDATE/DELETE policy = denied).
- RLS is defence-in-depth, not the primary check: services still enforce
  organization, consent, action, and scope on every request.

## Environments and branches

- Separate Neon projects (preferred) or at minimum separate branches +
  databases + credentials for **dev / staging / prod**. No shared roles or
  connection strings across environments; secrets live in the platform
  secret manager, injected as `DATABASE_URL`.
- Neon branches are copy-on-write and cheap: use a branch per migration
  rehearsal / staging deploy, run `alembic upgrade head` there first,
  then promote. Delete rehearsal branches after use.
- Synthetic data only in dev/staging. **No production snapshots, dumps, or
  branches with real patient data in development.** A prod branch is prod
  data — treat access, retention, and deletion accordingly.
- Schema changes: new Alembic revision with explicit `op.*` calls (never
  edit a released revision), plus RLS policies for any new tenant table in
  both the migration and `02_rls_policies.sql`.

## Backup, PITR, restore runbook

Neon provides continuous backup / point-in-time restore (PITR) within the
plan's history-retention window; confirm the window for your plan and
record it here when provisioned: _retention: TBD at provisioning_.

Restore drill (rehearse in staging before you need it in prod):

1. Identify the target restore timestamp (UTC) and the incident window.
2. In the Neon console, restore/branch the production branch to that
   timestamp into a **new branch** (`restore-YYYYMMDD-HHMM`). Do not
   overwrite prod in place.
3. Point a staging API instance at the restored branch (direct connection
   for inspection; `medora_app`-equivalent least-privilege role).
4. Verify: `alembic current` matches the deployed revision, RLS policies
   present (`SELECT tablename, policyname FROM pg_policies;`), row counts
   for key tables sane, and a synthetic login + sync round-trip works.
5. Cut over by updating the prod `DATABASE_URL` secret to the restored
   branch (pooled host) and redeploying/restarting the API. Keep the old
   branch read-only until the incident review closes, then delete it.
6. Record the incident, restore point, data-loss window, and verification
   results in the runbook/incident log. Notify affected users/regulators
   per the applicable breach-notification duties — that decision is a
   governance/legal one, not an engineering default.

Also schedule periodic logical backups (`pg_dump` via direct connection,
encrypted, access-controlled, retention-limited) if the plan's PITR window
is shorter than your recovery requirements. Test restores; an untested
backup is not a backup.

## D1 alternative (note only)

Cloudflare D1 (SQLite) was considered in the PRD as an alternative profile
and is **not** implemented: it has no row-level security, no equivalent
role separation, and different transaction/pooling semantics, so the
consent/RLS guarantees above would have to be rebuilt entirely in
application code. Revisit only with a new ADR and governance approval.
