# Medora AI — API infrastructure

FastAPI service (`apps/api`) for the optional connected features in PRD v2:
signed model/reference manifests, identity + professional verification,
consent grants, sync, private document sessions, appointments, account
deletion. **There is no `/chat/completions` endpoint and no cloud inference
fallback** — inference runs on-device; this API never receives prompts.

Database: **Neon PostgreSQL** in every hosted environment. **Supabase is
excluded** (PRD decision). Cloudflare D1 is documented below as an
alternative only — it is not implemented and must not run alongside Neon for
the same records.

Synthetic data only outside production. No weights, records, keys, or real
patient fixtures in Git.

## Local development

Prerequisites: Docker with Compose v2.

```bash
cd infra/api
docker compose up --build        # api on :8000, postgres:16 on 127.0.0.1:5432
curl localhost:8000/health
curl localhost:8000/ready
```

- `docker-compose.yml` is **local dev only**: throwaway Postgres credentials,
  `MEDORA_DEV_AUTH=true` (accepts `X-Dev-Subject` / `X-Dev-Roles` /
  `X-Dev-Mfa` headers instead of OIDC tokens). Never copy these values to a
  hosted environment.
- Run migrations against the local database before first use (Alembic, from
  `apps/api`): `alembic upgrade head` with `DATABASE_URL` pointed at the
  compose Postgres. The direct (non-pooled) URL is used for migrations.
- R2 variables are empty by default; document/model-chunk presign endpoints
  return `503` until dev-bucket credentials are supplied through the shell
  or a local, uncommitted `.env` next to the compose file.
- Stop and wipe local data: `docker compose down -v`.

Example dev-auth call (local only):

```bash
curl localhost:8000/me \
  -H 'X-Dev-Subject: patient-a' \
  -H 'X-Dev-Roles: patient' \
  -H 'X-Dev-Mfa: true'
```

## Environment variables

| Variable | Purpose | Notes |
|---|---|---|
| `MEDORA_ENVIRONMENT` | `development` / `staging` / `production` (`ENVIRONMENT` accepted as fallback) | Hosted envs must not be `development`; dev auth is refused in `production`. |
| `DATABASE_URL` | Runtime DB connection | Neon **pooled** endpoint in hosted envs (see below). |
| `DATABASE_URL_DIRECT` | Migrations / admin tasks | Neon **direct** endpoint; never the pooled one. |
| `MEDORA_DEV_AUTH` | Accept `X-Dev-*` headers | `true` locally only; `false` everywhere else. |
| `MEDORA_REQUIRE_MFA_FOR_PROFESSIONALS` | MFA gate for clinician/admin actions | Keep `true` in hosted envs. |
| `OIDC_ISSUER` | Token issuer (`iss`) | Exact-match validated. |
| `OIDC_AUDIENCE` | API audience (`aud`) | Exact-match validated. |
| `OIDC_JWKS_URL` | Provider JWKS endpoint | Keys cached; rotation handled by `kid`. |
| `MANIFEST_SIGNING_KEY` | HMAC key signing model/reference manifests | Secret manager only; rotate with app support for old+new. |
| `R2_ACCOUNT_ID` | Cloudflare account for R2 | |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | R2 S3 credentials | Least-privilege, bucket-scoped tokens. |
| `R2_BUCKET_MODELS` | Model chunks + manifests | No PHI ever; separate from health storage. |
| `R2_BUCKET_DOCUMENTS` | Private document objects | No public access; presigned URLs only. |
| `RATE_LIMIT_PER_MINUTE` | Per-caller request budget | See scaling note. |
| `CORS_ORIGINS` | Allowed web origins (comma-separated) | Exact origins, no wildcard in production. |

Secrets come from the host's secret manager / environment injection — never
from Git, images, or compose files in hosted environments.

## Neon PostgreSQL

- **Two connection strings, two jobs.** Runtime traffic uses the **pooled**
  endpoint (PgBouncer, `-pooler` host) so many API instances don't exhaust
  connections. Alembic migrations and admin tasks use the **direct**
  endpoint; DDL and advisory locks do not belong behind the pooler.
- TLS always (`sslmode=require`). The app connects as a least-privileged
  role — not the database owner and not a `BYPASSRLS` role.
- Tenant-sensitive tables use row-level security (`FORCE ROW LEVEL SECURITY`
  where suitable) with transaction-local identity context set per request;
  application-level authorization (org membership, consent scope) is checked
  on every request regardless — RLS is defence in depth, not the only gate.
- Verify pooled behaviour explicitly: transaction-local settings must not
  leak between requests sharing a pooled connection.
- Separate Neon projects/branches for dev, staging, production. Synthetic
  data only in non-production; never copy production snapshots into dev.
