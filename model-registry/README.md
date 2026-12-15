# Medora AI — Model Registry

Registry for the on-device model artifacts and clinical reference packs that
Medora AI downloads after explicit user consent: signed manifests, chunking
and hosting layout, license gates, and the release / revocation / rollback
runbook. Source of truth: `docs/PRD_v2.md` sections 2, 4, 9, 10 and
`ModelManifestSchema` in `packages/contracts/src/index.ts`.

> **Current state: placeholders only.** No weights are in Git, no weights have
> been downloaded, and no token has been used. Every hash, URL, revision, and
> signature in this directory is a clearly marked placeholder pending
> HAI-DEF redistribution approval and legal review
> (see `licenses/HAI-DEF-NOTICE.md`). Nothing here may be shipped to users
> until the release gates below are met and
> `scripts/validate-manifest.mjs --strict` passes on the real manifest.

## Layout

```
model-registry/
  README.md                                   # this file: purpose + runbook
  manifests/
    model-manifest.schema.json                # JSON Schema 2020-12 mirror of contracts ModelManifestSchema
    medgemma-2-e4b-it.example.json            # EXAMPLE manifest, placeholder hashes/URLs/signature
    reference-pack.schema.json                # JSON Schema 2020-12 for reference packs
  licenses/
    HAI-DEF-NOTICE.md                         # MedGemma license gate summary (not the license text)
    THIRD-PARTY.md                            # third-party license inventory (verify at release)
  reference-packs/
    README.md                                 # reference-pack format + signed update process
    example-pack.example.json                 # synthetic format-test pack, NOT clinical content
  scripts/
    validate-manifest.mjs                     # dependency-free Node validator
    README.md                                 # validator usage
```

Weights, signing keys, certificates, tokens, and real patient data never go
in Git (`AGENTS.md`). This directory holds only schemas, examples, notices,
and tooling; real artifacts live in the R2 model bucket (below).

## Model facts (PRD sections 1, 4)

| Fact | Value |
|---|---|
| Model | MedGemma 2 E4B, instruction-tuned, `.litertlm` mobile checkpoint |
| Download size | ~4.69 GB documented approximate. **Exact byte count is `PLACEHOLDER_TO_MEASURE`** from the approved artifact; `downloadBytes` in a signed manifest must be that exact integer, never the approximate figure. The example manifest uses `4690000000` as an explicit placeholder so chunk arithmetic can be exercised. |
| Runtime | LiteRT-LM `>= 0.20.1` (manifest `runtimeMinVersion`; app refuses to load below the floor). Exact validated release is pinned per build, never floating. |
| Features | `text`, `vision`, `audio`, `tool_calling` — each certified per device profile; listing a feature in the manifest does not certify it on every device. Tool calling requires thinking enabled and its own memory/safety validation. |
| Memory | ~4–5 GB active RAM; 12 GB+ total device RAM recommended for full apps. 8–11 GB devices are experimental; lower-memory devices use non-AI features. 12 GB is not a guarantee — admission also needs OS/runtime support, allowlist, available memory, GPU compatibility, disk, and a warm/cold smoke test. |
| Context | 8192 tokens recommended on standard profiles; 4096 on constrained certified profiles. Budget inputs, output, and thinking tokens inside the window. |
| License gate | HAI-DEF terms + prohibited use policy gate redistribution. See `licenses/HAI-DEF-NOTICE.md`. No secret Hugging Face (or other) token in the binary, ever. |
| Hosting | Cloudflare R2. Egress is free; storage/request and other charges apply, and R2 pricing changes announced for 2027 must be re-confirmed at launch (PRD section 9). |

## Manifest contract

