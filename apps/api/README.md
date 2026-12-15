# Medora AI API

FastAPI backend for Medora AI: accounts, consent, private document
metadata, and signed on-device model manifests (e.g. `GET /models/manifest`).

There is **no `/chat/completions` endpoint** and **no silent cloud
inference fallback**. Model inference runs on-device; this service never
proxies prompts or health records to a cloud model.

## Requirements

- Python 3.12+
- PostgreSQL (Neon) in production; SQLite is fine for local development
  and tests

## Run locally

```bash
cd apps/api
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
cp .env.example .env   # fill in values; never commit .env
uvicorn app.main:app --reload --port 8000
```

Then:

- `GET /health` — liveness, returns `{"status": "ok"}`
- `GET /ready` — readiness, 200 only when the database answers `SELECT 1`
- `GET /docs` — OpenAPI UI (disabled in production)

Every error uses one shape:
`{"error": {"code": "...", "message": "...", "requestId": "..."}}`, and
every response carries an `X-Request-ID` header.

## Configuration

All settings come from environment variables; see `.env.example` for the
full list (database, OIDC issuer/audience/JWKS, R2 buckets, manifest
signing key, rate limit, CORS origins).

Production guards fail fast at startup: with `MEDORA_ENVIRONMENT=production`,
dev auth enabled or a SQLite `DATABASE_URL` raises immediately instead of
degrading silently.

## Auth

Real auth is OIDC authorization code + PKCE (S256). Bearer access tokens
are verified locally against the IdP JWKS (cached, refreshed on unknown
`kid`); only RS256/ES256 are accepted, and issuer, audience, expiry, and
not-before are validated. Roles are `guest` / `patient` / `clinician` /
`admin`, read from `roles` / `role` / `realm_access.roles` /
`resource_access.*.roles` claims. Clinician and admin principals must have
MFA (`amr`/`acr` claims) unless `MEDORA_REQUIRE_MFA_FOR_PROFESSIONALS=false`.

Refresh tokens rotate: each token response carries a new refresh token and
the provider invalidates the previous one, so clients must persist the
newest token from every response and never replay an old one.

### Dev auth (local only)

With `MEDORA_DEV_AUTH=true` — and only then — requests may authenticate
with headers instead of a token:

```bash
curl -H "X-Dev-Subject: dev-patient-1" \
     -H "X-Dev-Roles: patient" \
     -H "X-Dev-Email: patient@example.test" \
     http://localhost:8000/models/manifest
```

Optional headers: `X-Dev-Roles` (comma-separated, default `patient`),
`X-Dev-Email`, `X-Dev-Mfa` (`1`/`true`), `X-Dev-Org-Id`.

> **Warning:** dev auth trusts these headers completely. Never enable it
> outside a local machine. It is off by default and refused in production;
> with the flag off the headers are ignored entirely.

## Database and migrations

Schema changes go through Alembic:

```bash
alembic upgrade head        # apply migrations
alembic revision --autogenerate -m "describe change"   # new migration
```

Production uses Neon PostgreSQL with row-level security keyed on the
transaction-local `app.identity_id` / `app.org_id` settings (see
`app.db.set_identity_context`). SQLite has no RLS and is dev/test only.

## Test and lint

```bash
pytest
ruff check .
mypy app
```

## Docker

```bash
docker build -t medora-api .
docker run --env-file .env -p 8000:8000 medora-api
```

The image runs as a non-root user, defaults to
`MEDORA_ENVIRONMENT=production` (so a real PostgreSQL `DATABASE_URL` and
dev auth off are mandatory), and health-checks `GET /health`.
