# Team C Report — Backend API (apps/api, infra/neon, infra/api)

Coordinator + 3 parallel workers: C1 core/auth/config, C2 domain/services/migrations/Neon infra,
C3 routes/tests/API infra. Coordinator integrated, fixed cross-worker seams, and ran all checks.

## Implemented

**Service**: FastAPI + Pydantic v2 + SQLAlchemy 2 + psycopg 3 + Alembic + Authlib JOSE (`authlib>=1.3,<2`
pinned; `authlib.jose` deprecation warning noted — migrate to joserfc before Authlib 2).
`pyproject.toml`, `uv.lock` (48 packages resolved), `Dockerfile` (non-root, healthcheck),
`.env.example` (no secrets), README. Supabase excluded; Neon primary, D1 documented-only in infra READMEs.

**Endpoints** (OpenAPI verified, no `/chat/completions`):
`GET /health`, `GET /ready`, `GET /models/manifest`, `GET /references/manifest`, `GET /me`,
`POST /professionals/verification`, `GET /professionals/status`,
`POST /professionals/{identity_id}/review` (admin extension for the state machine),
`DELETE /account`, `POST /consents`, `GET /consents`, `POST /consents/{id}/revoke`,
`GET /sync/changes?cursor=`, `POST /sync/batch`, `POST /documents/upload-session`,
`GET /documents/{id}/download-session`, `POST /appointments`, `GET /appointments`,
`GET /models/{model_id}/chunks/{index}/download-session` (R2 chunk authorization).

**Cross-cutting**: OIDC JWT verification (JWKS cache + unknown-kid refresh, iss/aud/exp/nbf,
RS256/ES256 only), auth-code + PKCE helpers, refresh-token rotation with family reuse revocation,
MFA enforced for clinician/admin and on verification submission (`force=True`), dev-auth bypass only
behind `MEDORA_DEV_AUTH` and refused in production (SQLite also refused in production),
request IDs (UUID-only, no PHI), in-memory rate limiting (429), security headers, structured errors
`{"error":{code,message,requestId}}`, idempotency keys on mutating POSTs, pagination, audit events.

**Domain/DB**: 18 SQLAlchemy models (identities, professional_profiles, verification_events,
organizations, memberships, consent_grants, model_versions, reference_versions, entitlements,
audit_events, deletion_requests, patient_records, encounter_versions, document_metadata,
sync_change_log, appointments, idempotency_keys, refresh_token_families). Alembic `0001_initial`
creates all tables + Postgres-guarded FORCE RLS (45 policies). `infra/neon/`: least-privilege
`medora_app` (NOBYPASSRLS) vs `medora_migrator`, RLS policy SQL, pooled-vs-direct guidance,
transaction-local `set_config` identity context, branch/env separation, PITR/restore runbook.
SQLite is local/test fallback only.

**Authorization/safety**: per-request org-membership and patient-grant checks; admins get NO blanket
patient-record access (verification/audit only); consent re-checked per sync upload; sync conflicts
return explicit 409 with server version/payload (no last-write-wins), tombstones propagate via cursor;
professional state machine pending/verified/rejected/expired/revoked (revoked terminal) with offline
authorization expiry; license numbers stored hashed; account deletion anonymizes identity, revokes
consents, tombstones records, blocks re-registration of the same OIDC subject (403 account_deleted);
document download for unauthorized non-owner returns 404 (anti-ID-probing); R2 SigV4 presigned
short-lived URLs, opaque PHI-free keys, two-bucket separation; HMAC-signed manifests
(flagged: move to asymmetric release signing before public launch).

## Verification actually run (coordinator, this machine)

- `pytest tests -q` → **24 passed**, 0 failed (auth rejection, dev-auth-disabled, role escalation,
  MFA gate, verification flow + invalid transition, manifests + signature, consent create/revoke,
  revoked-consent sync block, patient-ID swapping document 404 + sync 403, sync conflict/tombstone/
  cursor/isolation, idempotency replay, document presign + opaque key, appointments isolation/
  pagination/422, deletion → 403, rate-limit 429, OpenAPI paths + no chat route).
- `ruff check app tests migrations` → all checks passed.
- `mypy app` → success, 29 source files.
- `alembic upgrade head` on temp SQLite → all 18 tables + alembic_version created.
- OpenAPI path list dumped and checked against PRD API v1.
- Versions: Python 3.12.3, FastAPI 0.168.1, Pydantic 2.14.4, SQLAlchemy 2.1.10, psycopg 3.3.10,
  Alembic 1.20.1, Authlib 1.9.11, pytest 9.2.0 (venv at apps/api/.venv, gitignored).

## Needs live credentials / external verification (not done, not claimed)

1. **Neon**: RLS policies, `medora_is_admin()` SECURITY DEFINER function, pooled-connection
   transaction-local context isolation, and role grants must be smoke-tested on a real Neon branch.
   No Neon credentials were available; Postgres paths are code-reviewed + SQLite-tested only.
2. **OIDC provider**: issuer/audience/JWKS, PKCE flow, refresh rotation, MFA claims (amr/acr) need a
   real provider tenant; JWT verification logic is implemented but untested against a live IdP.
3. **R2**: presigning is SigV4-correct by construction and tested with fake credentials; bucket
   creation, CORS, lifecycle, and actual chunk upload/download need Cloudflare credentials.
   HAI-DEF redistribution approval gates putting real model weights in R2 at all.
4. **Ops**: rate limiter is per-process (move to shared/edge for multi-instance); deleted-account
   R2 object purge job not built (metadata tombstoned, bytes remain until purge); BAA/DPA/data
   residency for Neon/R2/OIDC vendors must be verified before any regulated data (PRD §6).