`manifests/model-manifest.schema.json` mirrors `ModelManifestSchema` in
`packages/contracts` field for field (`modelId`, `revision`,
`runtimeMinVersion`, `downloadBytes`, `sha256`, `chunks[]` of
`{index, bytes, sha256, url}`, `licenseNotice`, `policyVersion`,
`supportedFeatures`, `signedAt`, `signature`, `revoked` defaulting to
`false`), tightened with `additionalProperties: false` and canonical
patterns (semver runtime floor, 64-hex hashes, HTTPS chunk URLs). Rules JSON
Schema cannot express — chunk bytes summing exactly to `downloadBytes`,
contiguous chunk indexes from 0, the 128–256 MiB chunk band, placeholder
detection — are enforced by `scripts/validate-manifest.mjs`.

Known contract gaps for the orchestrator (do not fork locally):

- PRD section 4 says the manifest contains **hardware variants**; the
  contracts schema has no such field. One manifest per variant (distinct
  `modelId`/`revision`) works today; add a variant field to contracts if a
  single manifest must describe several.
- The contracts schema has no `signatureAlgorithm` / `keyId` field. The
  signing scheme below fixes one algorithm; key rotation then requires an
  app update shipping the new embedded public key (dual-key overlap below).
  Add `keyId` to contracts before first real signing if rotation without an
  app release is required.

### Signing

- The release **public key is embedded in the app**; the private key lives
  only in the approved secret manager / signing environment, never in Git,
  CI logs, or the model bucket.
- Proposed scheme (to be frozen with the native verifier before first real
  signing): Ed25519 over the canonical manifest — UTF-8 JSON with object
  keys sorted recursively, no insignificant whitespace, and the `signature`
  field omitted. `signature` carries the base64url-encoded signature.
- The app verifies, in order: signature against the embedded key →
  `revoked` is false → `runtimeMinVersion` satisfied → per-chunk SHA-256 as
  chunks land → whole-file SHA-256 and exact `downloadBytes` after
  reassembly → atomic rename from staging into private app storage
  (excluded from device backups). Any failure is `integrity_failure`;
  the partial/staging file is never loaded.
- `signedAt` is informational (audit/ordering); trust comes from the
  signature, not the timestamp or the transport.

## Chunking plan

R2 standard plans have a **512 MB CDN cacheable-object limit** (PRD
section 4), so the ~4.69 GB file is never published or cached as one
object. It is split into **immutable 128–256 MiB chunks**; this registry
standardizes on **192 MiB** chunks.

Math, using the placeholder `downloadBytes = 4,690,000,000` (recompute with
the exact measured count at signing time — the method does not change):

- Chunk size: 192 MiB = 192 × 1024 × 1024 = **201,326,592 bytes**
- Full chunks: floor(4,690,000,000 / 201,326,592) = **23**
  → 23 × 201,326,592 = 4,630,511,616 bytes
- Tail chunk: 4,690,000,000 − 4,630,511,616 = **59,488,384 bytes** (~56.7 MiB)
- **Total: 24 chunks** (indexes 0–22 full-size, index 23 the tail), summing
  exactly to `downloadBytes`. The example manifest is generated this way.

Rules:

- Chunks are byte ranges of the single `.litertlm` file in index order;
  reassembly is concatenation, verified against the whole-file SHA-256.
- A published chunk is immutable. Changed weights = new `revision` = new
  chunk set and new manifest. Never overwrite a chunk or manifest in place.
- Download writes directly to the staging file at verified offsets (no
  extra full copy), supports restart/resume, network loss, cancellation,
  Wi-Fi preference, and disk-full recovery; each chunk's SHA-256 is checked
  before its bytes are trusted, so resume only re-fetches missing/bad
  chunks. Direct R2 byte-range download with verified resume is the
  fallback if CDN caching of chunks proves unhelpful.
- Every non-tail chunk must stay inside 128–256 MiB (validator warns below
  128 MiB, errors above 256 MiB). If the exact measured size changes the
  chunk count, regenerate the manifest; do not hand-edit chunk bytes.

## R2 layout and cache rules

One dedicated model bucket, separate from any approved private health
storage. **No PHI anywhere in keys, object metadata, or URLs** — no user
IDs, patient scopes, device IDs, or tokens. Keys are content-addressed by
revision (and chunk hash) so they are safe to cache and audit:

