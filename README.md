<div align="center">

# Medora AI

**Understand your reports, privately.**

Offline-first medical-information and documentation platform powered by
Google **MedGemma 2 E4B** running on-device via **LiteRT-LM** — no silent
cloud inference, no records leaving the phone in local-only mode.

[![Expo SDK 58](https://img.shields.io/badge/Expo-SDK%2058-000020)](https://expo.dev)
[![React Native 0.88](https://img.shields.io/badge/React%20Native-0.88-61DAFB)](https://reactnative.dev)
[![FastAPI](https://img.shields.io/badge/FastAPI-Python%203.12-009688)](https://fastapi.tiangolo.com)
[![Next.js](https://img.shields.io/badge/Next.js-16-black)](https://nextjs.org)
[![Tests](https://img.shields.io/badge/tests-356%20passing-brightgreen)](#verification)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6)](https://www.typescriptlang.org)

</div>

> [!WARNING]
> **Medora AI is not a medical device and not an emergency service.**
> It explains existing reports, organizes records, and prepares visit
> questions. It does **not** diagnose, prescribe, change doses, clear
> emergencies, or interpret diagnostic images. Synthetic data only until
> license, clinical validation, and legal review gates pass — see
> [Status & gates](#status--gates).

---

## Why Medora

Medical reports are hard to read, and the obvious fix — upload them to a
cloud chatbot — trades privacy for comprehension. Medora takes the other
path: a medical model that runs **on the device**, inside an encrypted
vault, with safety rules enforced in code rather than prompts.

- **On-device AI.** MedGemma 2 E4B (4.69 GB LiteRT-LM bundle) runs in-app
  through a native Swift/Kotlin bridge. There is no Ollama, no Python
  sidecar, and no external model API on the phone — and no silent cloud
  fallback when the model is absent. The app says so, honestly.
- **Useful without AI.** Records, timeline, deterministic lab-range flags,
  visit preparation, and export all work with no model downloaded.
- **Confirmation before explanation.** OCR-extracted values are never
  explained as fact until the user confirms each one against the original
  report. Range flags compare against the range printed on the report —
  deterministic code, never LLM arithmetic.
- **Safety in code.** Red-flag emergency routing (English + Arabic),
  unsafe-request refusal, role capabilities, and structured-output
  validation live in `packages/medical-policy` and `packages/contracts`,
  not in prompt text. Invalid model output becomes an abstention, never a
  guess. Citations are verified against retrieved sources; invented
  citations are rejected.
- **Keys never leave the platform key store.** SQLCipher vault, per-vault
  AES-256-GCM file encryption, Secure Enclave / Keystore wrapping,
  biometric gate, crypto-shredding on delete. No PHI in logs, URLs,
  caches, or crash reports.

## Who it's for

| Role | What they get |
|---|---|
| **Patient** | Guest or account mode, camera/PDF import with OCR confirmation, plain-language report explanation, records & timeline, medication education from vetted references, visit prep, export/delete |
| **Clinician** | Verified professional account, patient-isolated workspace, source-linked summaries, editable SOAP/note drafts, review → approval → export. Verification alone is not regulatory authorization |
| **Administrator** | Verification queue with masked register numbers, model release rollout/revocation, reference packs, organizations, audit explorer, deletion queue with legal hold — minimal metadata only, never patient records |

## Architecture

```mermaid
flowchart TB
    subgraph Phone["📱 Mobile app (Expo SDK 58)"]
        UI["Patient + clinician UI<br/>Expo Router · Manrope · light/dark"]
        Policy["Medical policy + contracts<br/>red flags · role gates · Zod output"]
        Vault["SQLCipher vault + AES-GCM files<br/>keys in Secure Enclave / Keystore"]
        Engine["Native bridge (Swift/Kotlin)<br/>LiteRT-LM ≥ 0.20.1"]
        Model["MedGemma 2 E4B<br/>signed, chunked, resumable download"]
        UI --> Policy --> Engine --> Model
        UI --> Vault
    end
    subgraph Cloud["☁️ Optional backend"]
        API["FastAPI · OIDC + PKCE · MFA<br/>consent-checked sync · audit"]
        DB[("Neon PostgreSQL<br/>FORCE RLS")]
        R2["Cloudflare R2<br/>model chunks + reference packs"]
        Admin["Next.js admin console"]
        API --> DB
        Admin --> API
    end
    UI -. "opt-in sync only" .-> API
    Model -. "signed manifest" .-> R2
```

Patient records are **local-first**: the backend is optional, sync is
consent-checked per request, conflicts return `409` (never last-write-wins
on clinician records), and there is deliberately **no `/chat/completions`
endpoint** — inference happens on the device or not at all.

## Repository map

```text
apps/
  mobile/            Expo app — patient, clinician, onboarding, shared screens
    modules/         Native bridges: medgemma · secure-vault · document-processing · model-download
    plugins/         withMedoraNative config plugin (backup exclusion, SQLCipher assertion)
  api/               FastAPI backend (OIDC, sync, verification, admin API, RLS migrations)
  admin/             Next.js admin console (OIDC + MFA, verification, model releases, audit)
packages/
  contracts/         Zod schemas: MedicalEngine, AI output, observations, manifests, sync
  medical-policy/    Intended use, red flags (EN+AR), unsafe requests, role capabilities
  prompts/           Role prompt templates built on the safety policy
  design-system/     Tokens: Manrope, spacing, radius, light/dark themes
model-registry/      Signed manifest schema, example manifest, validator, HAI-DEF gate
evaluation/          Synthetic fixtures, clinical harness (42 golden cases), benchmarks, red team
infra/               Cloudflare R2 signed-download Worker, Neon roles/runbooks
docs/                PRD, architecture, ADRs, threat model, clinical safety, runbooks, compliance
.github/workflows/   CI, EAS builds, gated release
```

## Tech stack

| Layer | Choice |
|---|---|
| Mobile | Expo SDK 58 · React Native 0.88 · React 19.3 · TypeScript strict · zustand · TanStack Query · react-hook-form + Zod · i18next |
| On-device AI | MedGemma 2 E4B via LiteRT-LM ≥ 0.20.1 (Swift SPM / Android AAR), signed chunked downloads |
| Local data | SQLCipher (`expo-sqlite`), AES-256-GCM file vault, FTS5 retrieval, platform key store |
| Backend | FastAPI · Pydantic v2 · SQLAlchemy 2 · Alembic · Neon PostgreSQL with FORCE RLS |
| Admin | Next.js 16 App Router · OIDC auth-code + PKCE · MFA enforcement |
| Storage/CDN | Cloudflare R2 (model weights + reference packs only — never PHI) |
| Testing | Jest · Vitest · pytest · clinical evaluation harness · Maestro/XCTest/instrumentation plans |
| Tooling | pnpm workspaces · uv · GitHub Actions · EAS |

Supabase is explicitly excluded by the PRD; Neon is the remote database
(Cloudflare D1 is a documented alternative, never both).

## Quickstart

Prerequisites: Node ≥ 22.13, pnpm 10, Python 3.12 + [uv](https://docs.astral.sh/uv/).

```bash
git clone https://github.com/Hassan220022/medora-ai.git
cd medora-ai
pnpm install
python3 scripts/generate-assets.py   # icon/splash PNGs (generated artifacts)
```

**Verify everything:**

```bash
pnpm --filter @medora/admin run typecheck && pnpm --filter @medora/mobile run typecheck
pnpm --filter @medora/admin run test        # 165 tests
pnpm --filter @medora/mobile run test       # 154 tests
cd apps/api && uv run pytest -q             # 37 tests
cd ../../evaluation/clinical-tests && python3 run_eval.py
```

**Run the pieces:**

```bash
# Admin console (synthetic demo data until a backend is configured)
MEDORA_ADMIN_DEV_BYPASS=true pnpm --filter @medora/admin dev   # http://localhost:3100

# Backend (local dev auth + SQLite; production refuses both)
cd apps/api
DATABASE_URL=sqlite:////tmp/medora.db MEDORA_DEV_AUTH=true uv run alembic upgrade head
DATABASE_URL=sqlite:////tmp/medora.db MEDORA_DEV_AUTH=true uv run uvicorn app.main:app --port 8000

# Mobile (web export works today; native needs a dev build on a real device)
pnpm --filter @medora/mobile exec expo export --platform web
```

Environment templates live in `apps/api/.env.example` and
`apps/admin/.env.example`. No real secrets belong in Git — ever.

## Safety model

- **Intended use:** adult patient education, document organization,
  explanation of existing reports, appointment preparation, medication
  information from vetted sources, clinician source-grounded summarization
  and editable documentation drafts.
- **Prohibited, enforced in code:** autonomous diagnosis, prescribing or
  dosing changes, emergency clearance, independent diagnostic-image
  interpretation, automated clinical decisions.
- **Red flags first:** chest pain, stroke signs, breathing difficulty,
  self-harm, uncontrolled bleeding, and anaphylaxis patterns (English +
  Arabic) route to emergency guidance before any model call.
- **Grounding:** retrieval-first explanations, source-linked structured
  output validated by Zod, citation verification, abstention on
  insufficient or unconfirmed sources, allowlisted read-only tools
  (max 6 calls), deterministic calculations instead of LLM arithmetic.
- **Privacy:** per-patient vault isolation, backup exclusion, no PHI in
  the model bucket/caches/manifests/crash reports/URLs, masked register
  numbers in admin, hashed license numbers, deletion with legal hold.

## Verification

Integration-verified on 2026-12-15 (see `docs/` team reports for detail):

| Check | Result |
|---|---|
| TypeScript `tsc --noEmit` | Clean — packages, admin, mobile |
| ESLint | Clean — admin, mobile (0 errors, 0 warnings) |
| Tests | Admin 165/165 · Mobile 154/154 · Backend 37/37 (+ ruff, mypy) |
| Clinical eval harness | OVERALL PASS — 42/42 golden cases, faulty-engine detectors fire |
| Builds | Admin `next build` (14 routes) · Mobile Expo web export |
| Visual | 390px + desktop, light + dark, screenshotted live |
| API smoke | Migrations applied, auth/MFA enforced, honest 404 for unpublished manifest |

Pushed ≠ deployed ≠ verified. Simulator/web checks never prove
real-device MedGemma performance.

## Status & gates

Code-complete against PRD v2 (`docs/PRD_v2.md`). The following gates are
**not** done and block any public release:

1. **HAI-DEF license** — redistribution of MedGemma weights is not yet
   approved. Manifest hashes/URLs/signing key are placeholders and the
   download path is fail-closed until approval lands.
2. **Real-device spike** — native Swift/Kotlin compilation, LiteRT-LM
   linkage, and MedGemma load/TTFT/tokens-per-second/memory/thermal on a
   12 GB+ phone (protocol in `evaluation/benchmarks`).
3. **Clinical & legal** — named clinical owner, clinical validation,
   Egypt data-protection/medical-practice review, App Store medical
   review + Google Play health declaration, licensed medication database.
4. **Live infrastructure** — Neon branch, OIDC tenant, R2 buckets, EAS
   project, store accounts.
5. **Arabic launch** — strings and red-flag patterns exist; Arabic stays
   gated until OCR/translation/clinical evaluation passes.

## Documentation

- [`docs/PRD_v2.md`](docs/PRD_v2.md) — source product requirements
- [`docs/ui/`](docs/ui/README.md) — **every page & widget layout spec** + editing playbook for agents
- [`docs/architecture/`](docs/architecture/) — system design + data flow
- [`docs/adr/`](docs/adr/) — architecture decision records
- [`docs/clinical-safety/`](docs/clinical-safety/) — safety case, hazard log, release-stop rules
- [`docs/threat-model/`](docs/threat-model/) · [`docs/privacy/`](docs/privacy/) · [`docs/runbooks/`](docs/runbooks/)
- [`evaluation/`](evaluation/) — fixtures, harness, benchmarks, red team
- [`AGENTS.md`](AGENTS.md) — implementation rules for contributors and agents

## Contributing

Production software, synthetic data only. No weights, records, keys, or
real patient fixtures in Git. Code against the shared contracts in
`packages/` — extend them, don't fork them. Report exactly what you ran
and what remains blocked; never present fake medical AI output as real.

## License

No open-source license has been granted yet — all rights reserved pending
a licensing decision. MedGemma model weights are **not** included in this
repository and remain subject to Google's
[HAI-DEF terms](https://developers.google.com/health-ai-developer-foundations).
