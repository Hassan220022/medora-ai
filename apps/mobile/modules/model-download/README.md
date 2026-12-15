# medora-model-download

Signed-manifest model download and lifecycle for Medora AI (PRD §2, §4, §5).
Downloads the ~4.69 GB MedGemma checkpoint as immutable chunks, verifies every
byte, installs atomically, and supports update, rollback, removal, and signed
revocation — fully offline-capable once installed. No PHI crosses this module:
manifests, byte counts, and model IDs only. Chunk URLs are never logged.

**Status: the embedded release key is a placeholder and verification fails
closed.** No manifest verifies and no download starts until the real Ed25519
public key is embedded (see "Release key"). This is deliberate.

## Layout

```
src/types.ts        Manifest / options / state / record types (mirror @medora/contracts)
src/manifest.ts     Pure validation, canonicalization, signature-verification interface
src/planner.ts      Pure storage / resume / rollback / revocation-freshness planning
src/index.ts        JS bridge: consent + license gates, verify, storage check, native call
ios/                Swift: background URLSession, CryptoKit SHA-256 + Ed25519
android/            Kotlin: WorkManager foreground worker, OkHttp, JCA Ed25519
```

## Trust chain

1. Release tooling builds a `ModelManifest` (contracts schema): modelId,
   revision, runtime floor (≥ 0.20.1), exact `downloadBytes`, whole-file
   SHA-256, per-chunk `{index, bytes, sha256, url}`, license notice, policy
   version, supported features, `signedAt`, `revoked`.
2. It signs `canonicalizeManifestForSigning(manifest)` — deterministic JSON
   (sorted keys, chunks by index, features sorted, hashes lowercased,
   `signature` excluded) — with the Ed25519 release **private** key, which
   lives only in release signing infrastructure. Never in this repo, never in
   the app binary, and no Hugging Face token is ever shipped (PRD §4).
3. The app verifies structure in TS (`validateManifest`: contiguous chunk
   indexes, chunk bytes sum to `downloadBytes`, hex-64 hashes, https URLs
   without embedded credentials, semver runtime floor, feature support,
   revocation flag), then the Ed25519 signature in native against the
   embedded release **public** key. Native additionally binds the signed
   payload to the manifest it acts on (IDs, byte counts, every chunk hash and
   URL), so a signature cannot be replayed onto different bytes.
4. Download requires explicit user consent (after showing size) and license
   acceptance, then a storage reservation check. Nothing downloads silently.

## Chunking and hosting

Cloudflare R2's CDN-cacheable object limit is 512 MB, so the model is split
into immutable **128–256 MiB chunks** (≈19–38 chunks for 4.69 GB), each with
its own SHA-256 and URL. Chunk objects are never mutated in place; a new
revision gets new URLs. Validation warns above 256 MiB. Signed URLs are
allowed but must contain no PHI, user identifier, or embedded credentials.

## Lifecycle

```
                 consent + license + storage check
  absent ─────────────────────────────────────────► downloading
    ▲                                                  │  ▲   │
    │                                       pause /    │  │   │ network loss,
    │                                       cancel     ▼  │   │ restart, disk full
    │                                                paused ┘   │ (verified chunks kept)
    │                                                  │
    │                              all chunks verified ▼
    │                                                verifying ──hash mismatch──► error
    │                                                  │ whole-file SHA-256 ok
    │                                                  ▼
    │                                               installing (fsync + atomic rename)
    │                                                  │
    │                                                  ▼
    └──────────── removeModel ────────────────────── ready (active)
                                                       │  ▲
                              update (old kept) ───────┘  │ rollback to retained,
                              signed revocation ──► revoked (weights deleted,
                                                            tombstone kept, approved
                                                            rollback promoted)
```

States surfaced to JS (`DownloadState`): `idle`, `checking_storage`,
`downloading`, `paused` (reason: `user` | `network_unavailable` |
`wifi_required` | `low_storage` | `app_restarted`), `verifying`,
`installing`, `ready`, `cancelled`, `error` (stable `EngineErrorCode` +
`retryable`). Progress events are `downloadProgress {modelId, receivedBytes,
totalBytes}` — the contracts `EngineEvent` shape — throttled to ~4/second.

### Transfer semantics

- **iOS:** background `URLSession` (launch events handled via
  `ModelDownloadAppDelegateSubscriber`). One chunk at a time; each chunk
  downloads to a temp file, SHA-256 is verified, then bytes are written into
  the staging file at the manifest offset via `FileHandle` and fsynced
  **before** the verified-chunk bitmap is persisted. Pause uses
  `cancel(byProducingResumeData:)`; restart/network loss resumes from
  verified chunks. `allowsCellularAccess`/`allowsExpensiveNetworkAccess`
  follow `requireWifi`/`allowMetered`; `waitsForConnectivity` is on.
- **Android:** WorkManager `CoroutineWorker` as foreground `dataSync` work
  with a progress notification (user-visible, survives process death).
  Constraints: `UNMETERED` when `requireWifi` or metered is disallowed, else
  `CONNECTED`; `requiresStorageNotLow`; exponential backoff for transient
  network failures. Chunks stream via OkHttp directly into the staging file
  at their offset (fsync every 8 MiB and at chunk end), with byte-range
  resume inside a chunk (`Range` + `If-Range` ETag; 206 append, 200 restart
  chunk, 416 verify-or-reset).
