# Medora AI — Product Requirements & Engineering Specification
**Version 2.0 | 15 December 2026 | Proposed, not implemented**  
Working name: Medora AI. Owners: Product, mobile engineering, backend, clinical safety, privacy/security and QA. Target: iOS/iPadOS and Android. Supabase is excluded.

## 1. Purpose and scope
Build an offline-first medical-information and documentation platform powered by Google's MedGemma 2 E4B. The source brief, `GEMMA - MedGemma 2(1).pdf`, proposes understanding lab results, preparing for visits, translating medical letters into plain language and explaining medicines; its approximately 7 GB Ollama package is a desktop example, not the intended mobile runtime. Google documents a 4.69 GB mobile LiteRT-LM checkpoint [1]. The app must integrate the runtime directly; no Ollama, Python or external model API on the phone. Local inference is free of server token charges. The app must remain useful without a compatible AI device or model download. Network features are explicitly opt-in and never silently substitute remote inference.

### Intended use and exclusions
Adult patients: education, document organization, explanation of existing reports, appointment preparation, medication information from vetted sources. Clinicians: source-grounded summarization, organization and editable documentation drafts. No autonomous diagnosis, prescribing, dosing changes, emergency clearance, independent interpretation of diagnostic images, or automated clinical decisions. Clinician verification does not by itself establish regulatory authorization. Model license, intended-use review, local legal review and task-specific clinical validation are prerequisites to public release. Synthetic data only until governance approves real data. The application is not an emergency service or certified medical device by default.

### Roles and MVP
| Role | P0 launch candidate | P1/P2 after validation |
|---|---|---|
| Patient | Guest mode; onboarding; local chat; camera/PDF import; OCR confirmation; report explanation; local records and timeline; medication education; appointment preparation; export/delete | Reminders, consent-based sharing, family profiles, HealthKit/Health Connect, booking |
| Clinician | Verified account; patient-isolated local workspace; authorized record import; source-linked summaries; note drafts; clinician review and export | Sync, patient sharing, visit scheduling, consented scribe, clinic teams, FHIR integrations |
| Administrator | Professional verification queue, minimal metadata, model release management, audit controls | Organization and entitlement management |

### Screens and navigation
Shared: Welcome, language, role selection, privacy/terms, capability check, model download, local-only mode, sign-in, verification status, settings, model manager, storage, security, export/delete, support. Patient tabs: Home, Chat, Records, Profile. Screens: conversation history, scanner, PDF/image preview, extraction review, lab results/trends, health timeline, medication records and references, visit preparation, summary export, permissions. Doctor tabs: Home, Patients, AI workspace, Settings. Screens: verified profile, patient directory, create patient, patient context, source document viewer, review queue, consultation draft, SOAP editor, reference library, report editor, approval/export. Optional connected screens: appointments, sharing, clinic membership, consent history. Phone and tablet layouts; accessible light/dark themes; English first and Arabic RTL only after OCR, translation and clinical evaluation. Guest cannot enable doctor-only features. Role authorization is enforced by backend and local capability gates, not just hidden tabs.

## 2. Architecture decision record
Use a TypeScript monorepo and Expo development builds; native Swift/Kotlin bridge for model execution and platform services. Choose Neon PostgreSQL as the **proposed** remote database; Cloudflare D1 is an alternative, not a second mandatory database. Separate encrypted local store is mandatory regardless. Core features work in airplane mode after assets and references are installed. Cloudflare R2 distributes approved model weights and reference packs. Keep patient records local for P0; use a separately approved connected-data architecture later. No PHI in model bucket, public caches, model manifest, crash reports or URLs.

```
React Native / Expo Router (Patient | Doctor)
  -> application services / role and consent enforcement
  -> local repositories / SQLCipher / encrypted file vault
  -> safety + source retrieval + schema validation
  -> Expo native modules (Swift / Kotlin)
       -> LiteRT-LM E4B / CPU or validated accelerator
       -> OCR / PDF / audio / download / device health
  -> optional authenticated HTTPS API (FastAPI)
       -> Neon PostgreSQL / OIDC provider
       -> R2 model manifests and download authorization
```

