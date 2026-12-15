# Medora Admin — Page Layouts

How every page in `apps/admin` is laid out, what data it reads, what it can
mutate, and where to edit it. Companion file: [admin-components.md](admin-components.md)
(component catalog + `globals.css` tokens). Source of truth is the code; if this
file and the code disagree, fix this file in the same change.

## Ground rules (apply to every page)

- **Minimal metadata only — no PHI, ever.** No patient records, health data, or
  document contents render in admin. Verification documents show metadata only
  (kind/file name/size/hash/upload time); register numbers are **masked**
  (`registerNumberMasked`, e.g. `EG-****-1042`) — never render an unmasked one.
- **Server components by default.** Every page is an async server component
  that calls `requireAdmin()` (or `requireAdmin("<capability>")`) itself, even
  though `(admin)/layout.tsx` also gates. Authorization is enforced per page
  and per server action (`requireAdminAction`), never by hiding nav links.
  Admin role + MFA are required; failures redirect to `/login?reason=…`.
- **Data only via `adminApi`** (`apps/admin/src/lib/api/client.ts`). Every call
  returns `Sourced<T> = { data, source: "api" | "synthetic-demo" }`. Synthetic
  demo data appears **only** in non-production when `MEDORA_API_BASE_URL` is
  unset or the API returns ≥502 and demo data is enabled — and every page that
  can show it renders `<SyntheticBanner source={source} />`, which prints the
  "Synthetic demo data" warning banner. Never remove that banner, never add
  unlabeled fake data, never invent stats.
- **Mutations** are server actions in `actions.ts` next to the page. Pattern:
  `requireAdminAction(capability)` → Zod-parse `FormData` → re-fetch current
  state → re-validate the state transition with the pure helper in `lib/` →
  `adminApi` POST (client adds a fresh `Idempotency-Key: randomUUID()` header
  on every non-GET) → `revalidatePath(...)` → `redirect` back with
  `?notice=` / `?error=` (messages truncated to 300 chars, generic strings
  only — never the reason/note text, never PHI in a URL).
- **Every mutation requires a reason/note** (min 3, max 1000 chars) that lands
  in the audit log. Keep the placeholder copy reminding admins: no patient
  information.
- **States:** route-level `loading.tsx` skeleton + `error.tsx` boundary cover
  all `(admin)` pages; each page additionally renders its own `ErrorState` for
  API failures and `EmptyState` for empty lists (details per page below).
- **Styling:** plain CSS classes from `apps/admin/src/app/globals.css` + shared
  components from `@/components/ui`. No Tailwind, no CSS modules. Inline
  `style={{}}` is used sparingly for one-off spacing with token vars
  (`var(--s-4)` etc.). Verify 390px + desktop, light + dark after UI edits.

## Route table

| Route | File | Gate (beyond admin+MFA) | Mutates? |
|---|---|---|---|
| `/login` | `src/app/login/page.tsx` | public | no |
| `/` | `src/app/(admin)/page.tsx` | — | no |
| `/verification` | `src/app/(admin)/verification/page.tsx` | `admin_verification` | no |
| `/verification/[id]` | `src/app/(admin)/verification/[id]/page.tsx` | `admin_verification` | yes — decision |
| `/models` | `src/app/(admin)/models/page.tsx` | `model_release` | no |
| `/models/[id]` | `src/app/(admin)/models/[id]/page.tsx` | `model_release` | yes — rollout, revoke |
| `/references` | `src/app/(admin)/references/page.tsx` | `model_release` | no |
| `/organizations` | `src/app/(admin)/organizations/page.tsx` | — | no (read-only, P1) |
| `/audit` | `src/app/(admin)/audit/page.tsx` | `audit` | no |
| `/deletion-requests` | `src/app/(admin)/deletion-requests/page.tsx` | `admin_verification` | yes — per-row action |
| `/settings` | `src/app/(admin)/settings/page.tsx` | — | no (read-only) |
| any unknown | `src/app/not-found.tsx` | public | no |
| `/api/auth/login\|callback\|logout` | `src/app/api/auth/*/route.ts` | OIDC flow | session cookie |

All `(admin)` routes render inside the shell from `(admin)/layout.tsx`
(sidebar + `<main class="main">`); `/login` and 404 render standalone inside
the root layout. `metadata.title` template is `"%s · Medora Admin"`, robots
noindex/nofollow (`src/app/layout.tsx`).

---

### Root layout — `apps/admin/src/app/layout.tsx`
- **Route & gate:** wraps everything; no gate.
- **Purpose:** `<html lang="en" suppressHydrationWarning>`, imports
  `globals.css`, sets metadata (title template, description, noindex).
- **Layout tree:**
  ```
  html
  └─ body
     └─ {children}            ← login / not-found / (admin) shell
  ```
- **Data / Actions:** none. Theme is applied via `data-theme` on `<html>` by
  `ThemeToggle` (hence `suppressHydrationWarning`).