- Backups/point-in-time restore and retention are configured in Neon and
  tested before any regulated data is accepted.

## OIDC setup

Provider selection is a pending product decision; any standards-compliant
provider works. Requirements from the PRD:

- Native auth-code flow with PKCE for mobile; no custom password handling.
- API validates issuer, audience, expiry, and signature (JWKS) on every
  request; roles come from verified claims, never from client headers.
- Refresh-token rotation with reuse detection; revocation and account
  deletion are supported end to end.
- **MFA required for professionals and admins** (`MEDORA_REQUIRE_MFA_FOR_PROFESSIONALS`);
  the API checks the token's MFA claim on verification submission and admin
  review.
- Guest mode needs no account and never reaches authenticated endpoints.
- Configure `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_JWKS_URL` per environment;
  dev auth (`X-Dev-*`) must be disabled wherever real tokens are accepted.

## Cloudflare R2 buckets

Two buckets, strictly separated:

1. **Model bucket** (`R2_BUCKET_MODELS`) — model chunks and signed manifests.
   Contains no PHI and no user data. Downloads are authorized + audited and
   served via short-lived presigned URLs (15 minutes).
2. **Documents bucket** (`R2_BUCKET_DOCUMENTS`) — private health documents,
   only if/when connected sharing is approved. No public access, no public
   URLs; access is presigned, short-lived, consent-checked, and audited.
   Object keys are opaque (ids only — no names, emails, or clinical terms).

Rules: bucket-scoped least-privilege API tokens (separate token per bucket),
server-side encryption at rest, lifecycle/retention rules aligned with the
deletion policy, and vendor eligibility (BAA/DPA, data residency) verified
for the actual plan before regulated data is uploaded. Presigning is local
SigV4 computation — if R2 credentials are absent the API returns `503`
rather than fabricating a URL.

## Scaling and rate limits

- The API is stateless; scale horizontally behind the host's load balancer.
  The database is the coordination point (Neon pooled connections).
- `RATE_LIMIT_PER_MINUTE` is a per-caller budget enforced by the app. If the
  limiter is in-process, the effective limit multiplies by instance count —
  before running multiple instances in production, move the counter to a
  shared store (e.g. Redis or the platform edge) or enforce limits at the
  edge/WAF, and keep the app limit as a backstop.
- Manifest endpoints are cacheable at the edge (signed, versioned, no PHI);
  authenticated endpoints are not cached. No PHI in URLs, logs, or caches.
- Request IDs are propagated for tracing and contain no PHI.

## D1 alternative (documented only — not implemented)

If the business selects Cloudflare D1 instead of Neon, the shape changes:
Cloudflare Workers + Hono (TypeScript), D1 bindings, Drizzle ORM (SQLite
dialect), Wrangler migrations, explicit per-query tenant authorization,
prepared statements, transactional batches. There is no PostgreSQL RLS or
pgvector to lean on, and D1 size/query limits and regional/contractual
requirements must be validated first. The OpenAPI contract stays the same.
**Do not run Neon and D1 simultaneously for the same records**, and do not
start this variant without a recorded product decision — the Python-first
API in this repo targets Neon.

## Deployment checklist

- [ ] `MEDORA_ENVIRONMENT=production` (or `staging`), `MEDORA_DEV_AUTH=false`.
- [ ] `DATABASE_URL` = Neon pooled endpoint, `DATABASE_URL_DIRECT` = direct;
      migrations run with the direct URL (`alembic upgrade head`) before
      the new release serves traffic.
- [ ] App DB role is least-privileged (not owner, no `BYPASSRLS`); RLS
      enabled/forced on tenant-sensitive tables; TLS required.
- [ ] OIDC issuer/audience/JWKS set; MFA enforced for professionals/admins;
      a forged/expired token and an `X-Dev-*` header both return `401`.
- [ ] `MANIFEST_SIGNING_KEY` from secret manager; manifest signature
      verified by a client build before publishing a new model revision.
- [ ] R2 buckets exist, are private, tokens are bucket-scoped; presigned
      upload/download smoke-tested; model bucket contains no user data.
- [ ] `CORS_ORIGINS` lists exact production origins (no wildcard).
- [ ] Rate limiting verified (`429` under burst) and shared/edge-backed if
      running more than one instance.
- [ ] `/health` and `/ready` wired to the platform's probes; logs contain
      request IDs and no PHI; error responses are structured.
- [ ] Backups/restore tested; deletion flow (`DELETE /account`) verified
      end to end on staging with synthetic data.
- [ ] OpenAPI surface reviewed: PRD v1 paths present, **no
      `/chat/completions`**, no cloud inference fallback.
- [ ] Legal/clinical gates for the target jurisdiction cleared before real
      patient data or professional verification goes live.
