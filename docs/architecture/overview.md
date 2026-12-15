# Architecture overview

> Status: **proposed** (PRD v2.0). Not implemented, not benchmarked on hardware, not
> clinically cleared. See [PRD_v2.md](../PRD_v2.md) §§2–6 and the
> [safety case](../clinical-safety/safety-case.md).

## System diagram

```mermaid
flowchart TB
    subgraph Device["User device (iOS/iPadOS, Android) — P0 trust boundary"]
        UI["React Native / Expo Router<br/>Patient | Doctor | Shared"]
        SVC["Application services<br/>role + consent enforcement, medical policy"]
        REPO["Local repositories"]
        VAULT[("SQLCipher vault +<br/>encrypted file vault")]
        SAFE["Safety layer<br/>red flags, source retrieval (FTS5),<br/>Zod schema validation"]
        subgraph Native["Expo native modules (Swift / Kotlin)"]
            ENGINE["LiteRT-LM MedGemma 2 E4B<br/>CPU / validated GPU / optional TPU"]
            OCR["OCR / PDF / audio<br/>Vision·VisionKit·PDFKit / ML Kit·PdfRenderer"]
            DL["Model download<br/>background URLSession / WorkManager"]
            KEYS["Platform key store<br/>Keychain / Android Keystore"]
        end
        UI --> SVC --> REPO --> VAULT
        SVC --> SAFE --> ENGINE
        SVC --> OCR
        DL --> ENGINE
        KEYS -. wraps vault keys .-> VAULT
    end

    subgraph Optional["Optional connected services — opt-in only, no PHI in P0"]
        API["FastAPI API v1 (HTTPS)<br/>no /chat/completions"]
        NEON[("Neon PostgreSQL — proposed<br/>metadata, verification, audit")]
        OIDC["OIDC provider — TBD<br/>auth-code + PKCE"]
        R2[("Cloudflare R2<br/>signed model chunks + reference packs")]
        ADMIN["Admin console (Next.js)<br/>verification queue, model releases"]
    end

    SVC -. "opt-in, authenticated" .-> API
    API --> NEON
    API --> OIDC
    DL -. "user-consented download" .-> R2
    API -. "manifest / download authorization" .-> R2
    ADMIN --> API
```

## Component responsibilities

| Component | Owns | Must never |
|---|---|---|
| Expo Router UI (`apps/mobile`) | Screens/navigation for patient, doctor, shared flows; accessible light/dark, phone+tablet; renders only validated structured output via a component registry (no generated JS/HTML) | Enforce authorization by hiding tabs alone; render unvalidated model output |
| Application services | Role/consent checks (`packages/medical-policy` capabilities), session scoping per patient, tool allowlist (read-only, max calls), write/export confirmation | Let the model execute arbitrary code, SQL, network requests, or external transfer |
| Safety layer | Deterministic red-flag guidance independent of the model; source retrieval with citation mapping; Zod validation (`packages/contracts` `AiOutputSchema`) → abstention on failure | Reassure based on non-detection of an emergency; invent ranges, values, citations, risk scores, or confidence % |
| Local repositories + vault | SQLCipher per user/vault, encrypted files (AES-GCM, unique nonces), migrations with integrity check, provenance/version metadata | Store records in SecureStore, unencrypted thumbnails/caches, or PHI in logs |
| Native bridge (`modules/medgemma` etc.) | One engine instance, serialized requests, streaming token batches, cancellation, thermal/memory handling, file handles by sandbox path | Synchronous model load on UI thread; leak thinking traces; multi-MB base64 across JS |
| OCR/PDF/audio native | Local extraction preserving page coordinates; bounded inputs (size/pages/pixels, 16 kHz mono clips) | Cloud OCR/speech in offline mode; fabricate Arabic OCR where unsupported |
| Optional FastAPI API | `/models/manifest`, `/references/manifest`, `/me`, professional verification, `DELETE /account` (P1: consents, sync, appointments) | Offer chat completions / remote inference by default ([ADR-0004](../adr/0004-no-cloud-fallback.md)) |
| Neon PostgreSQL (proposed) | Identities (OIDC subject), professional profiles, verification events, orgs/memberships, consent grants, model/reference versions, entitlements, audit, deletion requests; RLS + least-privilege app role | Hold patient records in P0; run app as owner/bypass role |
| Cloudflare R2 | Immutable signed model chunks (128–256 MiB) and reference packs; separate from any future private health storage | Hold PHI, public medical objects, sensitive metadata in keys |
| Admin console | Professional verification queue (minimal metadata), model release management, audit controls; separate authorization + MFA | Browse patient records (none server-side in P0) |