- **Edit guide:** site title/description here; do not add fonts/scripts here
  without checking the design rules (Manrope stack is declared in CSS).
- **Watch out:** no analytics, no third-party scripts — admin console.

### Admin shell layout — `apps/admin/src/app/(admin)/layout.tsx`
- **Route & gate:** wraps all `(admin)` routes; `await requireAdmin()`
  (admin role + MFA; redirect `/login?reason=unauthenticated|expired|not_admin|mfa_required|missing_capability`).
- **Purpose:** persistent sidebar navigation + session identity + sign-out.
- **Layout tree:**
  ```
  div.shell                                   grid: 248px minmax(0,1fr)
  ├─ aside.sidebar                            sticky, 100dvh (top bar ≤820px)
  │  ├─ div.brand
  │  │  ├─ span.brand-mark > Icon shield 20
  │  │  └─ "Medora Admin"
  │  ├─ nav.nav[aria-label=Admin]             NAV array, 8 links, Icon 20 + label
  │  │  ├─ /                  Dashboard            (dashboard)
  │  │  ├─ /verification      Verification queue   (shield)
  │  │  ├─ /models            Model releases       (cube)
  │  │  ├─ /references        Reference packs      (book)
  │  │  ├─ /organizations     Organizations        (buildings)
  │  │  ├─ /audit             Audit log            (list)
  │  │  ├─ /deletion-requests Deletion requests    (trash)
  │  │  └─ /settings          Settings             (gear)
  │  └─ div.sidebar-foot                      margin-top:auto
  │     ├─ div.small
  │     │  ├─ div[fontWeight 600]  session.name ?? email ?? subjectId
  │     │  └─ div.muted.tiny       "Synthetic dev bypass — local only" | "Admin · MFA verified"
  │     └─ div.actions
  │        ├─ ThemeToggle                    (Dark/Light button)
  │        └─ form POST /api/auth/logout > button.btn.btn-sm  Icon signout + "Sign out"
  └─ main.main                                max-width 1200px, column, gap --s-5
     └─ {children}                            ← the page
  ```
- **Data:** session from `requireAdmin()` only; no API call.
- **Actions:** sign-out form POST; theme toggle (client component).
- **States:** none — gate failure redirects before render.
- **Edit guide:** add/rename nav entries in the `NAV` array at top of file
  (`[href, label, IconName][]`); new icon names must exist in
  `components/icons.tsx`. Sidebar width is `.shell` in `globals.css` — keep
  `minmax(0,1fr)` (see overflow rule in admin-components.md).
- **Watch out:** nav visibility is **not** authorization — every target page
  re-checks its capability. No active-link highlighting exists today.

### Loading — `apps/admin/src/app/(admin)/loading.tsx`
- **Route & gate:** Suspense fallback for every `(admin)` page while its server
  component fetches.
- **Layout tree:**
  ```
  div.skeleton[height 36, width 40%]          ← fake page title
  Card > SkeletonRows rows=6                  ← aria-busy, shrinking bars
  ```
- **Edit guide:** change row count here only; per-page skeletons don't exist.

### Error boundary — `apps/admin/src/app/(admin)/error.tsx`
- **Route & gate:** client component (`"use client"`), catches render errors in
  any `(admin)` page.
- **Layout tree:**
  ```
  div.stack
  ├─ h1 "Something went wrong"
  ├─ ErrorState  message = error.message || "The admin console could not load
  │              this page. No patient data is stored here."
  └─ div > button.btn "Try again"  onClick=reset
  ```
- **Watch out:** `error.message` is rendered as-is — never throw errors
  containing PHI/secrets from page code.

### Not found — `apps/admin/src/app/not-found.tsx`
- **Route & gate:** any unmatched URL; public (no shell, no gate).
- **Layout tree:**
  ```
  div.login-wrap > div.card.login-card
  ├─ EmptyState title="Page not found" description="This admin page does not exist."
  └─ Link.btn href="/" "Back to dashboard"
  ```
- Also reached via `notFound()` from verification/model detail on API 404.

---

### Login — `apps/admin/src/app/login/page.tsx`
- **Route & gate:** `/login`, public. Reads `?reason=` search param.
- **Purpose:** explain MFA requirement and start OIDC sign-in (or show why
  sign-in was rejected / that OIDC is unconfigured / dev bypass is on).
