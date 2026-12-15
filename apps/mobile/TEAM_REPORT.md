# Team A Report — Mobile App (apps/mobile, excl. modules/ + plugins/)

**Workers:** A1 screens/UI (60 files), A2 db/security/ai services (3,872 lines), A3 i18n/state/api/tests/config (24 files). Coordinator defined `src/shared/INTERFACES.md` + `types.ts` first, then integrated and cross-checked.
**Totals (coordinator-counted):** 97 files in partition (96 + this report), 87 TS/TSX files, ~12,200 lines TS/TSX.
**No packages installed** (per instructions). **No device/simulator verification claimed.**

## Screens checklist vs PRD §1 — all present as Expo Router routes
- Shared/onboarding: welcome, language, role, privacy/terms, capability check, model download, local-only, sign-in, verification status (`app/(onboarding)/`, 10 files incl. layout)
- Shared: settings, model manager, storage, security, export/delete, support (`app/(shared)/`)
- Patient tabs Home/Chat/Records/Profile + conversations, scanner (expo-camera + picker fallback), document-preview, extraction-review (mandatory per-value confirmation), lab-results (SVG trend chart + reference band), timeline, medications, medication-reference, visit-prep, summary-export, permissions (`app/(patient)/`, 16 files)
- Doctor tabs Home/Patients/AI workspace/Settings + verified-profile, patient-directory, create-patient, patient-context, source-viewer, review-queue, consultation-draft, soap-editor, reference-library, report-editor, approval-export (`app/(doctor)/`, 16 files; can() gate blocks guest/patient with explanation)
- Connected: appointments, sharing, clinic-membership, consent-history (`app/(shared)/`)

## What is real
- **DB:** expo-sqlite + SQLCipher PRAGMA key (cipher_version probed; plain SQLite detected, never claimed encrypted), transactional migrations, all 16 PRD entities + FKs/indexes, FTS5 (reference/messages/documents) with LIKE fallback, patient-scope isolation on every query, audit + sync_outbox on mutations, in-memory non-persistent fallback for web/unavailable, idempotent synthetic seed (labeled SYNTHETIC, dev/demo only).
- **Security:** 256-bit key via expo-crypto/WebCrypto (never Math.random), SecureStore for key/prefs only (never records), biometric app-lock, vault file copy + pure-TS SHA-256 (FIPS vectors verified by A2/A3), path-traversal guards, honest `encryptionAvailable=false` when native AES-GCM absent.
- **AI layer:** red-flag check before model, unsafe-request + can() + unconfirmed-data gates, retrieval grounding (chat/medication abstain without sources; synthetic demo pack cannot ground medication answers), prompts from @medora/prompts, deterministic flagObservation, parseAiOutput + kind check + cited-sourceIds ⊆ provided verification, engine-unavailable honest state (no fake answers anywhere), token streaming collection with requestId matching/cancellation/thinking-trace stripping.
- **Document pipeline:** magic-byte MIME detection, 25MB/100-page/40MP caps, pure parseLabText (comma decimals, thousands, qualifiers, ranges only when printed), unconfirmed persistence → explicit confirmation flow.
- **API/auth/sync:** PRD v1 endpoints, PKCE (gated by env config; honest guest mode when unconfigured), idempotency keys, Zod response validation, offline fail-closed, outbox flush with consent re-check + backoff.
- **i18n/state:** en + ar (115 core keys, parity verified), Arabic gated by ARABIC_EVALUATION_GATE=false, zustand store persisting only non-PHI prefs.
- **Design:** Manrope, @medora/design-system tokens, light/dark, skeletons, empty/error states, 48px targets, accessibility labels, reduced-motion-aware skeleton, no gradients/emoji icons.
- **Config:** package.json (SDK 58: expo ~58, react 19.3.0, RN 0.88, all PRD packages + workspace deps), app.config.ts (SQLCipher plugin, permission strings, variant bundle IDs, allowBackup:false), eas.json dev/preview/prod, babel/metro (monorepo)/tsconfig strict/jest.