Contracts are shared, not forked: `packages/contracts` (Zod schemas/types),
`packages/medical-policy` (policy v1.0.0, red flags, role gates), `packages/prompts`,
`packages/design-system`. Ownership partitions are in `AGENTS.md` at the repo root.

## Offline-first behavior

- Core features work in **airplane mode** once model + reference assets are installed:
  local chat, import, OCR confirmation, explanation, records/timeline, medication
  education from vetted packs, visit preparation, export/delete.
- The app must remain useful **without** a compatible AI device or model download
  (non-AI features; feature-level gating for text/OCR/image/audio/tool calling).
- Network features are explicitly opt-in. There is **no silent substitution** of
  remote inference when the local model is absent, unsupported, revoked, or failing —
  the user gets a clear state (`unsupported / absent / downloading / verifying /
  ready / loading / running / suspended / error`) and a safe non-AI path.
- Device admission is empirical: OS/runtime support, physical-device allowlist,
  actual available memory, GPU compatibility, disk space, warm/cold smoke test.
  Google reports ~4–5 GB active RAM and recommends 12 GB+ total for full apps
  (PRD §4, ref [1]); 12 GB is not a guarantee. 8–11 GB is experimental; below that,
  non-AI features. Proposed OS floors iOS 18+ / Android 13+, subject to the stricter
  of SDK/runtime/store minimums. No simulator-only performance claims.
- Signed safety revocation is enforced when connectivity returns; offline risk policy
  is defined in [runbooks/revocation.md](../runbooks/revocation.md).

## Data residency — P0 is local

| Data | P0 location | Leaves device when |
|---|---|---|
| Patient records, documents, observations, notes, conversations | SQLCipher vault + encrypted file vault on device only | Only via explicit user-reviewed export/share; connected sharing/sync is P1 after governance approval |
| Model weights (4.69 GB LiteRT-LM checkpoint) | Private app storage, excluded from device backups | Downloaded from R2 after consent + storage check; removable independently of records |
| Reference packs | On device, signed, versioned, expiry-dated | Downloaded/updated via signed manifest |
| Account/verification metadata (clinician/admin) | Neon (proposed) via API, if user signs in | Opt-in sign-in; guest mode needs no account |
| Audit events | Local audit log; server audit for connected actions | Connected actions only; no PHI in either |
| Crash/analytics | Privacy-safe only | Never prompt/report payloads; see [threat model](../privacy/threat-model.md) |

Patient records stay local for P0. Any connected-data architecture (sync, sharing,
FHIR, booking) needs separate approval, vendor contract/DPA and residency review
before regulated data is uploaded (PRD §6). Hosting region for Neon/R2/API is an
open decision tied to launch country — see the
[decisions log](../cost/cost-model.md#prd-9-decisions-log).

## Related

[Data flow](data-flow.md) · [ADR-0001 Neon vs D1](../adr/0001-neon-vs-d1.md) ·
[ADR-0002 Expo native bridge](../adr/0002-expo-native-bridge.md) ·
[ADR-0003 SQLCipher vault](../adr/0003-sqlcipher-vault.md) ·
[Threat model](../privacy/threat-model.md)
