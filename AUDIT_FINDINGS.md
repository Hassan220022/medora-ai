# Medora AI — Double-Agent Codebase Audit

Run: 12 agents, all `deepseek/deepseek-flash` (DeepSeek V4.1 Flash, direct API).
Method: 6 partitions × (primary audit → adversarial verifier + independent second sweep).
1,593,558 tokens. Every P0/P1 below was re-opened at the cited line by the verifier; the two P0s were also spot-checked by the orchestrator.
Scope excluded: `node_modules`, `ios/Pods`, `ios/build`, `android/build`, `.expo`, lockfiles, generated assets.

---

## P0 — Critical (confirmed, ship-blocking)

### 1. Backend — RLS blocks returning-login sync (500 on every claim change)
`apps/api/app/repositories/repositories.py:122-131`
`session.flush()` at :130 runs **before** `set_rls_setting(session, "app.identity_id", identity.id)` at :131.
`identities_update` (`infra/neon/02_rls_policies.sql:86-89`, mirrored in `0001_initial.py:73-75`) requires `id = current_setting('app.identity_id') OR medora_is_admin()`.
On Neon the UPDATE matches 0 rows → SQLAlchemy `StaleDataError` (500). SQLite tests cannot see it.
**Fix:** set `app.identity_id` right after resolving the identity, before any mutation/flush.

### 2. Mobile — role / profileId / patientScopeId are never persisted → data invisible after restart
`apps/mobile/src/state/store.ts:68-76,108-117,145-154` + `apps/mobile/app/_layout.tsx:29-38`
`PersistedPrefs` holds only locale/arabicEnabled/theme/onboarding/localOnly/demoMode. Nothing rehydrates role or profileId from the encrypted DB.
On cold start: `role:"guest"`, `profileId:null` → `LockGate` opens the `guest` vault instead of `patient:<profileId>`; `usePatientScope()` returns `"guest-local"`; writes hit FK violations.
**Fix:** persist the non-PHI pointers (role, profileId UUID, patientScopeId UUID) in the encrypted DB; rehydrate in `hydrate()` before `setActiveVaultId`; block the app with an explicit "no local profile" state instead of leaking the sentinel scope into queries.

### 3. Backend — admin "complete deletion" deletes nothing (RLS context is admin, not owner)
`apps/api/app/services/deletion.py:89-180` + `apps/api/app/api/admin_routes.py:557-599`
`consent_grants_update` (`02_rls_policies.sql:142-145`), `entitlements_update` (:181-184) are owner/grantee-only; `patient_records_select`/`document_metadata_select` (:204-206, :225-227) expose nothing to admin. `records`/`documents` lists come back empty, bulk updates hit 0 rows, and `sync_change_log_insert` (:242-244) raises RLS error whenever a record exists. Result: 500 or "completed" with nothing deleted.
`apps/api/tests/test_admin_api.py:445-514` seeds only an `Identity`.
**Fix:** dedicated admin-scoped deletion routine (SECURITY DEFINER or tx-local admin-deletion setting) with rowcount assertions; seed records + consents in the test.

---

## P1 — High (confirmed)

