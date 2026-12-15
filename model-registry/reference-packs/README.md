# Reference Packs

Clinically reviewed, versioned, signed reference content that grounds
Medora AI's explanations and medication education (PRD sections 4–5).
Retrieval starts with FTS5 lexical search over pack chunks; citations in
structured AI output must map to retrieved chunk source spans. If no
relevant, in-date source exists, the app abstains or gives limited general
education without invented citations.

> **Current state: format only.** `example-pack.example.json` is synthetic
> placeholder text, clearly not clinical content, with no clinical owner,
> no clinical review, and `redistributionAllowed: false`. No real pack may
> ship until it has a named clinical owner, completed review, cleared
> rights, and a real signature.

## Pack format

Schema: `../manifests/reference-pack.schema.json` (JSON Schema 2020-12,
`additionalProperties: false`). A pack is a single signed JSON document:

| Field | Meaning |
|---|---|
| `packId` | Stable identifier, e.g. `eg-medication-education`. No PHI. |
| `version` | Semver content version. Any content change is a new version; published versions are immutable. |
| `jurisdiction` | ISO 3166-1 alpha-2 (optionally subdivided), e.g. `EG`. Content is reviewed for that jurisdiction; reusing a pack elsewhere requires re-review. |
| `language` | BCP 47 tag, e.g. `en`, `ar-EG`. Arabic packs stay gated behind OCR/translation/clinical evaluation. |
| `clinicalOwner` | `{name, role, organization?}` — the named accountable clinical owner. Placeholder owners never ship. |
| `review` | `{reviewedAt, expiresAt, reviewer?, nextReviewDue?}` — review and hard expiry timestamps (RFC 3339). |
| `rights` | `{license, source, redistributionAllowed, attribution?}` — rights basis for the source material. Packs without redistribution rights are never published to the model bucket. |
| `chunks[]` | Retrievable units: `{chunkId, title?, text, sha256, sourceSpan}`. `sha256` is over the UTF-8 chunk text. `sourceSpan` is `{sourceId, locator, startOffset?, endOffset?}` so every citation can be verified against the exact retrieved span. |
| `signedAt`, `signature` | Same signing scheme as model manifests (canonical JSON, embedded release public key — see `../README.md`). |
| `revoked` | Default `false`. A revoked pack must not ground answers once the device sees the signed revocation. |

Chunk authoring rules:

- One chunk = one citable claim area, self-contained enough to verify a
  citation without neighbouring chunks. Keep chunks bounded (schema caps
  text at 20,000 chars; author far below that).
- `chunkId` is stable within the pack version and is what structured AI
  output cites as a `sourceId`. Never reuse a `chunkId` for different
  text within a version; changed text means a new pack version.
- Source spans point at the authoritative source (guideline section,
  formulary entry, patient-education document), not at the pack itself.
- No PHI, no patient-specific content, no dosing instructions beyond what
  the clinical owner has approved for patient/clinician education within
  the product's intended use (no prescribing or dosing changes).

## On-device indexing (FTS5)

- On install/update, after signature and per-chunk hash verification, the
  app indexes chunk `text` (and `title`) into an FTS5 table inside the
  encrypted local vault (SQLCipher), keyed by `packId`, `version`, and
  `chunkId`. Build-test that FTS5 is present in the shipped SQLite build
  (PRD section 3).
- Retrieval is scoped: only packs matching the user's jurisdiction,
  language, and role, and only versions that are signed, unrevoked, and
  unexpired, are searchable. Cross-patient leakage rules still apply to
  how retrieved text is combined with patient context.
- Embeddings (e.g. EmbeddingGemma 2) are a later option only after
  measuring incremental RAM and improving retrieval on a clinical
  evaluation set; FTS5 is the P0 baseline.
- Index rebuild is atomic per pack version: build the new index, verify
  chunk count/hashes, then swap. A failed update leaves the previous
  approved pack searchable until its expiry.

## Expiry and abstention

- `review.expiresAt` is a hard expiry. After that instant — including
  offline, where the device clock is the only signal — the pack must not
  ground answers. The app falls back to abstention or limited general
  education without citations, and prompts to update when connectivity
  returns.
- Plan re-review before expiry: `nextReviewDue` should precede
  `expiresAt` by enough margin to review, sign, publish, and roll out a
  successor version. An expired pack with no successor is a content
  outage, not a reason to extend expiry silently — extending requires
  re-review and a new signed version.
- Revocation works like model revocation: publish a newly signed pack
  (or channel state) with `revoked: true`, move the channel pointer, and
  the app stops using it on next check. Offline residual risk follows the
  same recorded policy as model revocation.

## Signed update process

1. Clinical owner drafts/updates chunks from rights-cleared sources;
   record source, license, and attribution per pack.
2. Independent clinical review for the stated jurisdiction/language/role;
   set `reviewedAt`, `expiresAt`, `nextReviewDue`, reviewer.
3. Bump `version`; recompute every chunk `sha256`; keep `chunkId`s stable
   for unchanged chunks.
4. Validate: `node ../scripts/validate-manifest.mjs --strict <pack.json>`
   (the validator auto-detects packs) plus schema validation in CI.
   `--strict` fails on placeholder owner/signature/synthetic text.
5. Sign with the release key; publish to
   `reference-packs/<packId>/<version>/pack.json` in R2 (no PHI in keys),
   then move `reference-packs/<packId>/channels/stable.json`.
   Cache rules mirror manifests: versioned pack short-cache/revalidate,
   channel pointer `no-cache`/`max-age=60`.
6. Stage rollout; monitor abstention rate and citation-faithfulness
   evaluation; keep the previous approved version published for rollback
   until the new version clears rollout. Rollback to an expired or
   revoked version is prohibited.
7. Record pack version, reviewer, expiry, and evaluation result in the
   release log alongside model/policy versions, so any AI output can be
   traced to the exact model, policy, and reference versions that
   produced it.

## Example pack

`example-pack.example.json` exercises the format end to end (one synthetic
chunk, real SHA-256 of its synthetic text, placeholder owner/signature,
short expiry, redistribution not allowed). It validates against the
schema and passes the validator with placeholder findings; it must fail
`--strict` and must never be published to R2 or bundled as clinical
content.