## Coordinator integration fixes
- Native module names aligned to Team B's actual registrations: `Medgemma`, `DocumentProcessing`, `SecureVault` (with A2's assumed names as fallback).
- OCR adapter added for Team B's `recognizeText(path,{language,page}) -> {pages:[{text,width,height}]}`.

## Verified (actually run)
- All 87 TS/TSX files parse (Bun transpiler). All local/workspace imports resolve to files with matching exports (scripted check; re-export false positives manually cleared).
- JSON configs parse. A2 ran SHA-256 FIPS vectors, parser cases (6/6), magic bytes, and memory-fallback integration incl. AI gates (red_flag/unsafe/unconfirmed/engine_unavailable) — all pass. A3 executed en/ar key parity + SHA vectors.
- **Not run:** `tsc --noEmit`, jest suite, Metro bundle, any simulator/device — node_modules not installed per instructions. Integrator: `pnpm install && npx expo install --fix && pnpm --filter @medora/mobile test && pnpm --filter @medora/mobile typecheck`.

## Tests written (7 suites + setup, src/__tests__/)
contracts flagObservation/parseAiOutput; medical-policy red flags/unsafe/can; documentPipeline parseLabText/detectMimeFromMagic; sha256 vectors; store setters/persistence/hydrate; i18n gate + key parity; api/auth/sync offline guards. Expo modules mocked in setup.

