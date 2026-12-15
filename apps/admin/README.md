# Medora AI — Admin Console

Internal administration console for Medora AI: professional verification review,
model release rollout/revocation, reference packs, organizations, audit log,
deletion requests, and configuration status.

Built with Next.js (App Router, server components) and TypeScript (strict).
It talks server-side to the backend API v1 (`apps/api`, Team C); the admin
access token never reaches the browser.

## No-PHI principle

This console handles **minimal operational metadata only**. It never displays,
stores, or logs patient records, health data, report contents, or verification
document contents. Verification entries carry masked register numbers and
document hashes/sizes — not the documents themselves. Deletion requests and
audit events reference opaque subject/entity ids. Do not add fields that carry
PHI to admin types, API responses, URLs, or logs.

## Quick start (synthetic demo, no backend / no IdP)

From the repository root (pnpm workspace; Node >= 22.13):

```bash
pnpm install
cp apps/admin/.env.example apps/admin/.env.local
```

In `apps/admin/.env.local` set a local session secret and the two
development-only flags:

```bash
ADMIN_SESSION_SECRET=<32+ random characters>
MEDORA_ADMIN_DEV_BYPASS=true
MEDORA_ADMIN_DEMO_DATA=true
# MEDORA_API_BASE_URL can stay unset for pure demo mode
```

Then:

```bash
pnpm --filter @medora/admin dev   # or: pnpm admin:dev
```

Open http://localhost:3100. Dev bypass signs you in as a synthetic local admin
and synthetic demo data is served in place of the backend. Every page showing
demo data carries a **"Synthetic demo data"** banner — names, ids, and hashes
are invented for local development, never real people or records. Demo
mutations (decisions, rollout, revocation, deletion actions) are kept in an
in-memory store for the dev session only.

Both flags are hard-disabled when `NODE_ENV=production`
(`isDevBypassEnabled` / `isDemoDataEnabled` in `src/lib/auth/gate.ts`), but
they must still never be set in a deployed environment.

## Running against the real backend + OIDC

```bash
pnpm install
pnpm --filter @medora/admin dev     # development, port 3100
pnpm --filter @medora/admin build
pnpm --filter @medora/admin start   # production, port 3100
```

Configure `apps/admin/.env.local` (or the deployment secret store) per the
table below, with dev bypass and demo data off.

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `MEDORA_API_BASE_URL` | Yes (except pure demo mode) | Backend API v1 base URL, e.g. `http://localhost:8000`. Server-side only. |
| `OIDC_ISSUER` | Yes (real sign-in) | OIDC issuer URL; discovery via `/.well-known/openid-configuration`. |
| `OIDC_CLIENT_ID` | Yes (real sign-in) | OIDC client id for this console. |
| `OIDC_CLIENT_SECRET` | If issued by the IdP | OIDC client secret. Server-side only; never commit. |
| `OIDC_REDIRECT_URI` | Yes (real sign-in) | Must match the IdP registration, e.g. `http://localhost:3100/api/auth/callback`. |
| `OIDC_ADMIN_ROLE` | No (default `admin`) | Role name that grants admin access (see claims below). |
| `OIDC_MFA_ACR_VALUES` | No | Comma-separated `acr` values accepted as MFA proof. If unset, `amr`/`acr` heuristics apply. |
| `ADMIN_SESSION_SECRET` | Yes | 32+ random characters. Signs the session cookie and encrypts the access token inside it. |
| `MEDORA_ADMIN_DEV_BYPASS` | No | `true` = synthetic local admin session. Development only; ignored in production. |
| `MEDORA_ADMIN_DEMO_DATA` | No | `true` = synthetic demo data fallback. Development only; ignored in production. |

## OIDC setup, MFA, and role claims

- Flow: authorization code + PKCE, provider-agnostic via issuer discovery
  (`src/lib/auth/oidc.ts`). Register the redirect URI above and the
  `openid profile email` scopes with your IdP.
- **MFA is mandatory for admins.** Enforce it at the IdP, and note the console
  independently rejects a session whose ID token does not assert a second
  factor: an `amr` claim containing one of `mfa`, `otp`, `totp`, `hwk`, `swk`,
  `webauthn`, or an `acr` claim matching `OIDC_MFA_ACR_VALUES` (falling back to
  an `mfa|aal2|loa2|2fa` pattern). Rejected sign-ins land on `/login` with a
  reason such as `mfa_required` or `not_admin`.
- **Admin role claims:** roles are collected from the `roles` and `groups`
  array claims, Keycloak-style `realm_access.roles`, and a singular `role`
  string claim. The session must contain the `OIDC_ADMIN_ROLE` value
  (default `admin`); note the gate also always accepts the literal `admin`
  role; a custom `OIDC_ADMIN_ROLE` replaces the default `admin` role rather than widening it.
- Capability checks (`admin_verification`, `model_release`, `audit`) come from
  `@medora/medical-policy` and are enforced server-side on pages and actions.
