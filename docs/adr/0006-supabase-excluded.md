# ADR-0006: Supabase is excluded

- **Status:** Proposed (stated as excluded in PRD v2.0 and AGENTS.md; formal acceptance pending)
- **Date:** 2026-12-15 (per PRD v2.0)
- **Deciders:** Product owner, backend

## Context

Supabase is a common default for auth/Postgres/storage in Expo apps, so the exclusion
needs to be explicit to prevent well-meaning reintroduction via templates, tutorials,
or agent defaults. The PRD header and §2 state: "Supabase is excluded." The proposed
stack is Neon PostgreSQL ([ADR-0001](0001-neon-vs-d1.md)), an independent OIDC
provider (TBD, auth-code + PKCE), FastAPI, and Cloudflare R2 for model/reference
distribution, with a mandatory encrypted local store regardless of backend choice.

## Decision

Do not use Supabase for database, auth, storage, realtime, edge functions, or client
SDKs in Medora AI. Do not add `@supabase/*` dependencies, Supabase project URLs/keys,
or Row Level Security policies modeled on Supabase conventions. Tenant isolation is
implemented with Neon RLS + server-side checks (or explicit per-query authorization
in the D1 alternative), and identity comes from the selected OIDC provider.

## Consequences

- Positive: one clear backend story for reviewers, store declarations, and vendor
  contracts; no accidental second data processor or PHI surface.
- Negative: no Supabase conveniences (hosted auth UI, storage, realtime); the team
  owns OIDC integration, verification workflows, and deletion/export plumbing.
- Enforcement: dependency/license inventory and secret scans in CI should flag
  Supabase packages/endpoints; code review rejects reintroduction. Reversing this ADR
  requires a product decision, privacy/vendor review, and a superseding ADR — not a
  quiet dependency add.

Refs: PRD title block, §§2, 6, 9.
