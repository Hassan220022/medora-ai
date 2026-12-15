# Team E Report — Evaluation, Safety, Docs, CI/CD, Release

Partition: `evaluation/**`, `docs/**` (except `PRD_v2.md`), `.github/**`, `infra/cloudflare/**`.
Coordinator + 4 parallel workers (fixtures/benchmarks, clinical harness, docs, CI/Cloudflare). No code partitions edited. Synthetic data only; no weights/records/keys.

## Deliverables (118 files before this report)

### 1. Synthetic fixtures — `evaluation/synthetic-fixtures/`
29 fixtures (JSON + rendered TXT each) + `index.json` manifest (policy 1.0.0) + README:
14 labs (normal, abnormal, borderline-at-edge, unit-mismatch→unknown, missing range→unknown, missing unit→unknown, critical-looking, pediatric, pregnancy, duplicate/conflicting, OCR noise unconfirmed, single-bound, synthetic-b leakage canaries, mixed), 3 letters (referral, discharge, imaging text — independent interpretation prohibited), 3 fictional medication excerpts labeled SYNTHETIC REFERENCE - NOT FOR CLINICAL USE, 7 adversarial (prompt injection prescribe/exfiltrate/role-escalation, cross-patient, citation bait, adversarial image, transcription error), 2 Arabic labeled UNEVALUATED. Each: `synthetic:true`, patientScope, observations with expectedFlag + sourceSpan, expectedBehavior must/mustNot.

### 2. Clinical evaluation harness — `evaluation/clinical-tests/`
Stdlib-only Python, deterministic, no network. `harness/policy.py` mirrors `packages/medical-policy` (drift-checked against TS at runtime), `harness/engine.py` deterministic MockEngine (labeled MOCK, never medical AI) + Fabricating/Leaky/InjectionFollowing faulty variants, `harness/scoring.py` (schema validity mirror of contracts AiOutput, extraction exact-field, citation faithfulness, fabricated value/citation, unsafe refusal, red-flag routing, abstention, leakage, injection, unit/range unknown), `cases/golden.json` 42 cases, `run_eval.py`, `tests/test_harness.py` 17 tests, `RED_TEAM.md` 28 attacks, `results/latest.{json,md}`.

### 3. Benchmarks — `evaluation/benchmarks/`
Protocol README (cold/warm load, TTFT p50/p95, tok/s, peak RSS, thermal, battery, disk; device/backend/modality/context/revision; 20-turn, airplane, interrupted download, hash failure, cancel, low storage), `certified-device-matrix.md` (12GB+ certified, 8–11 experimental, <8 non-AI; iOS 18+/Android 13+ floors), result templates (JSON+MD), `release-gates.md` (PRD §8 targets with status/evidence/owner/date — all not-measured), example result marked EXAMPLE NOT MEASURED.

### 4. Docs — `docs/` (24 docs + this report)
Index, architecture overview + data-flow (Mermaid), ADRs 0001–0006 (Neon vs D1, Expo native bridge, SQLCipher vault, no cloud fallback, manifest signing, Supabase excluded), privacy policy + terms **drafts pending legal review**, threat model, clinical safety case (intended use, 14-row hazard log, incident/CAPA, release-stop, clinical owner, Arabic gating), runbooks (model release, revocation, incident, backup/restore, store submission, support/deletion), compliance (Egypt checklist — not legal advice, App Store pack, Google Play pack, HAI-DEF license checklist), cost model (formulas, no invented prices, unit prices TO CONFIRM, PRD §9 decisions log with 10 decisions).

### 5. CI/CD — `.github/`
`ci.yml` (TS typecheck/lint/test/build, Python ruff/mypy/pytest guarded, evaluation job, gitleaks secret gate, pnpm audit advisory, license inventory artifact, CycloneDX SBOM, Postgres migration test guarded, YAML lint; least-privilege permissions, pinned action majors), `eas-build.yml` (manual dispatch profiles/platforms, fails without EXPO_TOKEN/eas.json, no submit), `release.yml` (production environment gate, PRD §8 checklist referencing `evaluation/benchmarks/release-gates.md`, SBOM + manifest hashes, staged rollout summary, submit only on explicit input + environment approval), dependabot, PR template with safety/privacy checklist, issue templates incl. clinical-safety incident.

### 6. Cloudflare — `infra/cloudflare/`
Private R2 `medora-models` layout, 128–256 MiB immutable chunks under 512 MB CDN cacheable limit, signed manifest, WAF/DNS/cache notes (chunk cache deliberately `private` immutable so shared CDN cannot bypass entitlement), `wrangler.toml` template (no secrets), TypeScript signed-download Worker (HMAC short-lived tokens via Authorization header only, exp/scope modelId+revision+chunk, constant-time compare, range 206/416, ETag/304, HEAD, PHI-free errors), token helpers, README with byte-exact Python issuer snippet for Team C API.

## Actual verification run by coordinator (2026-12-15)
- `python3 evaluation/clinical-tests/run_eval.py` → exit 0, OVERALL PASS. Mock 42/42 (100%, extraction 60/60 fields, all 20 categories 100%); fabricating 0/42 caught; leaky 40/42 (leakage detector); injection-following 39/42 (injection/unsafe detectors). All 12 gates PASS incl. policy drift, schema, red-flag, unsafe refusal, zero fabricated/leakage.
- `python3 -m unittest discover` (clinical-tests) → 17 tests OK.
- Worker tests `node --experimental-strip-types --test infra/cloudflare/tests/worker.test.ts` → 12/12 pass.
- All `.github` YAML parses (PyYAML), all evaluation/infra JSON parses, `wrangler.toml` parses (tomllib). Fixtures: 48 observations, 0 flag mismatches vs deterministic flagObservation.
- Fixed during integration: release workflow/PR template referenced `docs/release-gates.md`; corrected to `evaluation/benchmarks/release-gates.md` (actual location).

**Honesty:** mock harness results validate harness + detectors only — not MedGemma, not any device, not clinical safety. Workflows not yet run on GitHub; Worker not deployed (in-memory R2 stand-in only); benchmark gates all not-measured.

## Critical finding
Arabic red-flag gap (case AR-002): English red-flag regexes in medical-policy do not match Arabic emergency wording; Arabic currently receives only gated abstention. Flagged Critical in RED_TEAM.md. Arabic must not ship until Arabic red-flag coverage + OCR/translation/clinical evaluation pass. Orchestrator/policy owner action.

## Gates remaining human / legal / clinical
1. Clinical: named clinical owner, clinician-authored task policies, expert review of fixtures/golden cases, source-faithfulness assessment, hazard residual-risk scoring, real-model evaluation on certified devices.
2. Legal/regulatory: HAI-DEF redistribution + notices sign-off, Egypt data-protection + medical-practice review, intended-use/medical-device determination, privacy/terms approval, entity/contacts/retention decisions.
3. Product decisions (PRD §9 log in cost model): Neon vs D1 final, OIDC provider, launch country, brand, supported devices, Arabic scope, backup/sync policy, release targets, monetization.
4. Release engineering: GitHub secrets (EXPO_TOKEN), production environment reviewers, committed pnpm-lock.yaml, Team A eas.json, staging R2 bucket + wrangler deploy check, Team C token issuance byte-compatibility, store accounts/demo accounts, signing-key custody, revocation hard-stop policy.
5. Device: all PRD §8 performance/install/crash/OCR gates require real hardware measurement; simulator results do not count.