- Session: 8-hour httpOnly cookie (`medora_admin_session`), HMAC-signed, with
  the backend access token AES-256-GCM encrypted inside it
  (`src/lib/auth/session.ts`). `Secure` is set in production.

## Backend endpoints assumed

Typed client: `src/lib/api/client.ts`. All calls are server-side, send
`Authorization: Bearer <access token>`, carry an `Idempotency-Key` on
mutations, and validate responses with Zod (`src/lib/types.ts`). If Team C
names differ, adjust the client and record it in the team report.

| Method | Path | Used for |
| --- | --- | --- |
| GET | `/admin/dashboard` | Dashboard counts, model releases, recent audit |
| GET | `/admin/verifications` | Verification queue |
| GET | `/admin/verifications/{id}` | Verification detail |
| POST | `/admin/verifications/{id}/decision` | Approve / reject / expire / revoke (reason required) |
| GET | `/admin/models` | Model releases |
| GET | `/admin/models/{id}` | Model release detail |
| POST | `/admin/models/{id}/rollout` | Set rollout percent (reason required) |
| POST | `/admin/models/{id}/revoke` | Revoke a release (reason required) |
| GET | `/admin/references` | Reference packs |
| GET | `/admin/organizations` | Organizations and entitlements |
| GET | `/admin/audit?search=&action=&outcome=&page=&pageSize=` | Audit log |
| GET | `/admin/deletion-requests` | Deletion requests |
| POST | `/admin/deletion-requests/{id}/action` | Start / complete / reject / legal hold (note required) |

List endpoints may return either a bare array or `{ "items": [...] }`.
Errors are expected as `{ "error": { "code", "message", "requestId" } }`
(a FastAPI-style `detail` string is also handled).

In development only, when demo data is enabled, an unconfigured or
unreachable (5xx) backend falls back to banner-labeled synthetic data.
4xx responses are never masked by demo data.

## Pages

| Route | Purpose |
| --- | --- |
| `/` | Dashboard: pending verifications, verified professionals, pending deletions, active organizations, model releases with rollout, recent audit highlights |
| `/verification` (+ detail) | Professional verification queue and decisions |
| `/models` (+ detail) | Model releases, rollout control, revocation |
| `/references` | Reference packs |
| `/organizations` | Organizations and entitlements |
| `/audit` | Audit log with search/filter/pagination |
| `/deletion-requests` | Account/data deletion handling |
| `/settings` | Read-only configuration status (hosts and flags only — never secrets) |
| `/login` | Sign-in entry and access-denied reasons |

## Security notes

- No PHI anywhere in this app: no patient records in pages, URLs, logs, or
  error messages. Keep it that way when extending types or endpoints.
- Authorization is enforced server-side (`requireAdmin` /
  `requireAdminAction`) on every page and mutation — hiding navigation is
  not a control. The backend must independently authorize admin calls; this
  console is not the only line of defense.
- Every mutation requires a human-entered reason/note and is expected to be
  audit-logged by the backend.
- Secrets (`ADMIN_SESSION_SECRET`, `OIDC_CLIENT_SECRET`) live only in the
  deployment secret store / local `.env.local`; never commit them, never
  render them (Settings shows configuration status and hosts only).
- Dev bypass and synthetic demo data are development-only and ignored in
  production; still, never set those flags in deployed environments.
- `robots: noindex` is set; deploy behind your normal admin network controls
  (VPN / access proxy) in addition to OIDC + MFA.

## Tests

```bash
pnpm --filter @medora/admin test        # vitest run
pnpm --filter @medora/admin typecheck   # tsc --noEmit (strict)
pnpm --filter @medora/admin lint
```

Unit tests cover the access gate (`src/lib/__tests__/auth-gate.test.ts`:
unauthenticated, expired, not-admin, MFA required, dev-bypass MFA skip,
capabilities, custom admin role, production flag disabling) and the session
cookie codec (`src/lib/__tests__/session.test.ts`: encode/decode round-trip,
access-token encryption at rest in the cookie, tampered signature/payload,
garbage input).

## Known limitations / verification still needed

- Dependencies were not installed when these files were written; after
  `pnpm install`, run `test`, `typecheck`, `lint`, and `build`, and verify
  the UI at 390px and desktop, light and dark, before calling it done.
  In particular confirm Vitest resolves the `@medora/medical-policy`
  workspace package (TypeScript source entry) under the current
  `vitest.config.ts`; if it cannot, that config (foundation-owned) needs a
  resolve/server-deps adjustment.
- Backend admin endpoints above are assumed from the shared contract; they
  must be reconciled with Team C's actual routes, response shapes, and
  authorization behavior, then verified end-to-end against a running API.
- OIDC has not been verified against a real identity provider: discovery,
  PKCE exchange, role-claim mapping, and MFA `amr`/`acr` assertions need a
  live IdP test, including a non-MFA and a non-admin rejection.
- No pagination on verification/model/organization/deletion lists yet
  (audit is paginated); add it when backend volumes require.
- Demo mode is an in-memory, per-process store for local development only;
  it is not persistence and must never be mistaken for real data.
