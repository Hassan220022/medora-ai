# Team D Report — Admin Console (`apps/admin/**`)

**Workers:** D1 dashboard/settings/auth-tests/README · D2 verification/deletion · D3 models/references/orgs/audit.
Coordinator wrote the foundation (package/configs, typed API client, OIDC/session, design shell, login/layouts), spawned the 3 workers in parallel with disjoint file ownership, then integrated and fixed flagged gaps.
**No install was run** (orchestrator integrates; RAM tight). Nothing outside `apps/admin/**` was edited.

## Pages checklist

- [x] `/login` — OIDC sign-in, MFA-required notice, denial reasons, dev-bypass notice (local only)
- [x] `/` dashboard — queue counts, model versions w/ rollout bars, audit highlights, policy version
- [x] `/verification` — queue, status filters + counts, oldest-pending first
- [x] `/verification/[id]` — detail, jurisdiction/register (masked), document **metadata only**, approve/reject/expire/revoke with required reason (+ future expiry on approve), audit entry via backend/demo store
- [x] `/models` — releases, status, rollout %, policy/runtime versions, size, hash
- [x] `/models/[id]` — manifest view (chunks, hashes, host-only URLs, license, features, signature), staged rollout form, revocation with type-the-revision confirmation
- [x] `/references` — reference pack versions, jurisdiction/language, review/expiry, owner
- [x] `/organizations` — orgs, membership counts, entitlements (read-only; P1 per PRD)
- [x] `/audit` — search/action/outcome filters, pagination, no-PHI note
- [x] `/deletion-requests` — queue, start/complete/reject/legal-hold with required note, overdue flag
- [x] `/settings` — environment, OIDC config status (host only), MFA, dev-flag status, session, security notes
- [x] Loading skeletons, error boundary, 404, empty states, light/dark themes, 390px + desktop layouts

## What is real vs demo-data

**Real code:** Next.js App Router (Next ^16, React ^19.2, TS strict, zod), OIDC authorization-code + PKCE with discovery, JWKS id-token verification (issuer/audience/nonce via `jose`), role extraction (`roles`/`groups`/`realm_access`/`role`), MFA enforcement (`amr`/`acr`), admin gate on the protected layout + every page + every server action, HMAC-signed session cookie with AES-256-GCM-encrypted access token, typed API client (zod-validated responses, structured `ApiError`, `Idempotency-Key` on mutations, token server-side only), verification/deletion/model state machines re-validated server-side before API calls, security headers, no-store caching.

**Synthetic demo data:** only when `NODE_ENV != production` and (demo flag / dev bypass / no `MEDORA_API_BASE_URL`, or backend unreachable). Every affected page shows a "Synthetic demo data" banner; names/ids/hashes are invented; demo mutations live in an in-memory store and append synthetic audit entries. Demo data is never presented as real, and the fallback is disabled in production.
Dev auth bypass (`MEDORA_ADMIN_DEV_BYPASS=true`) is explicit-flag, local-only, and ignored in production.

**No PHI by design:** admin types carry minimal metadata only (subject ids, masked register numbers, document metadata, hashes). No patient records, document contents, or signed download URLs are rendered.

## Backend contract assumed (Team C to confirm)

`GET /admin/dashboard`, `GET /admin/verifications[/{id}]`, `POST /admin/verifications/{id}/decision`,
`GET /admin/models[/{id}]`, `POST /admin/models/{id}/rollout|revoke`, `GET /admin/references`,
`GET /admin/organizations`, `GET /admin/audit?search&action&outcome&page&pageSize`,
`GET /admin/deletion-requests[/{id}]`, `POST /admin/deletion-requests/{id}/action`.
List endpoints may return an array or `{items}`. Errors: `{error:{code,message,requestId}}`.
Backend must independently enforce role/MFA, state transitions, expiry validation, idempotency, and audit writes — admin-side checks are defense-in-depth, not authority.

## Integration fixes applied after worker reports

- Custom `OIDC_ADMIN_ROLE` now **replaces** the default `admin` role (was widening); test + README updated.
- Extracted shared `src/lib/deletion-state.ts` (was duplicated in page/actions); added `adminApi.getDeletion`.
- Demo store now blocks rollout of superseded releases too.
- Vitest aliases added for `@medora/*` workspace TS sources.

## Tests written (not yet run — no install)

`auth-gate.test.ts` (gate matrix, MFA, custom role, dev/demo flag truth tables),
`session.test.ts` (encode/decode round-trip, token encryption, tamper/wrong-secret → null),
`verification-state.test.ts` (full 6×4 transition matrix, decision validation),
`forms.test.ts` (zod form schemas), `model-release.test.ts` (rollout/revoke validation, stage boundaries).
Pure helpers were smoke-run directly via Node type-stripping by workers/coordinator and passed.

## Verification still needed after install

1. `pnpm install` (workspace root), then `pnpm --filter @medora/admin typecheck && test && lint && build`.
2. Confirm Next 16 / React 19.2 / eslint-config-next / vitest versions resolve; adjust pins if the registry differs.
3. Run dev server: verify 390px + desktop, light + dark, visually (not yet seen rendered).
4. Reconcile `/admin/*` endpoints + error shape with Team C; test against the real API (demo fallback must not mask live errors — it only triggers on 502+ in dev).
5. Test OIDC against the chosen IdP: PKCE, role claim shape, MFA `amr`/`acr` values, session expiry, logout.
6. Confirm `next/headers` import in `session.ts` is fine under vitest after install.
7. Known minor: `RevokeInputSchema` trims `confirmRevision` (UX choice); audit `action` filter is exact-match in demo client — align with Team C semantics.
8. Contract suggestion for orchestrator: add a dedicated deletion capability to `@medora/medical-policy` (deletion currently gates on `admin_verification`).

## Files

49 files, ~3,900 lines (TS/TSX/CSS) plus README. Entry points: `src/app/(admin)/`, `src/lib/api/client.ts`, `src/lib/auth/`, `README.md`.