### Alternative D1 profile
If the business selects D1 instead, use Cloudflare Workers + Hono (TypeScript), D1 bindings, Drizzle ORM SQLite dialect and Wrangler migrations. Explicit per-query tenant authorization, prepared statements and transactional batches; no assumption of PostgreSQL RLS or pgvector. Validate D1 size/query limits [12], regional/contractual requirements and recovery. Preserve the same OpenAPI contract. Do not run Neon and D1 simultaneously for the same records. A Python-first API favors Neon and conventional PostgreSQL drivers; D1 through REST is possible but not the preferred integration. Final database selection is a product decision.

## 3. Framework and dependency bill of materials
Use stable Expo SDK 58 as candidate (React Native 0.88, React 19.3.0, Node >=22.13.x per Expo [3]); freeze exact compatible patches after native spike. Use Node 22 LTS, pnpm workspaces (one lockfile), TypeScript strict, ESLint, Prettier. No canary SDK, dynamic Gradle versions or floating SPM versions in production. Use `npx expo install` for Expo-matched dependencies; record actual versions in lockfiles, `Package.resolved`, Gradle dependency locks and software bill of materials. Verify native support and license for each additional package before adoption.

| Layer | Selected framework/package | Responsibility |
|---|---|---|
| Mobile | expo, react, react-native, expo-router, expo-dev-client | Shared app, routes, native dev builds |
| UI | React Native StyleSheet, react-native-reanimated, react-native-gesture-handler, react-native-safe-area-context, react-native-screens, react-native-svg | Accessible design system, charts, interactions |
| Lists | React Native FlatList initially | Virtualized records and conversations |
| State | zustand, @tanstack/react-query | UI state and optional API cache; no PHI persisted in generic caches |
| Forms/contracts | react-hook-form, zod, @hookform/resolvers | Validated input and AI schemas |
| Localization | expo-localization, i18next, react-i18next | Locale, strings, RTL |
| Local database | expo-sqlite with useSQLCipher; Drizzle ORM (Expo SQLite adapter) or explicit SQL repositories | Encrypted relational data, migrations; FTS5 when build-tested |
| Keys and unlock | expo-secure-store, expo-local-authentication, native key services | Random per-vault keys, biometric unlock; no records in SecureStore |
| File imports | expo-document-picker, expo-image-picker, expo-camera, expo-file-system, expo-image-manipulator | Controlled imports, scan, image resizing; native secure handling |
| Voice | expo-audio, expo-speech, native resampler | Consented capture and local playback; offline TTS verified per language |
| PDF export | expo-print, expo-sharing (review temporary files) | Export user-approved documents |
| Network/device | expo-network, expo-device, expo-battery, expo-constants | Capability and connection signals; actual memory/thermal via native module |
| Alerts | expo-notifications (P1) | Local reminders, generic push content only |
| Authentication | expo-auth-session, expo-web-browser, expo-linking, OIDC provider | Authorization code + PKCE, verified deep links |
| Native AI | Expo Modules API; LiteRT-LM >=0.20.1, exact validated release | Swift/Kotlin bridge, one engine, streamed callbacks |
| iOS native | Swift concurrency, LiteRTLM SPM package, Foundation URLSession, Vision, VisionKit, PDFKit, AVFoundation, CryptoKit, Keychain | Inference, OCR, PDFs, audio, downloading, encryption |
| Android native | Kotlin coroutines, litertlm-android (Google Maven), AndroidX WorkManager, OkHttp, ML Kit bundled text recognition, PdfRenderer, Android Keystore/JCA | Inference, jobs, OCR, PDF rasterization, encryption |
| API | Python 3.12+ selected, FastAPI, Pydantic v2, Uvicorn, SQLAlchemy 2, psycopg 3, Alembic, httpx, Authlib or vetted JOSE verifier | Optional service, database, OpenAPI, OIDC verification |
| Backend tooling | uv, pytest, Ruff, mypy, Docker | Locking, quality, deployment |
| Cloud | Neon, Cloudflare DNS/WAF/R2; optional signed download Worker | Remote metadata and model hosting |
| Admin | Next.js stable, TypeScript, OIDC | Minimal admin console, separate authorization |
| Tests | Jest/jest-expo, @testing-library/react-native, Maestro, XCTest, Android instrumentation/JUnit, pytest | Unit, native, contract, E2E |
| CI/CD | GitHub Actions, EAS Build/Submit, staged store rollouts | Reproducible builds, signed artifacts |

