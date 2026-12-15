# ADR-0001: Neon PostgreSQL (proposed) vs Cloudflare D1 (alternative)

- **Status:** Proposed — final selection is a product-owner decision (PRD §9 decisions log)
- **Date:** 2026-12-15 (per PRD v2.0)
- **Deciders:** Product owner, backend, privacy/security

## Context

P0 keeps patient records local; the optional backend stores only account, professional
verification, model/reference version, entitlement, audit, and deletion-request
metadata. Two candidate remote databases: Neon PostgreSQL, or Cloudflare D1 (SQLite)
paired with Workers + Hono. Supabase is excluded ([ADR-0006](0006-supabase-excluded.md)).
The API is Python-first (FastAPI, SQLAlchemy 2, psycopg 3, Alembic), which favors
conventional PostgreSQL drivers; D1 through REST is possible but not preferred.

## Decision

Adopt **Neon PostgreSQL as the proposed** remote database. Keep **D1 documented as an
alternative profile only** — not a second mandatory database, and never run both for
the same records. Preserve the same OpenAPI contract either way so clients do not fork.

Neon profile: TLS, least-privileged app role, RLS on tenant-sensitive tables with
`FORCE ROW LEVEL SECURITY` where suitable, app never runs as owner/bypass role,
transaction-local identity context (verify pooled behavior), direct migration
role/connection, separate dev/staging/prod with synthetic data in non-prod.

D1 alternative profile (if the business selects it): Workers + Hono (TypeScript),
D1 bindings, Drizzle ORM SQLite dialect, Wrangler migrations, explicit per-query
tenant authorization, prepared statements, transactional batches; no assumption of
PostgreSQL RLS or pgvector; validate D1 size/query limits, regional/contractual
requirements, and recovery before committing.

## Consequences

- Positive: mature Postgres semantics (RLS, constraints, Alembic migrations) match the
  FastAPI stack; tenant isolation can be enforced in depth (app checks + RLS).
- Negative: another vendor/contract to review (residency, DPA/BAA eligibility for the
  actual plan) before any regulated data; connection pooling behavior must be tested
  with transaction-local identity.
- Either way: server checks organization, patient grants, action, and scope per
  request; no PHI in P0 tables; patient-record/sync tables are added only after
  separate approval. Cost inputs are variables in the
  [cost model](../cost/cost-model.md) — no price is asserted here.
- Revisit trigger: launch-country residency requirements, D1 limit validation, or a
  decision to go TypeScript-first on Workers. Record the outcome in the decisions log
  and supersede this ADR rather than editing it silently.

Refs: PRD §§2, 6, 9, 10 [12] (D1 limits).