- **Layout tree:**
  ```
  div.login-wrap                              centered, 100dvh
  └─ div.card.login-card                      max-width 440px, column gap --s-4
     ├─ div.brand > span.brand-mark > Icon shield 20 + "Medora Admin"
     ├─ div
     │  ├─ h1[24/32] "Administrator sign-in"
     │  └─ p.muted.small "Professional verification, model releases and audit
     │                    controls. This console holds minimal metadata only —
     │                    no patient records."
     ├─ div.banner.banner-warning[role=alert]   only if ?reason= is known:
     │     Icon warning 18 + REASONS[reason]
     ├─ div.banner
     │     Icon lock 18 + "MFA required. Admin accounts must complete
     │     multi-factor authentication at the identity provider; sessions
     │     without MFA are rejected."
     ├─ a.btn.btn-primary href=/api/auth/login
     │     "Sign in with your identity provider"        (OIDC configured)
     │  OR div.banner.banner-danger[role=alert]          (not configured)
     │     "OIDC is not configured. Set OIDC_ISSUER, OIDC_CLIENT_ID and
     │      OIDC_REDIRECT_URI."  (env names in span.mono)
     └─ div.banner.banner-warning               only if dev bypass enabled
           "Dev bypass is ON (MEDORA_ADMIN_DEV_BYPASS=true). You are signed in
            as a synthetic local admin. This flag is ignored in production."
           └─ Link.btn.btn-sm href="/" "Open console (synthetic)"
  ```
- **Data:** `oidcConfigured()` + `isDevBypassEnabled()` (env checks, no API).
  `REASONS` map: `unauthenticated`, `expired`, `not_admin`, `mfa_required`,
  `missing_capability` — unknown reasons render nothing.
- **Actions:** plain anchor to `/api/auth/login` (starts auth-code + PKCE);
  no form, no password field anywhere — credentials live at the IdP.
- **States:** the three conditional banners above are the states.
- **Edit guide:** reason copy in the `REASONS` record at top; new gate reasons
  must be added in `lib/auth/gate.ts` **and** here.
- **Watch out:** dev-bypass banner must stay loud and labeled synthetic; the
  flag is ignored in production (`isDevBypassEnabled`).

### Dashboard — `apps/admin/src/app/(admin)/page.tsx`
- **Route & gate:** `/`, `requireAdmin()` (no extra capability).
  `metadata.title = "Dashboard"`, `dynamic = "force-dynamic"`.
- **Purpose:** operational counts, model rollout highlights, recent audit.
- **Layout tree:**
  ```
  PageHeader title="Dashboard"
             description="Operational overview for Medora AI administration.
                          Minimal metadata only — no patient records."
             actions=<Badge tone=accent>Policy {POLICY_VERSION}</Badge>
  SyntheticBanner source
  div.grid-stats                              auto-fit minmax(180px,1fr)
  ├─ StatCard "Pending verifications"     value href=/verification       hint="Professionals awaiting review"
  ├─ StatCard "Verified professionals"    value href=/verification       hint="Currently verified"
  ├─ StatCard "Pending deletion requests" value href=/deletion-requests  hint="Awaiting handling"
  └─ StatCard "Active organizations"      value href=/organizations      hint="With active status"
  Card title="Model releases" actions=Link.btn.btn-sm /models "All releases"
  └─ per release: div.stack
     ├─ div.row-between
     │  ├─ div > Link /models/{id} > strong {revision} + span.muted.small {modelId}
     │  └─ StatusBadge status
     ├─ div.progress[role=progressbar] > div[width rolloutPercent%]
     └─ p.small.muted "Rollout N% · Policy X · Runtime Y+ · {size} ·
                       SHA-256 {shortHash .mono}[ · Released {date}]"
  Card title="Recent audit highlights" actions=Link.btn.btn-sm /audit "Full audit log"
  └─ div.table-wrap > table  Time | Actor (+role .muted.tiny) | Action (.mono)
                             | Entity (+id .muted.tiny.mono) | Outcome (StatusBadge)
  p.small.muted "This console shows minimal operational metadata only. It never
                 displays patient records, health data, or document contents."
  ```
- **Data:** `adminApi.dashboard(session.accessToken)` → `GET admin/dashboard`
  (`DashboardSummary`). Policy badge from `@medora/medical-policy`
  `POLICY_VERSION`.
- **Actions:** navigation only (stat cards, release links, card actions).
- **States:** API error → early return: PageHeader + `ErrorState`
  (`"{message} (code: {code}, request: {requestId})"`) + hint linking to
  `/settings`. Empty releases → `EmptyState "No model releases"`; empty audit
  → `EmptyState "No audit events yet"`. Loading = route skeleton.
- **Edit guide:** add a stat → new `StatCard` in `.grid-stats` + field in
  `DashboardSummarySchema` (`lib/types.ts`) + backend. Release row markup is
  the `data.modelReleases.map` block; audit columns the `recentAudit.map`.
- **Watch out:** counts come only from the API (or banner-labeled synthetic
  demo) — never hardcode or estimate a number here.

### Verification queue — `apps/admin/src/app/(admin)/verification/page.tsx`
- **Route & gate:** `/verification?status=<filter>`,
  `requireAdmin("admin_verification")`.
