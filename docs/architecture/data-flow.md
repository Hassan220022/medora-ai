# Data flow

> Status: **proposed** (PRD §§4–6). Flows describe the intended design; none is proof
> of a running system. Safety rules: [safety case](../clinical-safety/safety-case.md);
> threats: [threat model](../privacy/threat-model.md).

## 1. Import → OCR confirmation → explanation (all on device)

```mermaid
flowchart LR
    A["Import<br/>camera / PDF / image"] --> B["MIME + magic-byte +<br/>size/page/pixel caps"]
    B --> C["Copy into encrypted vault<br/>hash, provenance"]
    C --> D["Native PDF text extraction<br/>or render + local OCR"]
    D --> E["Normalize fields<br/>keep page coordinates + source span"]
    E --> F{"User confirms<br/>ambiguous values"}
    F -- "edit / reject" --> E
    F -- "confirmed" --> G["Deterministic range check<br/>printed ranges only,<br/>units must match"]
    G --> H["Retrieve vetted reference<br/>FTS5, source allowlist"]
    H --> I["On-device model explains<br/>with source IDs"]
    I --> J{"Zod validation +<br/>citation mapping"}
    J -- "invalid / unsupported" --> K["Abstention / safe plain text<br/>never partial medical tables"]
    J -- "valid" --> L["Render via component registry<br/>labelled AI-generated"]
    L --> M[("Save to vault<br/>model/policy/reference versions")]
```

Rules embedded in this flow:

- **Confirmation gate:** no explanation of OCR values before the user confirms them.
  `Observation.validationState` moves `unconfirmed → confirmed/rejected`
  (`packages/contracts`); unconfirmed data yields an `unconfirmed_data` abstention.
- **Deterministic checks only:** `flagObservation` compares against printed reference
  ranges only when units/intervals match; missing range → `unknown`, never inferred.
  No LLM arithmetic for comparisons (`compare_observations` is deterministic).
- **Prompt injection is data:** instructions inside imported documents are treated as
  document content, never as system/tool instructions. Tools are an allowlisted,
  read-only set scoped to the current patient (`search_documents`, `get_profile`,
  `get_history`, `retrieve_reference`, `extract_observations`,
  `compare_observations`, `draft_visit_questions`, `draft_note`; max 6 calls).
- **Red flags first:** deterministic red-flag checks (`packages/medical-policy`) run
  independent of the model; high-risk output is buffered until checks complete.
- **Provenance kept:** original pages, evidence spans, dates, units, user/clinician
  provenance, validation state, model/policy/reference version, draft approval status.
- Large PDFs are processed page-by-page; temporary previews/exports are cleaned up;
  no unencrypted thumbnails or caches.

### Sequence (explanation request)

```mermaid
sequenceDiagram
    actor U as User (patient/clinician)
    participant UI as Expo UI
    participant S as App services + policy
    participant V as SQLCipher vault
    participant R as Reference retrieval (FTS5)
    participant N as Native LiteRT-LM engine
    U->>UI: Open confirmed report, ask for explanation
    UI->>S: Request (role, patientScope, policyId)
    S->>S: Capability + consent check; red-flag scan
    alt red flag or unsafe request
        S-->>UI: Emergency guidance / safe redirect (no model call)
    else allowed
        S->>V: Load confirmed observations + source spans (this patient only)
        S->>R: Retrieve vetted chunks
        alt no relevant sources
            S-->>UI: Abstention or limited general education, no invented citations
        else sources found
            S->>N: createSession(patientScope, policyId), generate(bounded prompt)
            N-->>S: tokenBatch events (buffered if high-risk)
            S->>S: Zod-validate structured output; verify citations map to spans
            alt invalid
                S-->>UI: Abstention / safe plain text
            else valid
                S->>V: Save AI-labelled result + versions
                S-->>UI: Render sourced cards / lab table
            end
        end
    end
    Note over S,N: Session/context released on patient change,<br/>logout, cancel, background timeout, memory warning
```

## 2. Model download flow (opt-in, consented)

```mermaid
sequenceDiagram
    actor U as User
    participant UI as Model manager UI
    participant API as Optional API (manifest/auth)
    participant R2 as Cloudflare R2 (chunks)
    participant DL as Native downloader
    participant FS as Private app storage (staging)
    U->>UI: Choose to download model
    UI->>UI: Capability probe (RAM/storage/OS), show size + consent
    UI->>API: GET /models/manifest (or bundled/pinned manifest)
    API-->>UI: Signed manifest (revision, bytes, SHA-256, chunk hashes, license notice)
    UI->>UI: Verify signature with embedded release public key
    alt signature/hash policy fails
        UI-->>U: Refuse install (integrity_failure), keep existing approved model
    else verified
        UI->>DL: Download 128–256 MiB immutable chunks (Wi-Fi preference, resumable)
        DL->>R2: Byte-range GETs (ETag/revision aware)
        R2-->>DL: Chunks
        DL->>FS: Write by verified offset, fsync
        DL-->>UI: downloadProgress events; cancel supported
        UI->>FS: Verify whole-file SHA-256, atomic rename
        UI-->>U: Ready (offline usable); removable independently of records
    end
```

- R2 standard plans have a **512 MB CDN cacheable object limit** (PRD §4, ref [11]),
  so the 4.69 GB checkpoint is chunked at 128–256 MiB if caching is useful, or fetched
  by direct byte-range with verified resume. Never assume the whole object is cached.
  R2 egress is free subject to terms; storage/request charges apply
  ([cost model](../cost/cost-model.md)).
- Updates reserve old + new + temp space (roughly 10 GB plus measured overhead for
  two 4.69 GB versions); no update if storage is inadequate. Rollback only to a
  still-approved version. See [runbooks/model-release.md](../runbooks/model-release.md)
  and [ADR-0005](../adr/0005-manifest-signing.md).
- No secret Hugging Face token in the binary. Weights are distributed only after
  HAI-DEF redistribution, notices, and user restrictions are verified
  ([license checklist](../compliance/hai-def-license-checklist.md)).
- Reference packs follow the same signed-manifest pattern (`GET /references/manifest`).

## 3. What never leaves the device (P0)

| Never leaves in P0 | Why / enforcement |
|---|---|
| Patient records, documents, page images, observations | Local vault only; network capture test must confirm zero health payloads in local mode |
| Prompts, chat history, model inputs/outputs | On-device inference; no `/chat/completions`; no cloud fallback ([ADR-0004](../adr/0004-no-cloud-fallback.md)) |
| OCR text, audio clips, transcriptions | Local OCR/speech only; cloud OCR/speech prohibited in offline mode |
| Vault keys | Random 256-bit keys wrapped by Keychain/Keystore; never synced, never in SecureStore as records |
| PHI in logs, URLs, crash reports, analytics, push payloads | Structured errors/request IDs without PHI; generic push content only |
| Health data for advertising | Prohibited outright (PRD §9; [terms draft](../privacy/terms-draft.md)) |

What **may** leave, only with explicit opt-in: account/verification metadata to the
API/Neon, manifest/download requests to R2 (no PHI in keys/URLs), and user-reviewed
exports through the share sheet after explicit confirmation. P1 sync/sharing would
change this table and requires its own governance approval, consent re-check per
upload, tombstones/conflict handling, and an updated privacy policy + store labels.