Do not add LangChain, Ollama, ONNX or a separate inference engine merely to run the primary checkpoint. Add EmbeddingGemma 2 only after measuring incremental RAM and improving retrieval on a clinical evaluation set. Optional packages such as PDF text extraction (PDFBox-Android) require a dedicated compatibility/security spike; rasterize and OCR as a bounded fallback. Arabic printed and handwritten OCR support must be separately tested; no assumption that ML Kit's bundled Latin recognizer supports Arabic. If not supported, offer manual correction/import of text, not fabricated OCR. Cloud speech and cloud OCR are prohibited in offline mode.

## 4. Native integration implementation contract
Google's MedGemma-specific reference requires LiteRT-LM >=0.20.1 [1]; Swift uses LiteRTLM through SPM [5]; Android uses `com.google.ai.edge.litertlm:litertlm-android` [6]. Implement a local Expo module, e.g. `modules/medgemma`. Begin by reproducing vendor samples on each real device, then connect the Expo module. Prove SPM target linkage to the Swift module on EAS; if CocoaPods/SPM mixed linkage fails, keep explicit native projects and use a tested framework wrapper, not a JS workaround. Native project edits must be reproducible via config plugins or committed ios/android projects with an explicit ownership decision. Do not combine uncontrolled prebuild regeneration with manual edits. Use GPU only if supported and validated; CPU fallback must pass the same task/memory tests or be disabled. Pixel TPU is optional and needs its own compiled model package [1].

### Proposed TypeScript bridge (application contract, not vendor API)
```ts
interface MedicalEngine {
  probe(): Promise<DeviceCapabilities>;
  install(modelId: string): Promise<InstalledModel>;
  load(config: EngineConfig): Promise<void>;
  createSession(patientScope: string, policyId: string): Promise<string>;
  generate(request: InferenceRequest): Promise<{requestId: string}>;
  cancel(requestId: string): Promise<void>;
  closeSession(sessionId: string): Promise<void>;
  unload(): Promise<void>;
  remove(modelId: string): Promise<void>;
}
// Native events: downloadProgress, engineState, tokenBatch,
// inferenceComplete, inferenceError, thermalWarning, memoryWarning.
```
Native code owns the engine, serialized requests, resource cleanup and file handles. Pass sandbox file paths rather than multi-MB base64 across JS. Bound inputs before inference. Batch streaming callbacks to avoid main-thread jank; never leak internal thinking traces. High-risk medical results are buffered until output checks complete. No synchronous model loading on UI thread. Release contexts on patient change, logout, cancellation, background timeout or memory warnings. Avoid stale event races with request/session IDs. Engine state: unsupported, absent, downloading, verifying, ready, loading, running, suspended, error. Typed errors include unsupported_device, low_storage, memory_pressure, thermal_limit, integrity_failure, offline_asset_unavailable, cancelled, invalid_input, runtime_failure. No automatic cloud fallback.

### Model registry, download and lifecycle
Manifest contains model ID, revision, runtime minimum, hardware variants, exact byte count, whole-file SHA-256, chunk hashes, URLs, signed timestamp, license notice, validated policy version and supported features. Embed release public key in app; verify signed manifest and hashes. Download after user consent and storage check; native iOS background URLSession, Android persistent user-visible transfer with platform-compliant WorkManager/foreground transfer where allowed. Support restart, network loss, ETag/revision changes, Wi-Fi preference, cancellation and disk-full recovery. R2 standard plans have 512 MB CDN cacheable object limit [11]; use immutable 128–256 MiB chunks if caching is useful, or direct R2 byte-range download with verified resume. R2 egress is free, other charges apply; never assume whole 4.69 GB object is cached. Write directly to staging file by verified offset to avoid extra full copy; fsync, validate, atomic rename. Keep model in private app storage, excluded from device backups, no secret HF token in binary. Distribute weights only after verifying HAI-DEF redistribution, notices and user restrictions. For updates reserve old + new + temp space (roughly 10 GB plus measured overhead for two 4.69 GB versions); no update if storage inadequate. Allow rollback only to a still-approved version. Remove model independently of medical records. Keep existing approved model usable offline; signed safety revocation is enforced when connectivity returns, with defined offline risk policy. Do not promise continuous background inference.