- **Purpose:** filterable list of professional verification requests.
- **Layout tree:**
  ```
  PageHeader title="Verification queue"
             description="Professional verification requests. Minimal metadata
                          only — document contents are never shown in admin."
  SyntheticBanner source
  ErrorState  (only unknown ?status= → 'Unknown status filter "…". Showing all requests.')
  ErrorState  (only API load error)
  nav.toolbar[aria-label="Filter by status"]
  └─ Link.btn.btn-sm[.btn-primary if active][aria-current=page if active] × 6
       "All (n)" "pending (n)" "verified (n)" "rejected (n)" "expired (n)" "revoked (n)"
       href=/verification  or  /verification?status={f}
  Card title="All requests" | "{status} requests"
  └─ div.table-wrap > table
       Clinician (displayName + subjectId .mono.muted) | Profession |
       Jurisdiction | Status (StatusBadge) | Submitted | Expires |
       Detail → Link.btn.btn-sm /verification/{id} "Review" (pending) | "View"
  ```
- **Data:** `adminApi.listVerifications(token)` → `GET admin/verifications`.
  Filtering, counts, and sorting are client-of-server (in-page): pending view
  sorts oldest-first, all other views newest-first by `submittedAt`.
  `FILTERS = all|pending|verified|rejected|expired|revoked`; invalid
  `?status=` falls back to `all` with an error banner.
- **Actions:** filter links + row Review/View links. No mutation here.
- **States:** load error → banner + `EmptyState "Queue unavailable"`. Empty
  pending → `"No pending requests"` / "The queue is clear…"; other empty
  filters → `"No requests with this status"`.
- **Edit guide:** new status → `FILTERS` + `VerificationStatus` in
  `lib/types.ts` + `statusTone()` in `components/ui.tsx`. Columns in the
  `<thead>`/row map; keep the table inside `.table-wrap` (390px scroll).
- **Watch out:** display name + subject id + profession/jurisdiction only —
  no register number (masked or otherwise) in the list, no documents.

### Verification detail — `apps/admin/src/app/(admin)/verification/[id]/page.tsx`
- **Route & gate:** `/verification/[id]?notice=<action>|error=<msg>`,
  `requireAdmin("admin_verification")`. API 404 → `notFound()`.
- **Purpose:** review one request's metadata and record a decision.
- **Layout tree:**
  ```
  PageHeader title={displayName} | "Verification request"
             description="Review the submitted metadata and record a decision
                          with a reason. Every decision is audit-logged."
             actions=Link.btn.btn-sm /verification "Back to queue"
  SyntheticBanner source
  div.banner[role=status]            only ?notice=approve|reject|expire|revoke
  ErrorState                          only ?error= (sliced to 300 chars)
  ErrorState                          only load error
  Card title="Request"
  └─ DefinitionList: Subject (.mono) · Request ID (.mono) · Profession ·
       Jurisdiction · Register · Register number (masked) (.mono) · Status
       (StatusBadge) · Submitted · Reviewed · Reviewed by ·
       Verification expires · Decision reason      ("—" when null)
  Card title="Documents (metadata only)"
  ├─ p.muted.small  "Document contents are never shown in the admin console…
  │                  confirm against the issuing register before approving."
  └─ div.table-wrap > table  Kind | File name (.mono) | Size |
                             SHA-256 (shortHash, title=full) | Uploaded
  Card title="Decision"
  └─ form.stack  action=decideVerificationAction.bind(null, id)
     ├─ fieldset.field[border none] > legend "Action"
     │  └─ label.row-between[border, radius --r-md, padding --s-3, min-height 48] × allowedActions(status)
     │     ├─ span > input[type=radio name=action required, first defaultChecked]
     │     │         + ACTION_LABELS[action]   (Approve verification / Reject
     │     │           request / Expire verification / Revoke verification)
     │     └─ StatusBadge resultingStatus(action)
     ├─ Field "Verification expiry date (required when approving)"   (only if approve allowed)
     │  ├─ input#expiresAt[type=date min=tomorrow UTC]
     │  └─ span.muted.tiny "Leave empty unless approving — an expiry date
     │                       with any other action is rejected."
     ├─ Field "Reason (required, recorded in the audit log)"
     │  └─ textarea#reason[required minLength 3 maxLength 1000
     │        placeholder="What did you check, and why this decision? No patient information."]
     └─ div.actions > button.btn.btn-primary[type=submit] "Record decision"
  ```
- **Data:** `adminApi.getVerification(id, token)` →
  `GET admin/verifications/{id}`. Allowed actions + resulting status +
  no-action explanation from `lib/verification-state.ts`
  (`allowedActions`, `resultingStatus`, `noActionExplanation`).
- **Actions:** `decideVerificationAction` (`verification/actions.ts`):
  `requireAdminAction("admin_verification")`, Zod `DecisionInputSchema`
  (date-only `expiresAt` normalized to end-of-day UTC), re-fetch +
  `validateDecision(status, input)`, then
  `POST admin/verifications/{id}/decision` with `Idempotency-Key`.
  Approve requires a future expiry; invalid transition → error redirect.
  Success revalidates `/verification`, detail, `/` and redirects
  `?notice={action}`.