```
models/<modelId>/<revision>/manifest.json
models/<modelId>/<revision>/chunks/000000-<chunkSha256>.bin
models/<modelId>/<revision>/chunks/000001-<chunkSha256>.bin
...
models/<modelId>/channels/stable.json          # signed pointer to current approved revision
models/<modelId>/channels/stable.manifest.json # copy of that revision's signed manifest
reference-packs/<packId>/<version>/pack.json
reference-packs/<packId>/channels/stable.json
licenses/<modelId>/<revision>/NOTICE.txt       # notices shipped with that revision
```

Example (placeholder revision): 
`models/medgemma-2-e4b-it/PLACEHOLDER-REVISION/chunks/000000-<sha256>.bin`.

Cache rules:

| Object | Cache-Control | Why |
|---|---|---|
| Chunks (`.../chunks/*.bin`) | `public, max-age=31536000, immutable` **only if** public redistribution is approved; otherwise serve via short-lived authorized URLs with `private, no-store` | Content-addressed and immutable, so long caching is safe once distribution rights allow it. Until HAI-DEF redistribution is verified, default to authorized download — do not make weights public by accident. |
| Revision manifest | `public, max-age=300, must-revalidate` (or `private` if gated) | Immutable per revision, but clients should notice corrections/revocations promptly. Signature verification makes a stale cached copy detectable, not trustworthy. |
| Channel pointer (`channels/stable.json`) | `no-cache` / `max-age=60, must-revalidate` | This is the release/revocation lever; it must move fast. The pointer itself is signed, or it references a signed manifest whose hash the app checks. |
| Reference packs | Same pattern as manifests/channels | Signed, versioned, expiring; see `reference-packs/README.md`. |

Chunk URLs in a signed manifest must match the keys above. No long-lived
secrets in URLs; if authorized download is required, the API mints
short-lived signed URLs per session and the manifest keeps canonical
(unsigned) URLs — the app must not persist signed URLs.

## Update storage reserve

An update keeps the old approved model usable until the new one is verified,
so reserve space for **old + new + temp** before starting (PRD section 4):

- First install: free space ≥ `downloadBytes` + staging overhead
  (filesystem slack, manifest, logs). Refuse with `low_storage` below that.
- Update: free space ≥ new `downloadBytes` + temp overhead, **while the old
  model stays installed**. With two ~4.69 GB versions that is roughly
  **10 GB plus measured overhead** (2 × 4,690,000,000 = 9,380,000,000 bytes
  ≈ 8.74 GiB of weights alone, before overhead). No update if storage is
  inadequate; never delete the working model to make room for an unverified
  one.
- Writing chunks at verified offsets avoids a second full temp copy, but
  the reserve must still cover the full new file plus overhead; measure
  actual overhead on device and record it here at first real release.
- Removing the model is independent of medical records; uninstall/delete
  flows must not touch the local vault.

## Release runbook

Preconditions (all hard gates; stop if any is unmet):

1. HAI-DEF redistribution verified in writing, notices and user
   restrictions implemented, legal review complete
   (`licenses/HAI-DEF-NOTICE.md`). Intended-use and clinical validation for
   the release scope complete.
2. Exact artifact in hand through an approved channel; no token embedded in
   app, scripts, or CI artifacts.
3. LiteRT-LM exact version pinned and validated on the certified device
   list for every feature the manifest will claim.
4. `licenses/THIRD-PARTY.md` inventory verified against the actual build.

Steps:

1. Measure the artifact: exact `downloadBytes`, whole-file SHA-256.
   Replace every placeholder; an approximate size must never be signed.
2. Split into 192 MiB chunks (math above); compute per-chunk SHA-256;
   upload chunks to their immutable R2 keys; verify uploaded object sizes
   and hashes against the manifest values.
3. Author the manifest (new `revision`, `runtimeMinVersion`,
   `policyVersion` it was validated against, `supportedFeatures` actually
   certified, `licenseNotice`, `revoked: false`).