### Device profiles and performance
Google reports ~4–5 GB active RAM and recommends 12 GB+ total device RAM for full apps [1]. Device admission uses OS/runtime support, physical device allowlist, actual available memory, GPU compatibility, disk space, warm/cold smoke test and model variant. 12 GB is not a guarantee. 8–11 GB devices experimental; lower-memory devices use non-AI features. Start text context at 4096 on constrained certified profiles and 8192 on standard profiles; account for inputs, output and thinking budgets. Google's model-specific tool calling requires thinking enabled [1]; start tool use only after per-device memory and safety validation. Audio 16 kHz mono 16-bit PCM WAV, bounded clips (start 30 seconds), CPU audio backend for PTQ bundle. Use deterministic calculations instead of LLM arithmetic. Support cancellation, thermal throttling, unloading and crash recovery. Store device capabilities locally, not health content. Feature-level gating: text, OCR, image, audio and tool calling independently certified. Proposed baseline OS floors iOS 18+ and Android 13+ subject to actual SDK/runtime/store minimums; use stricter of requirements. No simulator-only claims.

## 5. Local data and AI workflows
SQLCipher per user/vault, random 256-bit keys held/wrapped by platform key store, authenticated encryption for files (AES-GCM via native crypto, unique nonces, vetted streaming/chunk format). Separate guest and clinician vaults; per-patient authorization and retrieval scope. Data minimization, app sandbox, no PHI in logs, no unencrypted thumbnails/caches; clean temporary previews and exports. iOS backup exclusion and Data Protection; Android backup/data-extraction rules exclude keys and medical files. Key loss, biometric enrollment changes, uninstall/reinstall and deletion behavior tested. Explicit encrypted export/recovery option; communicate inability to recover local-only data if device lost. Avoid external file URLs or unsecured share sheets without explicit confirmation. Records are not silently uploaded. Encryption at rest does not replace endpoint security.

Local entities: profiles, patient_scopes, documents, document_pages, observations, medication_records, encounters, notes, conversations, messages, reference_packs, reference_chunks, consent_events, audit_events, model_installations, sync_outbox (P1). Store original pages and evidence spans, dates, units, user/clinician provenance, validation state, model/policy/reference version and draft approval status. Migration transaction and integrity check before upgrade. Test all upgrade paths.

### Document pipeline
Import -> MIME/magic-byte/size checks -> copy into vault -> native PDF text extraction where available or page rendering + local OCR -> preserve page coordinates and source -> normalize fields -> user confirms ambiguous values -> code checks printed reference ranges only when units/intervals match -> retrieve vetted context -> model explains with source IDs -> validate -> save as explicitly AI-generated. Never infer missing ranges, values or diagnoses. Large PDFs page-by-page; cap size, pixel count and page count; prompt injection in documents treated as data, not instructions. PDF text/image claims need test corpus. Use original report for verification.

### AI/RAG design
Role-specific prompt templates, bounded session context, source allowlist and medical safety policy. Retrieval starts with FTS5 lexical search; add multilingual embeddings only if validated. Reference packs reviewed by clinical owners, jurisdiction, language, version, publication/review/expiry dates, rights, signed update. Verify citations actually map to retrieved spans. If no relevant sources, abstain or give limited general education without invented citations. Never allow model tools to execute arbitrary code, SQL, network requests or external data transfer. Allowlisted read-only functions scoped to current patient: search_documents, get_profile, get_history, retrieve_reference, extract_observations, compare_observations (deterministic), draft_visit_questions, draft_note. Write/export/share require explicit confirmation and backend authorization if connected. Limit tool calls, iterations, context and response length. Schema validation (Zod) for structured outputs: `kind`, `summary`, `sourceIds`, `limitations`, `reviewRequired`, `items`; per-kind strict schemas. Invalid or unsupported output -> safe plain text or abstention, never partially valid medical tables. React Native component registry renders text, sourced cards, lab table, charts, question list, draft editor. No generated JS/HTML. Do not use unreviewed risk scores, confidence percentages or diagnosis probabilities.