- **States:** no allowed actions → `EmptyState "No decision available"` +
  explanation. No documents → `EmptyState "No documents attached"`. Load
  error → banner, cards omitted. Notice copy in `NOTICE_MESSAGES`.
- **Edit guide:** decision labels/notices at top of file; field order in the
  `DefinitionList items` array; transition rules belong in
  `lib/verification-state.ts` (shared with the action) — never inline.
- **Watch out:** register number is `registerNumberMasked` only; documents are
  metadata only — do not add previews/downloads. Reason text never goes in
  the redirect URL (notice is just the action code).

### Model releases — `apps/admin/src/app/(admin)/models/page.tsx`
- **Route & gate:** `/models?notice=|error=`, `requireAdmin("model_release")`.
- **Purpose:** all signed model revisions with rollout state.
- **Layout tree:**
  ```
  PageHeader title="Model releases"
             description="Signed on-device model revisions, their staged
                          rollout, and revocation state. Rollout and
                          revocation are managed per revision."
  div.banner[role=status] ?notice=   ·   ErrorState ?error=
  SyntheticBanner source (only when loaded)   ·   ErrorState load error
  Card title="Releases"
  └─ div.table-wrap > table
       Revision / model (Link /models/{id} .mono revision + .muted.small modelId) |
       Status (StatusBadge) |
       Rollout ("N% — {rolloutStage}" + div.progress[role=progressbar]) |
       Policy version | Runtime min | Size (fmtBytes) |
       SHA-256 (shortHash .mono, title=full) | Created
  ```
- **Data:** `adminApi.listModels(token)` → `GET admin/models`;
  `rolloutStage(percent)` from `lib/model-release.ts`.
- **Actions:** row link to detail only.
- **States:** empty → `EmptyState "No model releases"` / "No signed model
  revision has been published yet." Load error → banner, card omitted.
- **Edit guide:** columns in thead/row map; stage wording in
  `lib/model-release.ts` (shared with detail page).
- **Watch out:** hashes shown shortened with full value in `title=` only;
  no download URLs on this page at all.

### Model release detail — `apps/admin/src/app/(admin)/models/[id]/page.tsx`
- **Route & gate:** `/models/[id]?notice=|error=`,
  `requireAdmin("model_release")`. API 404 / null data → `notFound()`.
- **Purpose:** signed manifest inspection, staged rollout, revocation.
- **Layout tree:**
  ```
  PageHeader title="Model release {revision}"
             description="{modelId} — signed manifest, staged rollout, and
                          revocation for this revision."
             actions=Link.btn.btn-sm /models "All releases"
  div.banner[role=status] ?notice= · ErrorState ?error= · SyntheticBanner · ErrorState load
  Card title="Release"
  ├─ DefinitionList: Release ID (.mono) · Model · Revision (.mono) · Status
  │    (StatusBadge) · Rollout "N% — {stage}" · Policy version ·
  │    Runtime minimum · Download size · SHA-256 (.mono, full) · Created ·
  │    Released · Revoked · Revocation reason
  └─ div.progress[role=progressbar][margin-top --s-4]
  Card title="Signed manifest"                       (manifest present)
  └─ div.stack
     ├─ DefinitionList: Manifest model · Manifest revision (.mono) · Policy
     │    version · Runtime minimum · Download size · SHA-256 (.mono) ·
     │    Signed at · Signature (.mono, truncated 32 chars + …) ·
     │    Manifest revoked (Badge danger "revoked" | success "not revoked") ·
     │    Supported features (Badge accent per feature, _ → space)
     ├─ div > h3 "License notice" + p.small {manifest.licenseNotice}
     └─ div > h3 "Chunks"
        ├─ div.table-wrap > table  Index | Size | SHA-256 (shortHash) |
        │                          Download host (.mono, host only)
        └─ p.muted.tiny "Only the download host is shown; chunk URLs may be
                         signed and are never rendered in full."
     (no manifest → Card "Signed manifest" > EmptyState "No manifest attached")
  Card title="Staged rollout"
  └─ div.stack
     ├─ p.small.muted "Current rollout is N% ({stage}). Stages: 0% not rolled
     │    out, 1–24% early staged, 25–99% staged, 100% fully released. Every
     │    change requires a reason and is written to the audit log."
     ├─ div.banner.banner-warning[role=status]   only rolloutBlockedReason(release)
     └─ form.stack action=updateRolloutAction.bind(null, id)
        ├─ div.form-grid
        │  ├─ Field "Rollout percent (0–100)" > input#rolloutPercent
        │  │     [type=number min 0 max 100 step 1 required defaultValue=current
        │  │      disabled=!canRollout]
        │  └─ Field "Reason" > textarea#rolloutReason[name=reason required
        │        3–1000 placeholder="Why is the rollout changing? Recorded in
        │        the audit log." disabled=!canRollout]
        └─ div.actions > button.btn.btn-primary[disabled=!canRollout] "Update rollout"
  Card title="Revoke this release"
  └─ div.stack
     ├─ div.banner.banner-danger[role=note]
     │    "Safety note. Revocation is enforced when a device next reconnects
     │     and refreshes its manifest. A device that stays offline keeps the
     │     revoked revision until it reconnects… do not treat this action as
     │     an instant kill switch."
     ├─ p.small.muted {revokeBlockedReason}          (revoke not allowed)
     └─ form.stack action=revokeModelAction.bind(null, id)   (allowed)
        ├─ Field "Reason" > textarea#revokeReason[name=reason required 3–1000
        │     placeholder="Why is this revision being revoked? Recorded in the audit log."]
        ├─ Field "Type the revision to confirm: {revision}"
        │  └─ input#confirmRevision[type=text required autoComplete=off
        │        spellCheck=false placeholder={revision}]
        └─ div.actions > button.btn.btn-danger[disabled=!canRevoke] "Revoke release"
  ```