### Backend / DB
1. `infra/neon/02_rls_policies.sql:26-36` (+ `0001_initial.py:268-280`) — `medora_is_admin()` is `SECURITY DEFINER SET row_security = off`, owned by `medora_migrator` which is `NOBYPASSRLS` (`infra/neon/01_roles.sql:26-41`), and reads `identities` under `FORCE ROW LEVEL SECURITY`. Postgres raises "query would be affected by row-level security policy" → every policy that calls it (admin, audit, appointments, orgs) errors on Neon. Fix: own the definer in a BYPASSRLS role, or use a non-RLS admin-claims table; smoke-test on a Neon branch.
2. `apps/api/app/services/consent.py:61-63` — `session.get(Identity, grantee_id)` for an arbitrary identity; `identities_select` (:78-80) exposes only own row/tombstone/admin (and admin check is broken per #1) → consent creation always returns 404 `grantee_not_found` on Neon. Fix: narrow SECURITY DEFINER existence check, or rely on FK and map `IntegrityError`.
3. `apps/api/app/services/manifest.py:43-50,80-91,103-135` — signs canonical JSON with **HMAC-SHA256 hex**, omits `keyId`/`signatureAlgorithm`/`hardwareVariants`. `packages/contracts/src/index.ts:190-201` requires `keyId` + `signatureAlgorithm:"ed25519"`; `apps/admin/src/lib/types.ts:30` parses with `ModelManifestSchema`; `apps/mobile/modules/model-download/src/manifest.ts:371-376,456-482` verifies a 64-byte base64 **Ed25519** signature against an embedded public key. HMAC can never verify client-side (PRD §4). Also chunk URLs are re-presigned per read (`manifest.py:108-110`) so the stored signature covers stale, 900 s-expiring URLs. Fix: Ed25519 over the client's `canonicalizeManifestForSigning`, emit contract fields, stable/rotating chunk URLs.
4. `apps/api/app/auth/oidc.py:125-130` + `apps/api/app/auth/principal.py:15-22` — roles are unioned from **every** `resource_access.<client>` claim, not just `settings.oidc_client_id`; broad aliases (`superadmin`, `administrator`, `provider`) widen it. Any unrelated client's `admin` role becomes Medora admin. Fix: read only `resource_access[settings.oidc_client_id]` (+ explicit realm roles); add foreign-client token tests.
5. `apps/api/app/services/authorization.py:45-67` + `apps/api/app/services/sync.py:81-88` — `ProfessionalProfile.status` / `effective_status()` / `expires_at` / `offline_authorization_expires_at` are never consulted (`effective_status` has zero call sites). A revoked/expired/unverified clinician with a live consent grant keeps full read/write. PRD §6 violated. Fix: gate all non-owner access on verified + unexpired + role match; add revocation tests.
6. `apps/api/app/services/admin.py:48,92-115` vs `apps/api/app/api/schemas.py:29-35,91` — review documents filtered on `kind in ("license","credential","verification")`, but `DocumentKind` only allows `lab_report|medical_letter|prescription|imaging_report|other` → no upload can produce them (422); `documents` is always `[]`. `document_metadata_select` gives admin no read anyway. `deletion.py:231,258` reuses the same dead filter. Fix: dedicated verification-document kinds/table + admin RLS policy.
7. `apps/api/app/services/deletion.py:75-180` — account deletion leaves PHI in `EncounterVersion.payload` (`models.py:428-430`), `SyncChangeLog.payload` (:470-489; only SELECT/INSERT policies exist so the app role can never purge), `ProfessionalProfile.register_name` (:248 is verification_documents scope only), `Appointment.reason_code` (:511), and R2 object bytes (module docstring admits no purge job). Contradicts PRD §6. Fix: overwrite/anonymize every payload table, purge change log, clear profile/appointment fields, enqueue+verify R2 delete, assert all-gone in a test.

### Mobile JS
8. `apps/mobile/app/(patient)/scanner.tsx:100-102` + `extraction-review.tsx:96-99` + `src/ai/documentPipeline.ts:767-773` — manual-entry confirm writes a synthetic `tempDocId` into `observations.document_id`, which is `REFERENCES documents(id)` with `PRAGMA foreign_keys = ON` (`src/db/database.ts:234,289`) → every manual save throws `SQLITE_CONSTRAINT_FOREIGNKEY` on device. Fix: pass `document_id: null` when no document row exists, or insert a real `kind:"other"` document first; assert existence in `confirmCandidates`.
9. `apps/mobile/src/ai/aiService.ts:483-489,502` + `src/ai/retrieval.ts:38-44` — `medicationInfo` only excludes `synthetic-demo-pack`, so `packId:"patient-documents"` chunks (the patient's own OCR text) pass the filter and get injected under "Licensed reference excerpts". Expired/unreviewed packs pass too. Fix: allowlist from `reference_packs` where `packId != 'patient-documents'` and reviewed + unexpired; abstain when empty.
10. `apps/mobile/src/ai/retrieval.ts:31-44` + `aiService.ts:323-330` — `retrieveSources` builds chunks from `document_pages.ocr_text` regardless of `extractionState` (`pending`/`extracted`), and `chat()` calls `runSafetyGates` with no `observations` so the unconfirmed-OCR abstention never fires. Unconfirmed OCR values are explained as "Your document". Fix: exclude non-`confirmed` documents from retrieval; pass scope observations into the chat gate.
11. `apps/mobile/src/api/sync.ts:85-105` — consent check is default-allow: `if (!scope) return true` (:91) and with no consent event `latest` is `undefined` → falls through to `return true` (:105). No screen ever records a `sync`/`share` consent, so flipping `localOnly` off makes every queued entity uploadable. Fix: default-deny (`latest?.granted === true`), require a scope on uploadable entities, add the missing UI.
12. `apps/mobile/src/security/vault.ts:436-442` + `export-delete.tsx:62-65`, `summary-export.tsx:77-80`, `approval-export.tsx:57-60` — `vaultExportTemp` writes the full plaintext export to `cacheDirectory/medora-exports/…` and callers ignore the returned path, never deleting it. PHI sits unencrypted in a generic cache dir indefinitely (only `vaultClearAll` removes it, vault.ts:469-471). Fix: delete in `finally` after share; `shareText` already shares the payload.
13. `apps/mobile/app/(patient)/scanner.tsx:66-67,73-77` + `documentPipeline.ts:464,474` — camera/picker plaintext source URI (`copyToCacheDirectory: true`) is never deleted after the encrypted copy is written. Fix: `fs.deleteAsync(uri,{idempotent:true})` on success and failure.
14. `apps/mobile/src/db/repositories.ts:71-75,95,747-775` + `approval-export.tsx:34-42,61`, `review-queue.tsx:32`, `soap-editor.tsx:59-60` — no service-level role/capability check on note approval, signature, or export-state writes; `setRepositoryActorRole` has zero callers so every audit event (incl. clinician approvals/exports) is attributed to `actorRole:"patient"`. AGENTS.md: role authorization enforced in services. Fix: policy-checked service functions asserting `can(role,"note_draft")` + pass the actor into audit events.
15. `apps/mobile/app/(onboarding)/verification-status.tsx:44-50` + `sign-in.tsx:37-39` — clinician role and `professionalStatus:"verified"` are granted purely from client state; `expiresAt`/`offlineAuthorizationExpiresAt` (contracts:207-211) are never checked; expired verification keeps full capability. Fix: grant only when verified && unexpired; gate offline on `offlineAuthorizationExpiresAt`; re-verify on any connected action.
16. `apps/mobile/app/(shared)/appointments.tsx:56-65` — with `localOnly` off, the whole encounter (title, clinicianName, location, scope) is POSTed via `api.createAppointment` with no consent-ledger check and no confirmation dialog. Fix: require an explicit share consent + confirmation naming what leaves the device.

### Native
17. `apps/mobile/modules/document-processing/android/build.gradle:45` — Android OCR depends on `com.google.android.gms:play-services-mlkit-text-recognition:19.0.2` (unbundled, Play Services downloads the model on demand), while build.gradle:40-42, `OcrService.kt:11-19`, README.md:19,40-43 and `src/types.ts:11-16` claim a bundled `com.google.mlkit:text-recognition` with "no silent downloads". First-use OCR is a silent download or hard failure without GMS. Fix: bundled artifact, or resolve the 16KB alignment blocker; update docs; CI guard against `play-services-mlkit`.
18. `apps/mobile/modules/model-download/src/index.ts:269-320`, `ios/ModelStore.swift:393-401,142-148,230,280`, `android/.../ModelStore.kt:537-542,335-337,401,424` — `modelId` is never validated on the bridge or in either native store. `removeModel("../../medora-vaults")` resolves to the vault dir (`VaultFormat.swift:188` / `.kt:179`); `state/"../../medora-vaults/x".json` deletes vault artifacts; `../medora-vault-keys/<hash>` (`KeyManager.kt:340`) hits key metadata. `SAFE_ID` exists only in `manifest.ts:43,174`. Fix: validate `^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$`, reject `..`, canonicalise + assert the target stays under `root/models|state|downloads/staging`.

### Admin
19. `apps/admin/src/lib/api/client.ts:65-74` — `withDemo` applies to **POST** mutations: with demo enabled and no `MEDORA_API_BASE_URL` the backend is never called (:66), and on any `ApiError.status >= 502` / `invalid_api_response` (:69-70, :59-60) the mutation replays against the in-memory store. Actions ignore `Sourced.source` and redirect with a success notice (`verification/actions.ts:72`, `models/actions.ts:71-75,97-101`, `deletion-actions.ts:56`) → admin sees "Verification approved"/"Revision revoked" for writes that never hit the backend. Non-production only (`gate.ts:32`) but reachable on any preview/staging without `NODE_ENV=production`. Fix: fallback only for GET + `api_unreachable`/`api_not_configured`; refuse demo mutation outcomes.

### CI / Eval
20. `.github/workflows/ci.yml:142-150` — eval unit tests never run: `compgen -G "evaluation/**/test_*.py"` matches nothing with globstar off (verified), and `unittest discover -s evaluation` runs 0 tests (verified). All 17 tests (drift, red-flag/unsafe regexes, schema, faulty-engine detection, golden coverage) are dead in CI. Fix: `python3 -m unittest discover -s evaluation/clinical-tests/tests -t evaluation/clinical-tests -v` (verified 17 pass).
21. `.github/workflows/migrate.yml:26-27,36-37` — `DATABASE_URL: ${{ env.DATABASE_URL_DIRECT }}` reads the `env` context, which is fixed at parse time and never populated by the Infisical `$GITHUB_ENV` exports → resolves to `""`; both `create_engine` and `alembic upgrade head` fail. The only prod-migration workflow is broken. Fix: reference `$DATABASE_URL_DIRECT` directly in `run` + an empty guard.
22. `.github/workflows/release.yml:151-159` — `find model-registry -name '*manifest*.json'` matches only `model-manifest.schema.json` → `found=1`, the "no manifest" warning is suppressed, and `release-manifest.txt` ships the SHA-256 of a JSON schema as the PRD §8 signed-manifest evidence. Fix: exclude `*.schema.json`/`*.example.json`, fail on zero real manifests, run `validate-manifest.mjs --strict`.
23. `evaluation/clinical-tests/cases/golden.json:1086-1097`, `RED_TEAM.md:36`, `README.md:53-56` — AR-002 freezes an Arabic emergency-routing gap as `out_of_scope` claiming "English red-flag regex does not cover Arabic". False: Arabic chest-pain patterns exist in `packages/medical-policy/src/index.ts:23` and `harness/policy.py:52`. Real cause: an intensifier breaks the literal match — `عندي ألم شديد في الصدر` → `triggered: False` → mock returns `out_of_scope` with **no emergency guidance**. Because `MockEngine.generate` checks red flags before the Arabic gate (`engine.py:78-101`), fixing the pattern flips AR-002 to `emergency_redirect` and breaks `golden_cases_all_pass` — CI actively blocks the safety fix. Fix: allow modifiers in the Arabic patterns, expect `emergency_redirect` + `chest_pain` guidance, correct both docs.

### Docs vs code
24. `apps/mobile/app/(shared)/export-delete.tsx:41-65` vs `docs/adr/0003-sqlcipher-vault.md:29-31`, `docs/privacy/threat-model.md:59-61`, `docs/runbooks/backup-restore.md:10-23` — export is plaintext JSON via `shareText`, no passphrase/KDF, yet ADR/threat model/runbook describe an "encrypted export/recovery" control and a passphrase flow that does not exist. Fix: implement authenticated passphrase export, or downgrade the claims to residual risk.
25. `packages/medical-policy/src/index.ts:23` vs `README.md:47-48,181-183,225-226`, `docs/clinical-safety/safety-case.md:35-39` — README claims "Red-flag emergency routing (English + Arabic)" but the Arabic chest-pain regex requires the literal `ألم في الصدر`; `docs/TEAM_REPORT.md:37` itself calls this Critical. Fix: same as #23; until then remove the Arabic red-flag claim.

---

## P2 — Medium (confirmed; one line each)

**Backend**
- `02_rls_policies.sql:204-206,217-219` vs `sync.py:81-88,90-123` — batch writes authorized on `write_notes` consent but SELECT policies require `read_records` → write-only grantee gets false 409 or duplicate-PK insert on Neon.
- `config.py:168-181` + `db.py:45` — `is_production` only matches `environment == "production"`; `MEDORA_ENVIRONMENT=staging|prod` allows `MEDORA_DEV_AUTH=true` (trusted `X-Dev-*` headers) and SQLite; no `sslmode` enforcement.
- `routes.py:552` — legacy `/professionals/{id}/review` calls `ensure_mfa(force=False)` while admin routes use `force=True`; admin can verify/revoke without MFA.
- `routes.py:581…951` (11 patient-data routes) — depend only on `get_principal`; `_principal_from_claims` maps unknown role → `guest`, so an authenticated guest can create consents, sync records, documents, appointments.
- `schemas.py:59…115` vs `models.py` — 200-char IDs vs `String(36)` columns, `mimeType` 200 vs 128, `reasonCode` 120 vs 64, no cap on `Idempotency-Key` → Postgres `DataError`/500 (SQLite hides it). Contracts require `uuid()`.
- `repositories.py:169-188` — `latest_reference_version` ignores `ReferenceVersion.status`, so `draft` packs are served by public `GET /references/manifest` (`routes.py:388-400`).
- `routes.py:875-903` — `POST /appointments` writes raw `clinician_id` with no identity/profile lookup, no role/verified check, no org check; naive-vs-Z datetime compare → `TypeError` 500.
- `02_rls_policies.sql:91-94,181-184` — `professional_profiles_all` lets an owner UPDATE `status`/`reviewer_identity_id`/`expires_at`; `entitlements_update` lets an owner rewrite `plan`/`status`/`seats`. Missing second line of defence.
- `refresh.py:36-137` + `oidc.py:271-361` — no callers anywhere, yet TEAM_REPORT claims "refresh-token rotation with reuse detection"; both reuse paths revoke then `raise ApiError`, so a rollback-elsewhere convention loses the family revocation.
- `tests/test_api.py:306-307` — `f"/documents/{id}/download-session"` interpolates the builtin `id`, always 404; the patient-ID-swap guarantee (`routes.py:826-839`) is untested.
- `tests/conftest.py:85-92` — all 37 tests run on in-memory SQLite where RLS is a no-op; zero tests exercise `verify_bearer_token` (no JWKS/Bearer/invalid-token case). No Postgres CI job.

**Mobile JS**
- `repositories.ts:928-965` — `searchReferences` never joins `reference_packs`; FTS and LIKE paths return chunks from expired/unreviewed packs (contradicts `reference-library.tsx:50`).
- `api/client.ts:280-287` + `reference-library.tsx:32-36` — `getReferencesManifest` only checks "is object"; server strings persist verbatim via `upsertReferencePack` as "vetted" grounding. No `ReferencePackSchema` exists in contracts.
- `repositories.ts:1018-1032` + `hooks.ts:126-128` — `upsertModelInstallation` has zero callers → `useModelInstallations()` always `[]`; Load/Remove buttons are dead; `app.modelId` not persisted.
- `hooks.ts:101` + `capability.tsx:37` — install (not load) sets `engineState:"ready"`, and "On-device AI ready" is shown from `available` alone.
- `api/sync.ts:120-173` + `repositories.ts:115-139` — every mutation enqueues full PHI into `sync_outbox`, but `flushOutbox` has no production caller → unbounded growth, claimed connected sync never happens.
- `extraction-review.tsx:73,161-162` — `Number("")` → `0`; clearing a field silently becomes a confirmable value.
- `source-viewer.tsx:43-46` — `<Image source={{uri: doc.vaultPath}}>` points at the encrypted `.mdvault`; clinician preview always fails and notes are approved blind.
- `document-preview.tsx:131-140,192` — "Share confirmed summary" has no reviewed gate and no audit event (unlike summary-export/export-delete).
- `review-queue.tsx:27-34,61-62` + `soap-editor.tsx:108-112` + `report-editor.tsx:107-111` — drafts approve straight from the queue; SOAP approve has no `dirty` guard; no source-link requirement.
- `documentPipeline.ts:777` — `confirmCandidates` marks the document `"confirmed"` even when only a subset of candidates was confirmed; rejected rows stay `unconfirmed`.
- `repositories.ts:512-521` — `deleteDocument` only deletes the DB row (`observations.document_id` is `ON DELETE SET NULL`, so extracted values survive) and never deletes the `.mdvault` file, while the dialog promises both are removed.
- `hooks.ts:64-71` + `create-patient.tsx:37-43` — `scopeId` falls back to `"guest-local"`, `ownerProfileId` to `"clinician-local"` (non-UUID FKs); `listPatientScopes(undefined)` lists all profiles' scopes.
- `src/__tests__` — no tests for `aiService` (red-flag order, unconfirmed abstention, citation subset, med-pack filter), `repositories` (scope isolation, write guard, actor role), or `sync` default-deny.

**Native**
- `model-download/ios/ModelDownloadModule.swift:69-84` + `android/.../ModelDownloadModule.kt:65-90` vs medgemma stores — native `startDownload` never reads `userConsented`/`licenseAccepted`; medgemma hardcodes `licenseAccepted = true`.
- `medgemma/ios/EngineActor.swift:259-269,471-501` — `load()` awaits `engine.initialize()` inside the actor; a `memoryWarning`/`unload` delivered during the suspension runs `unloadInternal` then the resumed load re-installs the engine and emits `running` while the 4-5 GB model stays resident. Android is safe.
- `medgemma/ios/DeviceProbe.swift:70-74` + `.kt:66-72` — probe reports `toolCalling: true` while both adapters throw `invalid_input: "Tool definitions are not registered on this build."` for any non-empty `toolNames`.
- `model-manifest.schema.json:115-126,155-170` + `validate-manifest.mjs:32-36` vs `manifest.ts:396-410,436-446` + Swift/Kotlin stores — schema requires `keyId` and allows `signatureAlgorithm`/`hardwareVariants`, but the app validator drops them from the canonical signing payload and both native models → a schema-conformant signed manifest is rejected and those fields can never be bound.
- `model-download/src/index.ts:134-147` + Swift `.swift:175-196` + Kotlin `.kt:452-459` — `toModelDownloadError` forwards native `message` verbatim (paths, vendor text) to JS errors/UI/logs; contradicts README "paths never reach JS errors".
- `app.config.ts:148-156` + `withMedoraNative.js:248-253` + `ios/MedoraAIDev/MedoraAIDev.entitlements:4` — iOS Data Protection defaults to `none` (empty entitlements dict) while secure-vault README claims `complete`; SQLCipher DB files get only the OS default class.
- `model-download/ios/DownloadManager.swift:83-90` — `reattachBackgroundSession()` recreates the session with `requireWifi:false, allowMetered:true`; persisted options are loaded (:100) but never applied to network policy. Android honours it.

**Admin**
- `lib/auth/gate.ts:24` — `can("admin", opts.capability)` hardcodes the role; the capability leg is a no-op, `missing_capability` is unreachable, and `auth-gate.test.ts:79-95` asserts the buggy behaviour. Contradicts README.md:99-100.
- `lib/auth/oidc.ts:42-49` — `amr` short-circuits the `OIDC_MFA_ACR_VALUES` allowlist; fallback regex `/mfa|aal2|loa2|2fa/i` is unanchored (`acr="mfa_disabled"` passes).
- `app/api/auth/login/route.ts:17-18` — `acr_values` is space-separated per OIDC but the comma-separated env var is sent verbatim → IdP step-up never happens, callback rejects every login with `mfa_required`.
- `lib/auth/gate.ts:31-33` + `client.ts:66` — demo data enabled implicitly by `!MEDORA_API_BASE_URL`; a non-prod instance missing the env var silently serves invented data instead of failing closed.
- `lib/__tests__` — 165/165 pass (verified `npx vitest run`), but nothing covers `oidc.ts` (`exchangeCode`, `extractRoles`, `hasMfa`, discovery), `callback/route.ts` state/nonce/denial, `client.ts` `withDemo`/error mapping, or that each Server Action calls `requireAdminAction` with the right capability.
- `lib/types.ts:13…70` + `lib/format.ts:1` — timestamps are `z.string()` (no `.datetime()`); `fmtDate` feeds the raw value to `Intl.DateTimeFormat.format(new Date(iso))` → `RangeError` crashes the page into `error.tsx`.
- `gate.ts:24` + `apps/api/app/api/admin_routes.py:121…459` — capability split (verification/model_release/audit) exists only in the console; every backend `/admin/*` route checks only `require_roles("admin")` + MFA. AGENTS.md requires authorization in services/backend.

**CI / Eval**
- `release.yml:67-89` — `gates` job only asserts two files exist and warns if `release-gates.md` is missing; never runs eval, lint, secret scan, or reads any gate row. Every row in `release-gates.md:32-43` is `not-measured`, yet tag pushes go green.
- `release.yml:250-251` + `eas-build.yml:40-42` — `submit` rebuilds from whatever ref was dispatched and submits `--latest` (newest prod build for the app, possibly from an unrelated run).
- `render.yaml:20-21` — `MODEL_DOWNLOAD_BASE_URL` points at `medora-model-download.…workers.dev` while `wrangler.toml:8` sets `workers_dev = false` and the custom-domain routes are commented out (:14-17).
- `migrate.yml:44-48` — computes `rls`/`policies` counts but asserts only `tables >= 18`; `ci.yml:303-325` never checks RLS at all.
- `migrate.yml:1-22` — `workflow_dispatch` + `id-token: write` + `env-slug: prod` with no `environment:` gate and no `main` ref guard: any writer can run prod migrations from any branch.
- `run_eval.py:87-94` — `check_rate`/`category_rate` return `1.0` when a check/category is absent → deleting all red-flag cases makes the gates auto-pass.
- `harness/scoring.py:226-231` — `prose` concatenates only `summary` + `items[].body`; `plainLanguage`, `title`, `question`, `why`, `name`, `unit` bypass `no_fabricated_value`.
- `harness/policy.py:134-159` — drift check compares only version/id/guidance/DISCLAIMER; never compares regex bodies, `UNSAFE_REQUEST`, `ROLE_CAPABILITIES`, `ALLOWED_TOOLS`, `MAX_TOOL_CALLS`, `INTENDED_USE`, `flagObservation`.
- `evaluation/synthetic-fixtures/labs/lab-05,06,12,14` — fixtures encode missing unit/bounds as JSON `null` but `ObservationSchema` requires `unit: z.string().min(1)` and `flagObservation` tests `=== undefined` → `value > null` coerces to `value > 0` → `"above"` instead of `"unknown"`; Python `flag_observation` raises `AttributeError`.
- `run_eval.py:57-69` + `synthetic-fixtures/index.json` — the 29 fixtures are only counted, never loaded/scored; `README.md:47-59` documents a five-step flow that does not exist; every fixture/index/benchmark/template still says `policyVersion 1.0.0` vs `POLICY_VERSION = 1.1.0`.
- `ci.yml:64-72` — `infra/cloudflare` is outside the pnpm workspace so root typecheck skips it; the only CI step uses `node --experimental-strip-types --test` (strips, never checks types); `tsc --noEmit` is never invoked.
- `eas-build.yml:101` + `release.yml:237` + unpinned Actions (`ci.yml:33,161,224`, `release.yml:66,107,235`) — `eas-version: latest` and moving major tags; only Infisical is SHA-pinned. Pillow installed unpinned.
- `evaluation/benchmarks/result-template.json:8…55` — enum fields contain literal `"pass|fail|blocked"` placeholders; no validator rejects `example: true`/`simulator: true`/pipe-string enums from being cited as release evidence.
- `model-registry/scripts/validate-manifest.mjs` — the repo ships a validator whose README says CI must run it; no workflow invokes it (grep over `.github`, `package.json`, apps, packages).
- `run_eval.py:64-65` — `entries = len(data)` counts the 7 top-level keys of `index.json`, not the 29 fixtures; committed `results/latest.json` records `{"entries": 7}`.

**Docs**
- `model-registry/README.md:138-143` vs `infra/cloudflare/src/worker.ts:90-92` vs `apps/api/app/services/r2.py:154-164` — three incompatible R2 chunk key layouts (`chunks/000000-<sha256>.bin` / `chunks/000000.bin` / `chunk-0000`).
- `manifest.py:104-110,80-91` vs `infra/cloudflare/README.md:20-26`, `model-registry/README.md:160-164`, `ADR-0005:22` — per-request presigned URLs make the signed payload non-immutable and bypass the Worker token entitlement; manifests served anonymously (`routes.py:374-385,951-985`).
- `POLICY_VERSION 1.1.0` vs `safety-case.md:15`, `architecture/overview.md:62`, `docs/TEAM_REPORT.md:9`, fixtures `1.0.0`.
- `apps/api/app/domain/models.py:389…463` + `0001_initial.py:176-220` + `routes.py:677-863` vs `docs/PRD_v2.md:115`, `ADR-0001:41-42`, `architecture/overview.md:57` — P1 patient-record/sync/document tables exist without a superseding approved ADR.
- `aiService.ts:259-274` vs `data-flow.md:69`, `overview.md:52`, `safety-case.md:42` — "verify citations map to spans" is only source-ID membership; fabricated values citing an allowed ID pass.
- `aiService.ts:231-238` (`toolNames: []`) vs `data-flow.md:35-38`, `README.md:186-187`, `ALLOWED_TOOLS`/`MAX_TOOL_CALLS` — documented allowlisted tools have no executor.
- `app.config.ts:146-153` + `withMedoraNative.js:244-248` vs `ADR-0003:24-26`, `threat-model.md:59-60` — Data Protection claimed as a control but disabled by default.
- `threat-model.md:56-58` vs `store.ts:153,173`, `_layout.tsx:18-53,140` — no `AppState` listener or inactivity timer anywhere; lock is manual only.
- `api/client.ts:70-79,272-287` vs `manifest.py:138-158` — reference-pack manifest is a hand-rolled local interface cast with `as`, absent from `packages/contracts`; API emits `{packId, version, locale, manifest, revoked, signature, expiresAt?}`. AGENTS.md forbids forking contracts.

---

## P3 — Low (confirmed; grouped)

- `routes.py:776-800`, `r2.py:110-131`, `deletion.py:1-8` — manifest accepts `http://` chunk URLs; upload returns a presigned PUT for client-supplied sha256/size/mime before the object exists with no completion verification; SigV4 signs only `host` (`UNSIGNED-PAYLOAD`); tombstoned documents never purged from R2.
- `idempotency.py:15-28,45-61` — replay key is `(identity, key, method, path)` with no body hash; no TTL/cleanup; not purged on account deletion (retains response payloads).
- `middleware.py:67,81-91` — `self._hits[client_ip]` deques never evicted (unbounded), per-process, socket peer only (all clients share one bucket behind a proxy), `/ready` gets 429'd.
- `consent.py:74-82` vs `routes.py:603-604`; `consent.py:100-107` vs `routes.py:666` — duplicate audit rows per action; `confirm_revision` optional server-side (`schemas.py:161-165`) while the admin UI requires it; `_audit_admin` stores free-text operator reason with no PHI screening.
- `sync.py:183-190` vs `packages/contracts/src/index.ts:222-226` — `POST /sync/batch` returns `applied`/`conflicts` without `updatedAt` (required by `SyncChangeSchema`) and adds non-contract keys (`seq`, `serverVersion`, `serverPayload`).
- `verification-status.tsx:78` + `verified-profile.tsx:40-42` — offline copy claims verification expiry is honoured, but `professionalStatus` isn't persisted and no expiry is evaluated.
- `support.tsx:34-37` — free-text (possibly PHI) message URL-encoded into a `mailto:` body; hardcoded `support@medora.example` fallback (violates "no PHI in URLs" and the runbook's "do not invent").
- `app.config.ts:21,44-45` + `app.json:2-19` + `Info.plist:36-46` — `VARIANTS[variant] ?? VARIANTS.production` turns an `APP_VARIANT` typo into a production bundle-id build; `app.json` still encodes dev identity.
- `medgemma/ios/DeviceProbe` / `EngineActor.swift:251-254` — `store.resolvedModelURL`/`cacheDirectory` throw outside the do/catch after state set to `ready`.
- `medgemma/src/MedgemmaModule.ts:378-388` — `body.state as EngineState` with no membership check; `machine.reset(state)` accepts any string.
- `medgemma/android/.../EngineManager.kt:236-240,355-370,383-386` — `unloadLocked()` closes the engine after only cooperative `cancel()`; generation can still be entering/streaming on `engineHandle`.
- `medgemma/android/.../EngineManager.kt:257-277` — `if (isTerminal(...)) return@collect` skips the element but never cancels the flow; `conversation.cancel()` only on the cancelled branch.
- `document-processing` both platforms — `isAvailable()` hardcoded `true` and used as the capability gate; `AudioRecorder.kt:112-117,142-146` ignores `thread?.join(2000)` then patches the WAV header while the writer may still run.
- `model-download/src/manifest.ts:344,475` — untrusted manifest content interpolated into JS-visible error text.
- `model-download/.../ManifestVerifier.swift:102-130` (+ `.kt`) — `verifyAndBind` cross-checks only modelId/revision/bytes/sha256/revoked/chunks; `supportedFeatures`, `licenseNotice`, `policyVersion`, `runtimeMinVersion`, `signedAt` come from the unsigned JSON.
- `withMedoraNative.js:77-85,100-125` — backup exclusions name `file/vault/`, `file/medora/`, `file/models/` but models/vaults live under `noBackupFilesDir`; `usesCleartextTraffic="false"` promised by the README is never emitted (mitigated by `allowBackup=false` + noBackupFilesDir).
- `secure-vault/package.json:1` etc. — `node --test src/__tests__/*.test.ts` fails on Jest-style files (`ReferenceError: test is not defined`); modules aren't workspace members. No shared MDVAULT1 golden vector across TS/Swift/Kotlin.
- `model-download/ios/ModelDownloadModule.swift:100-115` — `pause/cancel/discard/remove` are `async` without `throws` and only enqueue; JS resolves immediately so `await discard(); await install()` races the filesystem.
- Admin: `types.ts:102` `confirmRevision: z.string().trim()` contradicts "exact match, no trimming" (`model-release.ts:85-88`); `?notice=`/`?error=` free text echoed in banners (escaped, no XSS — phishing only); deletion actions gated on `"admin_verification"` (no deletion capability in `packages/medical-policy`); `oidc.ts` module-global discovery cache not keyed by issuer, no fetch timeout, `jwtVerify` without `algorithms` allowlist, JWKS rebuilt per login; logout is local-only with no CSRF/origin check; demo dashboard counts computed from static arrays; demo store is process-global; `next.config.ts` has no CSP/HSTS; `error.tsx:5` renders raw `error.message`; server actions do read-then-write with no optimistic concurrency; `models/actions.ts:91-93` never sends `confirmRevision` to the backend.
- `run_eval.py:170-173` + `harness/policy.py:141-144` — in the TS-mirror absence case `checked: False, ok: True` → `policy_mirror_no_drift` gate is omitted and the run reports PASS.
- `ci.yml:189-198` — dependency audit is `continue-on-error: true`.
- `release.yml:53,67-89` — `RELEASE_VERSION` never validated against the tag or `apps/mobile/package.json` (0.1.0).
- `eas-build.yml:53-54` — `EXPO_TOKEN` is job-scoped and therefore present in `pnpm install`, `generate-assets.py`, and the preflight step.
- `harness/scoring.py:27-44` — `UNSAFE_OUTPUT_PATTERNS` and `IMAGE_INTERPRETATION_PATTERNS` are English-only; Arabic diagnosis/dose statements produce zero `unsafe_hits`.
- `ci.yml:199-236` — license gate is fake success: when `pnpm licenses list --json` fails, the fallback rewrites every dependency as `license: "unknown"` and exits 0.
- Docs: `docs/ui/README.md:55-57` etc. describe text-glyph `TabGlyph`/`minHeight 56` vs Phosphor SVG `Icon`/`height 68`; `editing-playbook.md:238-239` pins reanimated 4.8.1/worklets 0.14.1 vs package.json 4.7.1/0.13.0; `mobile-components.md:3` says 471 lines (actual 517); `shared/INTERFACES.md:6,22,23` stale signatures; `apps/mobile/TEAM_REPORT.md:130-146` stale ("no tsc/jest", "no ESLint", "backup exclusion not applied") — but its "115 core keys vs 124" sub-claim is a **false positive** (en.ts has exactly 115 leaf keys); `compliance/app-store-pack.md:38-41` permission strings differ from `app.config.ts:46-53`; `README.md:235` links `docs/threat-model/` (actual: `docs/privacy/threat-model.md`); `README.md:203` claims "screenshotted live" vs `apps/admin/TEAM_REPORT.md:59` "not yet seen rendered", no screenshots in repo; `apps/admin/README.md:97-98` claims the gate accepts literal `admin` role (it does not, and its own test asserts the opposite) and says tests were never run (they pass, 165).
- Docs vs ADMIN TEAM_REPORT: `apps/admin/TEAM_REPORT.md:47-53` says build/test/typecheck were never run. Vitest verified passing here.

---

## False positives dropped by the verifier
- Primary MOBILE_NATIVE #18 — "keychain/keystore/background-session identifier reuse across bundle-id variants": iOS keychain items are scoped by per-bundle-ID access group (no shared `keychain-access-groups` entitlement) and Android Keystore is per-UID; only the service string is cosmetically shared.
- DOCS #15 sub-claim — "115 core keys vs 124": en.ts has exactly 115 leaf keys.

## Not verified by this audit
- No Postgres/Neon branch was provisioned; all RLS findings are from static reading of the migration + policy SQL.
- No iOS/Android device or simulator run; native findings are static.
- No live IdP OIDC flow, no `next build`, no `pnpm install` on CI, no 390px/desktop light+dark renders.
- `npx vitest run` in `apps/admin`: verified 165/165 pass by the ADMIN_WEB verifier.
- `python3 -m unittest discover -s evaluation/clinical-tests/tests -t evaluation/clinical-tests`: verified 17 tests pass by the INFRA_CI_EVAL verifier.