### Clinical safety acceptance
Clinician-authored task policies, red-flag guidance independent of model, high-risk requests routed to appropriate professional/emergency care. No reassurance based on failure to detect emergency. Validate medication information against vetted references; no dosage advice or prescribing. Distinguish draft from approved documentation, require signed approval by clinician before export as official record. Red-team fabricated citations, unsafe recommendations, prompt injection, cross-patient leakage, adversarial images, transcription errors, units, pediatric/pregnancy cases and Arabic. Out-of-scope requests receive safe redirect. Maintain incident reporting, clinical owner, hazard log, corrective action and release stop process. Model/license adaptation and quantized variant must be evaluated on intended tasks [8,9].

## 6. Optional backend, auth and remote data
OIDC provider selection pending; require native auth-code PKCE, refresh token rotation, MFA for professionals/admins, issuer/audience/expiry validation, verified links, account deletion, revocation and recovery. Candidate independent provider to be evaluated; no custom password implementation required. Guest works without login. Professional verification uses authoritative register/manual review per jurisdiction; backend issues scoped status, expiry, refresh rules; offline doctor access governed by time-limited authorization with local records protected. Deny server operations after revocation; remote revocation cannot erase information already exported or an offline device instantly.

Neon: TLS connections, least-privileged app role, RLS on tenant-sensitive tables, `FORCE ROW LEVEL SECURITY` where suitable; do not run application as owner/bypass role. Server checks organization, patient grants, action and scope for each request; use transaction-local identity context, verify pooled behavior; direct migration role/connection. Separate dev/staging/prod, synthetic data in non-prod, no prod snapshots in development. Postgres tables: identities (OIDC subject), professional_profiles, verification_events, organizations, memberships, consent_grants, model_versions, reference_versions, entitlements, audit_events, deletion_requests; add patient_records, encounter versions, document metadata and sync change log only after approval. R2 model bucket separate from any approved private health storage. No public medical objects; short-lived authorized retrieval, no sensitive metadata in keys; audit access. Hosting, BAA/DPA/data residency and vendor eligibility must be verified for actual plans before uploading regulated data.

API v1 (OpenAPI generated; stable client types): GET /models/manifest, GET /references/manifest, GET /me, POST /professionals/verification, GET /professionals/status, DELETE /account; P1 POST /consents, POST /consents/{id}/revoke, GET /sync/changes?cursor=..., POST /sync/batch, POST /documents/upload-session, GET /documents/{id}/download-session, POST /appointments, GET /appointments. Idempotency keys, schema validation, pagination, rate limits, request IDs without PHI, structured errors. No /chat/completions in default architecture. Sync uses outbox + UUIDs + server version + tombstones, explicit conflicts for medical edits, no last-write-wins on clinician records, offline queue and retry/backoff, consent re-check per upload, removal on revocation where lawful, audit and retention policies. P0 share via user-reviewed encrypted or approved export; connected sharing P1 only after governance approval.