5. Contract note for orchestrator: `ProfessionalStatus` payload includes
   `offlineAuthorizationExpiresAt`, not yet declared in `packages/contracts` (Zod strips extras).

## Integration addendum — Admin API (Team D console <-> Team C backend seam)

Coordinator + 2 read-only mapping workers (domain/auth/services; routes/
manifest/idempotency/tests), coordinator implemented and verified. Edits
confined to `apps/api/**`.

**Problem closed**: `apps/admin/src/lib/api/client.ts` called 14 `/admin/*`
endpoints that did not exist. All now implemented in
`app/api/admin_routes.py` (router registered in `app/main.py`; CORS
allow-headers gained `Idempotency-Key`), shapes matching the Zod schemas in
`apps/admin/src/lib/types.ts` exactly (camelCase, optionals omitted):
`GET /admin/dashboard`, `GET /admin/verifications[/{id}]`,
`POST /admin/verifications/{id}/decision`, `GET /admin/models[/{id}]`,
`POST /admin/models/{id}/rollout`, `POST /admin/models/{id}/revoke`,
`GET /admin/references`, `GET /admin/organizations`,
`GET /admin/audit?search&action&outcome&page&pageSize`,
`GET /admin/deletion-requests[/{id}]`,
`POST /admin/deletion-requests/{id}/action`.
Payload builders + release rules live in `app/services/admin.py`; request
schemas in `app/api/schemas.py`.

**Rules enforced**: admin role (`require_roles("admin")`) + MFA on every
admin route (403 `forbidden` / 403 `mfa_required`; MFA mandatory for the
console even if the professional-MFA policy toggle is off). No PHI in any
response: metadata only, register numbers masked (`EG-****-1042`, derived
at submission, raw number still never stored), no emails/OIDC subjects,
document file names are opaque generated names, only license/credential
document metadata is exposed. Every mutation honors `Idempotency-Key`
(replay returns the stored response, no duplicate audit) and writes an
audit event with actor role `admin`, outcome, and operator reason
(`verification.approve|reject|expire|revoke`, `model.rollout_updated`,
`model.revoked`, `deletion.start|complete|reject|legal_hold`).

**State machines**: verification decisions drive the existing
`transition_verification` (approve requires a future `expiresAt`, which
sets expiry exactly; reason required for every decision; `expiresAt` on
non-approve is 422; invalid transitions 409; `expired -> approve`
re-verification added to match the admin console). Model rollout validates
0-100 + reason, revoked/superseded are terminal (409), 100% releases and
supersedes older live releases of the same model. Revoke sets
`revoked` + `status=revoked` + rollout 0 + timestamp/reason (optional
`confirmRevision` enforced when sent); manifest selection
(`latest_model_version`) now serves only staged/released releases with
rollout > 0, so a revoked model is refused by `GET /models/manifest` and
the chunk download-session route (falling back to the newest
still-approved release per the PRD rollback rule; 404 when none remains).
Deletion actions enforce pending -> start/reject/legal_hold,
in_progress -> complete/reject/legal_hold, legal_hold -> start only,
completed/rejected terminal; `complete` on account scope runs the full
revoke/tombstone/anonymize deletion against the same request row (shared
`_execute_account_deletion`), connected-data/verification-documents
scopes tombstone only their slice. Dashboard counts are real DB counts
(pending verifications, unexpired verified professionals, pending
deletions, active organizations) plus latest model releases and 5 recent
audit events.

**Schema**: migration `0002_admin_api` adds the admin metadata columns
(profession/register name/masked number/decision reason; organization
jurisdiction/status; model status/rollout/released/revoked/reason;
reference name/status/published/review-due/chunk count/owner; entitlement
organization link + seats; audit actor role/outcome/reason; deletion
scope/due/handler/note) with guarded add-column (0001's create_all already
includes them on fresh DBs) and Postgres FK creation. Verified on SQLite:
upgrade head -> downgrade -1 -> upgrade head all succeed. Legacy rows
default to released/100% models, published references, active orgs.
Entitlement status `cancelled` maps to admin `revoked`; legacy deletion
`failed` maps to `pending`.

**Verification actually run** (this machine): `uv run pytest -q` ->
**37 passed** (24 pre-existing + 13 new in `tests/test_admin_api.py`:
non-admin 403 across routes, MFA-required on read+mutation, verification
shape/masking, approve happy path + audit + idempotent replay, invalid
transition/expiry/reason validation, rollout validation + supersede +
terminal 409, revoke blocks manifest + chunk download + replay,
confirm-revision, references/organizations shapes, audit
filters/search/pagination, deletion legal-hold -> complete executing real
account deletion, deletion reject, dashboard real counts).
`uv run ruff check .` -> all checks passed (also fixed one pre-existing
unused variable in `tests/test_api.py`). `uv run mypy app` -> success,
31 source files. OpenAPI dump confirms exactly the 14 `/admin/*` paths.

**Not done / not claimed**: admin Zod schemas were not executed against
live responses (no `node_modules` in the repo and installs are outside
this partition); shapes are asserted field-by-field in pytest instead —
run the admin console against a dev API to close that loop. Neon RLS for
the new columns is unchanged (same tables/policies) but still needs the
real-Neon smoke test noted above. Staged rollout has no per-device cohort
in manifest selection (staged >0% is servable); cohorting needs a device
identity contract decision. Reference pack `owner`/`chunkCount` fall back
to manifest JSON, then `unassigned`/0, until a publishing pipeline writes
the new columns.