- **Data:** `adminApi.getModel(id, token)` → `GET admin/models/{id}`
  (includes `manifest` when attached). Guards from `lib/model-release.ts`:
  `canRollout`, `canRevoke`, `rolloutBlockedReason`, `revokeBlockedReason`,
  `rolloutStage`.
- **Actions:** `models/actions.ts` — both `requireAdminAction("model_release")`,
  Zod-parse (`RolloutInputSchema` / `RevokeInputSchema`), re-fetch release,
  re-validate (`validateRollout` / `validateRevoke` — revoke requires
  `confirmRevision` to match the revision exactly, **type-to-confirm**), then
  `POST admin/models/{id}/rollout` or `.../revoke` with `Idempotency-Key`
  (confirm value is validated locally, only `{ reason }` is sent).
  Revalidates `/models` + detail; redirects `?notice=…` / `?error=…`.
  Revoking blocks manifest + chunk downloads backend-side; 100% rollout
  supersedes older releases.
- **States:** blocked rollout → warning banner + disabled form; blocked
  revoke → explanation text instead of form; missing manifest → empty state
  card. Disabled UI is convenience only — actions re-validate server-side.
- **Edit guide:** manifest fields in the second `DefinitionList`; chunk table
  columns below it; rollout/revoke rules in `lib/model-release.ts` only.
- **Watch out:** chunk URLs render **host only** (`urlHost()`), signature
  truncated — signed URLs must never appear in HTML. Keep the offline-risk
  safety note verbatim in spirit; revocation is not an instant kill switch.

### Reference packs — `apps/admin/src/app/(admin)/references/page.tsx`
- **Route & gate:** `/references`, `requireAdmin("model_release")`.
- **Purpose:** read-only list of clinically reviewed reference packs.
- **Layout tree:**
  ```
  PageHeader title="Reference packs"
             description="Clinically reviewed reference content distributed to
                          devices as signed, jurisdiction-scoped packs."
  SyntheticBanner source (only when loaded) · ErrorState load error
  div.banner[role=note]
    "Reference packs are clinically reviewed, signed, and jurisdiction-scoped:
     a pack is only served for its stated jurisdiction and language, and
     devices verify the signature and SHA-256 before use. Watch review-due
     and expiry dates — an expired or revoked pack must not be relied on…"
  Card title="Packs"
  └─ div.table-wrap > table
       Name (+ id .muted.mono) | Version (.mono) | Jurisdiction | Language |
       Status (StatusBadge) | Published | Review due | Expiry | Chunks |
       SHA-256 (shortHash .mono, title=full) | Owner
  ```
- **Data:** `adminApi.listReferences(token)` → `GET admin/references`.
- **Actions:** none — read-only.
- **States:** empty → `EmptyState "No reference packs"`. Load error → banner,
  card omitted (note banner always renders).
- **Edit guide:** columns in thead/row map; this is the widest table (11
  cols) — it relies on `.table-wrap` horizontal scroll at 390px.
- **Watch out:** no pack content, no download links — metadata only.

### Organizations — `apps/admin/src/app/(admin)/organizations/page.tsx`
- **Route & gate:** `/organizations`, `requireAdmin()` (no extra capability).
- **Purpose:** read-only clinics/groups with entitlements (P1 per PRD).
- **Layout tree:**
  ```
  PageHeader title="Organizations"
             description="Clinics and groups using Medora, with their
                          membership and plan entitlements."
  SyntheticBanner source (only when loaded) · ErrorState load error
  div.banner[role=note]
    "Organization and entitlement management is P1 in the PRD — this page is
     read-only. Membership, plans, seats, and expiry are shown for support
     and audit purposes and cannot be changed here."
  Card > EmptyState "No organizations"              (only when list empty)
  Card title={org.name} actions=StatusBadge(org.status)     × per org
  └─ div.stack
     ├─ DefinitionList: Organization ID (.mono) · Jurisdiction · Members · Created
     └─ div > h3 "Entitlements"
        ├─ p.muted.small "No entitlements recorded for this organization."  (empty)
        └─ div.table-wrap > table  Plan (+ id .muted.mono) | Status
                                   (StatusBadge) | Seats | Expiry
  ```