4. Validate: `node scripts/validate-manifest.mjs --strict <manifest>`
   must pass with zero errors and zero placeholder findings. Also validate
   against `manifests/model-manifest.schema.json` in CI.
5. Sign the canonical manifest with the release private key in the signing
   environment; record signer, time, and manifest hash in the release log.
6. Publish the signed manifest to its revision key, then move
   `channels/stable.json` to it. Stage the rollout; keep the previous
   approved revision published for rollback.
7. Smoke-test the real download path on certified devices: fresh install,
   interrupted/resumed download, hash-failure rejection, low-storage
   refusal, airplane-mode use after install, update with old model present.
8. Publish SBOM, model hash, app git revision, native build versions, and
   evaluation report for the release (PRD section 8).

## Revocation runbook

Trigger: safety defect, license withdrawal, compromised artifact/key, or
clinical-owner stop decision.

1. Publish a newly signed manifest for the affected `revision` with
   `revoked: true` (same chunks/hashes; only `revoked`, `signedAt`,
   `signature` change) and move `channels/stable.json` to the last
   still-approved revision, or to a signed "no approved model" state if
   none exists.
2. Optionally remove/disable chunk objects at the CDN/R2 layer to stop new
   downloads immediately; keep an audit copy offline. Do not rely on this
   alone — cached chunks and installed copies are governed by the signed
   revocation.
3. App behavior on seeing a signed revocation (when connectivity returns):
   refuse new installs of that revision, disable inference with an
   installed copy, offer removal, and keep non-AI features and records
   fully usable. Surface a plain-language notice; log no PHI.
4. Offline risk policy: an offline device cannot see revocation. The
   existing approved model stays usable offline until the device next
   checks the channel — this residual risk, and any maximum offline grace
   period, is a clinical/product decision to record here before launch.
   Do not promise instant remote disable.
5. If the signing key itself is compromised: ship an app update embedding
   the new public key (dual-key overlap during transition), re-sign
   channel/manifests, and treat manifests signed only by the old key as
   revoked. Key compromise is also a security incident — follow the
   incident process, not just this runbook.

## Rollback runbook

- Rollback = move `channels/stable.json` back to a **still-approved**
  earlier revision and let clients update/downgrade through the normal
  verified download path. Rollback to a revoked revision is prohibited.
- Keep at least the previous approved revision's chunks and manifest
  published until the new revision clears its staged rollout.
- A device that already installed the newer revision keeps it until it
  checks the channel; if the newer revision is unsafe, revoke it (above)
  rather than relying on rollback alone.
- Record reason, approver, and affected revisions in the release log;
  re-run device smoke tests on the rolled-back revision.

## Validator

```bash
node model-registry/scripts/validate-manifest.mjs \
  model-registry/manifests/medgemma-2-e4b-it.example.json \
  model-registry/reference-packs/example-pack.example.json
# Example files pass with PLACEHOLDER findings (exit 0).

node model-registry/scripts/validate-manifest.mjs --strict <real-manifest.json>
# Required for any real release: placeholders become errors (exit 1).
```

See `scripts/README.md`. The validator checks structure, chunk sum/index
contiguity, hash patterns, HTTPS URLs, runtime semver floor, and
placeholders. It does **not** verify signatures, hashes against real
weights, or license approval.

## Blockers before first real release

- HAI-DEF redistribution approval + legal review (hard gate, see
  `licenses/HAI-DEF-NOTICE.md`).
- Exact artifact byte count and hashes (`PLACEHOLDER_TO_MEASURE` today).
- Signing scheme frozen with the native verifier; release key generated in
  the secret manager; public key embedded in the app.
- Contracts decision on hardware variants and `keyId` (above).
- Certified device list and per-feature validation on real hardware
  (simulator checks never prove MedGemma performance).
- R2 bucket, channel, and cache configuration provisioned; public vs
  authorized download decided by the license outcome.
- Clinical owner, reviewed reference packs, and expiry process
  (`reference-packs/README.md`).