- **ETag/revision changes:** chunk objects are immutable. ETags are persisted
  per chunk; a changed ETag discards staging + bitmap and restarts once from
  the re-verified manifest — a second change is `integrity_failure`. A staged
  download whose manifest hash/revision no longer matches is discarded.
- **Cancellation vs discard:** `cancelDownload` stops the transfer but keeps
  staging for resume; `discardDownload` reclaims the space. The installed
  model is untouched by both.
- **Disk full:** free space is checked before starting and before every
  chunk; `ENOSPC` mid-write pauses with `low_storage`, verified chunks kept.
- **Install:** whole-file SHA-256 over the staging file, fsync, atomic rename
  (`replaceItemAt` / `Files.move(ATOMIC_MOVE)`) into
  `models/<modelId>/<revision>/model.bin`, directory fsync. A crash at any
  point leaves either the old model or the new one — never a torn file.

### Storage

Private app storage only: iOS Application Support with
`isExcludedFromBackup` + `completeUntilFirstUserAuthentication`; Android
`noBackupFilesDir` (excluded from Auto Backup / device transfer by
construction). Updates reserve **old + new + temp**: the old revision stays
installed (usable, and the rollback target) until the new one verifies, so
peak footprint is ≈ 2 × 4.69 GB + overhead (≈10 GB). `planStorage` computes
both the free-space requirement (new + overhead) and the peak footprint to
show the user; inadequate storage blocks the update with `low_storage` and an
exact shortfall. Only one rollback revision is retained.

### Rollback and removal

Rollback is allowed **only to a still-approved version**: retained previous
revision, not revoked, whole-file hash re-verified at rollback time, runtime
floor satisfied (`planner.evaluateRollback` mirrors the native rules).
`removeModel` deletes all revisions + staging independently of medical
records, which live in the separate encrypted vault and are never touched by
this module.

## Revocation and offline policy

A manifest with `revoked: true` is a signed safety revocation. When the app
is online and fetches registry state, it calls `checkRevocation(manifest)`:
the signature is verified, the check time is stamped, and if the installed
revision is revoked its weights are **deleted immediately**, a tombstone
record is kept, any staged download of that revision is discarded, and an
approved rollback revision is promoted if one exists.

Offline, the installed approved model keeps working — bricking a medical app
for lack of connectivity is its own hazard (PRD §4: "keep existing approved
model usable offline"). Staleness escalates instead
(`planner.evaluateRevocationFreshness`):

| Last successful check | Behavior |
| --- | --- |
| ≤ 30 days | Normal. |
| 31–90 days | "Connect to verify model status" notice. |
| > 90 days / never | Notice + new downloads/updates blocked until a check succeeds; existing model remains usable. |

## Release key

The Ed25519 release public key is embedded in exactly two places, which must
match: `ManifestVerifier.swift` (`embeddedReleasePublicKeyBase64`) and
`ManifestVerifier.kt` (`EMBEDDED_RELEASE_PUBLIC_KEY_BASE64`). The TS constant
in `src/manifest.ts` mirrors its status for tests/tooling. All three
currently hold `REPLACE_BEFORE_RELEASE:…` and **fail closed on every build
type** — there is no debug bypass. For development, generate a local keypair,
embed the public half in a local build, and sign test manifests with the
private half; never commit either.

**Embedding the production key:** generate the keypair in release signing
infrastructure (HSM/KMS-backed where possible), paste the base64 raw 32-byte
public key into both native verifiers in one commit, and confirm
`getReleaseKeyStatus()` reports `isPlaceholder: false` with matching
`fingerprintSha256` on both platforms before release.

**Rotation:** ship an app update embedding the new public key while the old
key still signs manifests; once the updated app is the minimum supported
version, switch signing to the new private key. Because verification is
single-key, manifests signed by the new key will not verify on old app
versions — that is the intended forcing function, and it is also the
emergency path if a private key is ever compromised (rotate + revoke
affected revisions in the same release). A future multi-key verifier
(key-id in manifest) is the cleaner long-term design; it requires a contracts
change and is out of scope here.

## Integration notes

- Expo local module: add `apps/mobile/modules/model-download` to the app's
  autolinking paths (Team A / orchestrator owns app config). Requires a
  development build — not available in Expo Go or web; the bridge throws
  `runtime_failure` there.
- Android: the module manifest declares `FOREGROUND_SERVICE_DATA_SYNC` and
  the WorkManager foreground service type. The app must runtime-request
  `POST_NOTIFICATIONS` (Android 13+) before starting a download so the
  transfer notification is visible. minSdk 33 (PRD Android 13+ floor; also
  first release with JCA Ed25519).
- iOS: deployment target 18.0 (PRD baseline). Background session identifier
  `ai.medora.model-download.background`.
- Pinned native deps: WorkManager 2.10.0, OkHttp 4.12.0, coroutines 1.9.0,
  core-ktx 1.15.0. No floating versions.
- Weights distribution still requires HAI-DEF redistribution verification
  (PRD §4) — this module enforces the license notice + acceptance gate but
  cannot grant distribution rights.

## Tests

`pnpm --filter medora-model-download test` (vitest) covers manifest
validation, canonicalization determinism, storage planning (including the
~10 GB update reserve), resume planning, rollback rules, and revocation
freshness. Native code needs device verification: background transfer across
app termination/reboot, disk-full, metered-network constraints, and
revocation promotion are not provable in unit tests or simulators.