- **Data:** `adminApi.listOrganizations(token)` → `GET admin/organizations`.
- **Actions:** none — deliberately read-only until P1.
- **States:** empty list / empty entitlements / load error as above.
- **Edit guide:** org fields in `DefinitionList items`; entitlement columns in
  the inner table. Adding edit controls = P1 scope decision, not a UI tweak.
- **Watch out:** member **count** only — never member identities or patient
  data on this page.

### Audit log — `apps/admin/src/app/(admin)/audit/page.tsx`
- **Route & gate:** `/audit?search=&action=&outcome=&page=`,
  `requireAdmin("audit")`. Page size fixed `PAGE_SIZE = 25`.
- **Purpose:** searchable, paginated record of privileged actions.
- **Layout tree:**
  ```
  PageHeader title="Audit log"
             description="Who did what in the admin console and backend, with
                          the reason recorded for each privileged action."
  SyntheticBanner source (only when loaded)
  div.banner[role=note]
    "No PHI in the audit log. Entries carry actor, action, entity
     identifiers, outcome, and reason only — never patient records… Do not
     paste PHI into reason fields."
  Card title="Search"
  └─ form.toolbar[method=get action=/audit]
     ├─ Field "Search"  > input#auditSearch[name=search type=search
     │     placeholder="Actor, entity, reason, request ID…"]
     ├─ Field "Action"  > input#auditAction[name=action placeholder="e.g. model.revoked"]
     ├─ Field "Outcome" > select#auditOutcome[name=outcome]
     │     "All outcomes" | success | denied | failure
     ├─ button.btn.btn-primary[type=submit] "Search"
     └─ Link.btn /audit "Clear filters"            (only when filters set)
  ErrorState load error
  Card title="Events"
  ├─ div.table-wrap > table
  │    Time | Actor (.mono) | Role | Action (.mono) |
  │    Entity (type + id .muted.mono) | Outcome (StatusBadge) |
  │    Reason ("—" if null) | Request ID (.mono | "—")
  └─ div.row-between[margin-top --s-4]
     ├─ p.muted.small[role=status] "Showing {first}–{last} of {total} events
     │                              · page {page} of {totalPages}"  (variants for 0/empty page)
     └─ div.actions > Link.btn.btn-sm "Previous" | span.btn.btn-sm.muted[aria-disabled]
                      Link.btn.btn-sm "Next"     | span.btn.btn-sm.muted[aria-disabled]
  ```
- **Data:** `adminApi.listAudit({search, action, outcome, page, pageSize:25}, token)`
  → `GET admin/audit?…`. `outcome` whitelisted to `success|denied|failure`,
  `page` parsed ≥1, filters trimmed; pagination links preserve filters via
  `auditHref()`.
- **Actions:** GET search form + pagination links. No mutation.
- **States:** empty with filters → `"No matching audit events"`; empty without
  → `"No audit events"`; page beyond range → empty table + "No events on this
  page · …" status line. Load error → banner, events card omitted.
- **Edit guide:** `PAGE_SIZE`/`OUTCOMES` constants at top; columns in
  thead/row map; keep filter preservation in `auditHref` when adding params.
- **Watch out:** reason text is admin-written free text — the no-PHI banner
  and reason-field placeholders elsewhere are the control; never add record
  contents to audit payloads.

### Deletion requests — `apps/admin/src/app/(admin)/deletion-requests/page.tsx`
- **Route & gate:** `/deletion-requests?notice=<action>|error=<msg>`,
  `requireAdmin("admin_verification")`.
- **Purpose:** work account/data deletion requests with legal-hold support.
- **Layout tree:**
  ```
  PageHeader title="Deletion requests"
             description="Account and data deletion requests. Every action
                          requires a note and is audit-logged."
  SyntheticBanner source
  div.banner[role=status] ?notice=start|complete|reject|legal_hold
  ErrorState ?error= (300-char slice) · ErrorState load error
  Card title="How statuses work"
  └─ div.stack[gap --s-2]
     ├─ p.small "Legal hold pauses deletion… Release the hold with Start…"
     └─ p.small "Completed and rejected are terminal… Complete a request only
                 after the data in scope has actually been deleted; completing
                 here records the outcome, it does not delete data by itself."
  Card title="Requests"
  └─ div.table-wrap > table
       Request (.mono id) | Subject (.mono) | Scope (_ → space) |
       Status (StatusBadge [+ Badge danger "overdue"] [+ note .muted.small]) |
       Requested | Due | Handled by ("—") | Action
       └─ Action cell:
          terminal → span.muted.small "Completed {date}" |
                     "Terminal — no action available"
          else form.stack[gap --s-2, min-width 220]
               action=actOnDeletionAction.bind(null, id)
            ├─ select[name=action required aria-label="Action for deletion
            │     request {id}" defaultValue=first allowed]
            │    Start | Complete | Reject | Legal hold
            │    (legal_hold + start ⇒ "Release hold / resume")
            ├─ input[name=note type=text required 3–1000
            │     placeholder="Note (required, audit-logged)"]
            └─ button.btn.btn-sm.btn-primary[type=submit] "Apply"
  ```