## Known gaps / native-dependent / blockers
1. **SecureVault signature mismatch:** A2 vault calls `encryptFile(src,dst,keyHex)`; Team B native takes a request object (`EncryptFileRequest` with vaultId, keys never crossing bridge). Needs orchestrator alignment — until then native encryption path will fail closed / report unavailable, sandbox fallback applies. Similarly DB key: Team B offers biometric-gated `revealDatabaseKeyForSqlCipher`; A2 currently generates its own SecureStore key. Pick one key architecture.
2. Engine event shape assumed single `onEngineEvent` with contracts EngineEvent payload — confirm with Team B.
3. PDF preview shows vault metadata + evidence values, not rendered pages (needs Team B renderPdfPage wiring).
4. Sharing/clinic-membership are honest shells over existing API methods; no grant-creation endpoint in client.
5. Support email placeholder `support@medora.example`; icon/splash assets absent (omitted from config so prebuild won't break); EAS project ID/submit creds placeholders; OIDC/API URL unconfigured.
6. Expo package ~ versions are plausible SDK-58 ranges, not pinned — `npx expo install --fix` is source of truth. `expo lint` needs ESLint config (outside partition).
7. iOS/Android backup exclusion for vault dir needs Team B plugins + real backup/restore test. Vault hashing reads whole file (≤25MB cap) — native streaming hash preferable.
8. Arabic strings complete but gated pending clinical evaluation + RTL restart.

---

## Integration addendum — Team 2 fix (vault/key + engine/document events)

**Architecture chosen (orchestrator decision, final): Team B native-key architecture.**
Keys stay native. Team A's raw-key layer was rewritten onto the actual TS APIs in
`modules/secure-vault/src/{index,types}.ts`, `modules/medgemma/src/{index,types,MedgemmaModule}.ts`,
and `modules/document-processing/src/{index,types}.ts`. No `modules/` or `plugins/` files were edited.
No `pnpm install` was run.

### Vault / key reconciliation
- New `src/security/nativeVault.ts` adapter over the secure-vault bridge exactly:
  `encryptFile({vaultId, sourcePath, destinationPath, deleteSourceAfterSuccess})` /
  `decryptFile({vaultId, sourcePath, destinationPath})` object requests; containers are
  `<documentId>.mdvault` in `getVaultDirectory(vaultId)`. All `encryptFile(src,dst,keyHex)`
  raw-key paths removed (grep-verified; only test assertions mention `keyHex`).
- DB key: `ensureVault(vaultId,{requireBiometric:true})` → `unlockVault(vaultId,reason)` gate
  checked → `revealDatabaseKeyForSqlCipher(vaultId,reason)`; hex validated, held in a local
  variable only, applied as the first statement `PRAGMA key = "x'<hex>'"`, never persisted in
  JS/SecureStore, never logged. Legacy SecureStore key `medora.vaultKey.v1` is only ever deleted.
  `cipher_version` must prove SQLCipher or the DB is refused (plain SQLite is never claimed encrypted).
  Per-vault DB file `medora-<vaultId>.db`; `lockApp()` → `lockVault` zeroise; `wipeKeys()` → `destroyVault`.
- NON-PRODUCTION fallback (web/Expo Go/native absent): `getVaultServiceStatus()` returns
  `{mode:"non_production_fallback", canStoreRealRecords:false, production:false,
  label:"NON-PRODUCTION DEMO — encrypted vault unavailable", message}`; real files/records throw
  `NonProductionFallbackError`; only `{synthetic:true}` / `withSyntheticDemoData()` / demo rows are
  held, in memory only. `getDatabaseStatus()`/`getStorageStats()` expose `canStoreRealRecords/label/message`.
- App wiring: `app/_layout.tsx` selects the active vault on role/profile change
  (`setActiveVaultId(vaultIdForRole(role, profileId))`, admin → `admin[:id]`) and shows the honest
  fallback label in the lock gate; `app/(shared)/security.tsx` reports vault service/key state
  (no key probing); `app/(shared)/storage.tsx` shows `canStoreRealRecords`/label, not just `dbAvailable`.
- `vaultDecryptToTemp()` / `vaultSecureDeleteTemp()` added (gated decrypt to short-lived temp in the
  vault directory; null in fallback) for preview/render/re-extraction consumers.

### Engine events alignment
- `src/ai/engine.ts` rewritten around the `MedgemmaEngine` bridge (`addEventListener` → typed
  `EngineEvent`). Native emits 7 per-type events with no `type` in payload — `downloadProgress
  {modelId,receivedBytes,totalBytes}`, `engineState {state}`, `tokenBatch {requestId,text}`,
  `inferenceComplete {requestId,finishReason}`, `inferenceError {requestId,code,message}`,
  `thermalWarning {state}`, `memoryWarning {}` — all normalised by the bridge; the old single
  `onEngineEvent` assumption is gone. Stale/empty token batches dropped by bridge; thinking traces stripped.
- `thermalWarning` serious/critical cancels in-flight generation (`thermal_limit`); `memoryWarning`
  cancels (`memory_pressure`) + `releaseForPatientChange()` (cancel + close sessions + unload).
  Typed error codes preserved from events, rejections, and the bridge's synchronous validation throw.
- `ensureEngineLoaded(modelId)` probes tier → context 4096 (experimental) / 8192 (certified), refuses
  `unsupported`. Screens now pass `modelId: app.modelId ?? undefined` to all aiService calls
  (chat, extraction-review, lab-results, medication-reference, visit-prep, summary-export,
  doctor workspace + consultation-draft), so the model auto-loads instead of requiring manual load.
- Compile-time drift guards assert contracts ↔ bridge `EngineEvent`/`MedicalEngine` assignability.

### Document-processing alignment
- `src/ai/documentPipeline.ts` uses only the bridge wrapper: `recognizeText(path,{language,page}) →
  OcrResult`, `extractPdfText → PdfExtractResult`, `renderPdfPage(pdf,page,out,maxPixels)`,
  `preprocessImage(in,out,maxDim)`, `isDocumentProcessingAvailable()`. Caps mirror `DOCUMENT_CAPS`
  (50 MB PDF / 25 MB image, 100 pages, 12 MP/page). Scanner passes `language: app.locale`
  (Arabic OCR attempt or honest `arabicUnsupported` → manual entry, nothing invented).
- PDF pages needing OCR (`needsOcr || !hasText || !textExtractionSupported`, incl. Android) are
  rendered to a temp PNG, OCR'd, PNG deleted. Images are preprocessed (EXIF strip) with fallback to original.
- Fixed: the encrypted `.mdvault` container was previously eligible as the extraction source path;
  it is now never handed to the bridge. Extraction reads the sandbox source, or a gated
  `vaultDecryptToTemp` copy (secure-deleted in `finally`) when the source is not a plain path.
- PDF/image preview wired in `app/(patient)/document-preview.tsx`: gated decrypt-to-temp, PDF page 1
  via `renderPdfPage`, temp files secure-deleted on unmount/document change; honest stored-in-vault
  card in fallback. (Previously `<Image>` was handed the vault path directly.)

### Tests added
- `src/__tests__/vault.test.ts` (11 tests): native status/gate→reveal ordering, no key persistence,
  object-request import/read, decrypt-to-temp + secure-delete, lock/wipe, vault-id mapping,
  gate-denied refusal, fallback refusal + synthetic-only, plain-SQLite refusal, source regression scan.
- `src/__tests__/engine.test.ts` + `src/__tests__/documentNative.test.ts`: per-type event
  subscription/normalisation, download progress, engineState, token streaming + stale-drop,
  completion/error codes, thermal/memory cancellation, Arabic-unsupported, PDF text-layer,
  render+OCR positional args + temp deletion, corrupt-degrade, too-many-pages reject.
- Jest itself was NOT run (no `node_modules`; install prohibited). Workers ran equivalent Bun
  harnesses mocking at the same native boundaries: vault 4 scenarios pass, engine/document 8 tests pass.
  Integrator must run: `pnpm install && pnpm --filter @medora/mobile test && pnpm --filter @medora/mobile typecheck`.

### Verification actually run by integration coordinator
- All 89 TS/TSX files in `src/` + `app/` parse (Bun transpiler), 0 failures.
- 424 local/workspace imports checked, 0 unresolved.
- Grep: no `keyHex`, positional `encryptFile(src,…)`, `MedoraMedGemma`/`MedoraSecureVault`/
  `MedoraDocumentProcessing`, or `onEngineEvent` references outside comments/tests.

### Remaining gaps (exact status)
1. **No tsc/jest/device verification.** Deps not installed (prohibited here); native Keychain/Keystore/
   SQLCipher/LiteRT-LM/OCR behavior, Android render+OCR, Arabic Vision support, and thermal/memory
   behavior are unproven on hardware. Jest suites above are written and harness-mirrored, not executed.
2. **PDF rendering:** import-time render+OCR and preview page-1 render are wired in code (above) but
   not device-verified. Multi-page preview browsing is not implemented (page 1 only); re-extraction
   after import can now use `vaultDecryptToTemp` but no UI action calls it yet.
3. **Assets:** `apps/mobile/assets/` does not exist; icon/splash are omitted from `app.config.ts`
   (comment there) so prebuild won't break — store builds still need real icon/splash/favicon assets wired in.
4. **ESLint:** no ESLint config in `apps/mobile/` or repo root and no eslint dependency in
   `apps/mobile/package.json`; `pnpm --filter @medora/mobile lint` (`expo lint`) will not pass until
   config + deps are added (outside this partition: root/package.json).
5. Bridge modules are not in `apps/mobile/package.json` deps or tsconfig paths (`modules` is
   tsconfig-excluded; type-only imports still pull types in, lazy relative `require` works for
   Metro/Jest). Orchestrator should confirm EAS autolinking picks up `modules/*`.
6. DB file lives in expo-sqlite's default directory, not the native vault directory; backup
   exclusion is not applied to the DB file. Legacy JS-key-era data is not migrated (deleted on wipe
   only; assumed pre-release synthetic).
7. `ImportResult` has no warnings channel (`src/shared/types`), so bridge `warnings[]` /
   Arabic-unsupported reason reaches scanner UI only as `ocrAvailable=false`.
8. Unchanged from Team A report: sharing/clinic-membership shells, support email placeholder,
   EAS project ID/submit creds placeholders, OIDC/API URL unconfigured, Expo `~` versions need
   `npx expo install --fix`, Arabic gated pending clinical evaluation.