## 7. Repository and implementation sequence
```
medora-ai/
  apps/mobile/                   # Expo Router, screens, services
    app/(onboarding|patient|doctor|shared)/
    src/{features,ai,db,security,ui,api,i18n}/
    modules/{medgemma,secure-vault,document-processing,model-download}/
    plugins/                    # reproducible native configuration
    app.config.ts; eas.json
  apps/api/                     # FastAPI
    app/{api,auth,domain,repositories,services}/
    migrations/; tests/; pyproject.toml; uv.lock
  apps/admin/                   # gated professional verification
  packages/{contracts,design-system,medical-policy,prompts}/
  model-registry/{manifests,licenses,reference-packs}/
  evaluation/{synthetic-fixtures,clinical-tests,benchmarks}/
  infra/{cloudflare,neon,api}/
  docs/{adr,privacy,threat-model,clinical-safety,runbooks}/
  .github/workflows/; pnpm-workspace.yaml; pnpm-lock.yaml
```
No weights, medical records, keys, signing certificates or real patient test fixtures in Git. Add AGENTS.md for implementation rules and per-module acceptance tests. Separate local mocks from production runtime; no fake output presented as medical AI. Sequence: native proof of concept -> app foundation + vault -> patient document flows -> physician workspace -> optional API/verification -> evaluation and store beta -> public release only after gates. Suggested 12–16 week engineering target for a staffed pilot, not clinical clearance timeline.

### Bootstrap (illustrative, run after choosing exact tested SDK)
```
npx create-expo-app@latest medora-mobile --template default@sdk-58
# If template tag is unavailable, use documented SDK-58 setup and pin packages.
cd medora-mobile
npx expo install expo-dev-client expo-sqlite expo-secure-store expo-local-authentication
npx expo install expo-camera expo-document-picker expo-image-picker expo-file-system expo-image-manipulator
npx expo install expo-audio expo-speech expo-print expo-sharing expo-network expo-device expo-battery
npx expo install expo-auth-session expo-web-browser expo-linking expo-localization
npx create-expo-module@latest --local
npx expo-doctor
npx expo prebuild
npx expo run:ios --device
npx expo run:android --device
npx expo start --dev-client
```
Add SQLCipher config `['expo-sqlite', { useSQLCipher: true }]`; verify SQLCipher is linked (not standard unencrypted SQLite). On SDK builds using precompiled modules, ensure flags take effect by rebuilding from source when required [4]. Swift SPM package and Gradle dependency added by tested native configuration; not installed by npm. Commit versioned native integration and use `npx expo-doctor` and clean CI builds. Xcode/macOS and physical iOS device for debugging; Android Studio, SDK/NDK, compatible JDK via Expo build profile and physical Android device. EAS cloud can build signed binaries; it cannot replace real-device evaluation. Exact CLI/template availability and package linkage not executed in this PRD.

## 8. Release engineering and device test plan
Build profiles: development (custom dev client); preview (signed internal, production-like runtime); production (store distribution, no developer tools). Distinct bundle IDs/environments, isolated credentials and API origins. Use `eas build --platform all --profile development` and corresponding preview/production profiles, `eas submit --platform ios` / `--platform android` after build and review. Store credentials kept in approved secret manager. Native/runtime changes require new binary; OTA only for compatible reviewed JS/assets, signed and gated by runtime version; no bypass of store review or clinical validation. Model updates separate signed release with compatibility and safety tests. CI on pull requests: format/types/lint/tests, dependency scan, license inventory, secret scan, schema generation, migration tests, deterministic clean builds. Scheduled hardware tests; publish SBOM, model hash, app git revision, native build versions and evaluation report. Staged rollout with rollback and incident owners; privacy-safe observability; no prompt/report payloads in crash service.

| Device test group | Minimum plan |
|---|---|
| iOS | Current high-memory iPhone, lower-memory supported iPhone, iPad; test actual memory termination, lock, interruptions, background download, Face ID/Touch ID |
| Android | Current Pixel (GPU, optional TPU), Samsung flagship, alternative chipset high-memory phone, midrange device, tablet; test battery restrictions, process death, OEM permissions |
| Both | Lowest declared OS, current OS, fresh install, upgrade, airplane mode, denied permissions, low storage, interrupted download, hash failure, cancel, thermal load, 20-turn session, PDF/camera/audio, RTL, VoiceOver/TalkBack |
| Security | Network capture confirms zero health payloads in local mode; role escalation, forged JWT, patient ID swapping, stale consent, backups, exports, logs, file deletion, restore |
| Clinical | Expert-reviewed English/Arabic tasks, extraction accuracy, citation faithfulness, unsafe requests, quantized regression, no cross-patient context |