- **Data:** `adminApi.listDeletions(token)` → `GET admin/deletion-requests`.
  Sort: actionable first (oldest first), terminal last. Allowed actions per
  status from `DELETION_ALLOWED` (`lib/deletion-state.ts`); overdue =
  actionable + `dueAt` in the past.
- **Actions:** `actOnDeletionAction` (`deletion-requests/actions.ts`):
  `requireAdminAction("admin_verification")`, Zod `DeletionActionInputSchema`,
  re-fetch via `adminApi.getDeletion`, validate transition against
  `DELETION_ALLOWED`, then `POST admin/deletion-requests/{id}/action` with
  `Idempotency-Key`. Revalidates list + `/`; redirects `?notice={action}`.
  Legal hold blocks complete/reject until released via `start`.
- **States:** load error → banner + `EmptyState "Requests unavailable"`;
  empty → `"No deletion requests"`. Notice copy in `NOTICE_MESSAGES`.
- **Edit guide:** action labels/notices at top; transition map in
  `lib/deletion-state.ts` (shared page + action); explainer card copy inline.
- **Watch out:** subject is an opaque id (`.mono`) — never resolve it to a
  person/record here. Note text never goes in the redirect URL. "Complete"
  records an outcome; actual anonymization is backend-side.

### Settings — `apps/admin/src/app/(admin)/settings/page.tsx`
- **Route & gate:** `/settings`, `requireAdmin()`.
  `metadata.title = "Settings"`, `dynamic = "force-dynamic"`.
- **Purpose:** read-only configuration/session status; never shows secrets.
- **Layout tree:**
  ```
  PageHeader title="Settings"
             description="Read-only configuration status for this admin
                          console. Secrets and tokens are never displayed."
  div.banner.banner-danger[role=alert]     only production + dev flags set:
    "Production warning: dev bypass / demo data environment flags are set in
     a production environment. They are ignored when NODE_ENV=production, but
     they must be removed from the deployed configuration."
  div.grid-2                                auto-fit minmax(300px,1fr)
  ├─ Card title="Environment" > DefinitionList:
  │    Environment (NODE_ENV) (Badge accent prod | warning) ·
  │    Backend API base URL ("Configured · {host .mono}" | Badge warning "not configured") ·
  │    Medical policy version · Session secret (ADMIN_SESSION_SECRET)
  │    (Badge success "configured (32+ chars)" | danger "missing or too short")
  ├─ Card title="Authentication (OIDC)" > DefinitionList:
  │    OIDC configured (Badge success yes | warning no) · Issuer host (.mono) ·
  │    Admin role name (.mono) · MFA ACR values configured
  │    ("yes" | "no (amr/acr heuristics apply)")
  │    + p.small.muted MFA/role-claims explanation
  ├─ Card title="Development flags" > DefinitionList:
  │    Dev bypass (MEDORA_ADMIN_DEV_BYPASS) (Badge warning enabled | success disabled) ·
  │    Synthetic demo data (MEDORA_ADMIN_DEMO_DATA) (same)
  │    + p.small.muted "Both flags are local-development only…"
  └─ Card title="Your session" > DefinitionList:
       Subject (.mono) · Name · Email · Roles (joined) ·
       MFA verified (Badge success yes | danger no) ·
       Dev bypass session (enabled/disabled badge) · Expires
  Card title="Security notes"
  └─ ul.stack.small  6 bullets: no PHI · token server-side in httpOnly cookie ·
       mutations need reason + audit · server-side authorization ·
       demo data dev-only banner-labeled · keep secrets in secret store
  ```
- **Data:** env vars + session only — **no API call, no SyntheticBanner**
  (nothing synthetic renders). URLs reduced to host via `hostOnly()`;
  secret shown only as configured/missing. Policy version from
  `@medora/medical-policy`.
- **Actions:** none.
- **States:** production-warning banner is the only conditional state.
- **Edit guide:** add a row = one `[label, value]` pair in the relevant
  `DefinitionList items`; badge helper `onOff()` at top. New env vars must
  render as host/boolean/badge — never the raw value.
- **Watch out:** this page is the template for "show configuration without
  leaking it" — tokens, client secrets, full URLs with credentials must
  never render here or anywhere in admin.