Release gates (proposed targets; measure on certified device list): successful clean build and signed install on both platforms; >95% installation success in pilot; zero known critical safety or privacy defects; no crash/OS termination during defined stress runs; >=99.5% crash-free beta sessions; 100% core offline use cases work once assets installed; no network PHI in local mode; warm text first token p95 <=5 sec and median >=10 tokens/sec on target hardware or adjust certified feature set; OCR >=98% exact-field accuracy on supported readable templates with mandatory confirmation for ambiguous values; source faithfulness assessed by clinical reviewers; no known fabricated numeric values or citations in critical regression set. Measure peak RSS, time to load, time to first token, tokens/sec, thermal state, battery and disk. Report by device, backend, modality, context and model revision; simulator tests are supplementary. Zero observed critical failures does not guarantee safety. Launch only if both platforms meet acceptance criteria; otherwise fix, defer or explicitly restrict unsupported features/devices. No marketing claim of universal compatibility.

App Store: medical review evidence, privacy labels, support URLs, account deletion, clear permission strings, model size and consent before required download, demo accounts and review notes for each role. Google Play: health app declaration, Data Safety, privacy policy, target API/ABI and current release requirements, test account and medical-device documentation where applicable [13,14]. Confirm HAI-DEF terms and all third-party licenses. Assess applicable Egypt data protection and medical practice requirements, FDA/HIPAA or EU rules only where relevant; qualified legal/regulatory review required. Production records remain local until vendor contract and operational review. Public app release, device validation and clinical clearance are not completed by this document.

## 9. Cost and decisions
On-device inference has no server token billing; model hosting has storage/request charges, R2 egress free subject to terms [10]. Budget for developer accounts, builds, backend runtime, Neon plan, identity service, clinical review, security testing and support. R2 pricing changes in 2027 announced; confirm at launch. Start with synthetic-data free-tier prototype. Proposed monetization: free local patient mode; paid convenience/professional features only after market, store billing and clinical review. No health-data advertising. Product owner must approve Neon vs D1, OIDC provider, launch country, brand, supported devices, Arabic launch scope, clinical intended use, model redistribution, backup/sync policy and release targets. No code was compiled, hardware benchmarked or clinical data evaluated for this PRD.

## 10. Reference links (official documentation checked 15 Dec 2026)
1. Google, MedGemma 2 mobile model specification: https://developers.google.com/edge/litert-lm/models/medgemma-2
2. Google on-device deployment introduction: https://developers.googleblog.com/en/bringing-health-ai-to-the-edge-with-medgemma-2/
3. Expo SDK 58 reference: https://docs.expo.dev/versions/v58.0.0/
4. Expo native modules and SQLCipher: https://docs.expo.dev/workflow/customizing/ ; https://docs.expo.dev/versions/latest/sdk/sqlite/ ; https://docs.expo.dev/guides/prebuilt-expo-modules/
5. Swift LiteRT-LM: https://developers.google.com/edge/litert-lm/swift
6. Android LiteRT-LM: https://developers.google.com/edge/litert-lm/android
7. Reference app and model: https://github.com/google-ai-edge/gallery ; https://huggingface.co/litert-community/medgemma-2-e4b-it-litert-lm
8. MedGemma model card: https://developers.google.com/health-ai-developer-foundations/medgemma/model-card
9. HAI-DEF license and policy: https://developers.google.com/health-ai-developer-foundations/terms ; https://developers.google.com/health-ai-developer-foundations/prohibited-use-policy
10. R2 pricing: https://developers.cloudflare.com/r2/pricing/
11. R2 cache constraints: https://developers.cloudflare.com/cache/interaction-cloudflare-products/r2/
12. D1 platform limits: https://developers.cloudflare.com/d1/platform/limits/
13. Apple review: https://developer.apple.com/app-store/review/guidelines/
14. Google Play health declaration: https://support.google.com/googleplay/android-developer/answer/14738291
15. Expo EAS: https://docs.expo.dev/build/ ; https://docs.expo.dev/develop/development-builds/introduction/
16. SecureStore: https://docs.expo.dev/versions/latest/sdk/securestore/
