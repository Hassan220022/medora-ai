# medgemma — Medora on-device MedGemma engine (Expo native module)

Implements the `MedicalEngine` contract from `packages/contracts` exactly:
`probe / install / load / createSession / generate / cancel / closeSession /
unload / remove`, the `EngineState` lifecycle, typed `EngineErrorCode`s, and
the `EngineEvent` union (`downloadProgress`, `engineState`, `tokenBatch`,
`inferenceComplete`, `inferenceError`, `thermalWarning`, `memoryWarning`).

Model: **MedGemma 2 E4B** `.litertlm` (~4.69 GB), **LiteRT-LM >= 0.20.1**
(pinned exactly: Android `com.google.ai.edge.litertlm:litertlm-android:0.20.1`,
iOS LiteRTLM SPM `exactVersion 0.20.1`). Active RAM ~4–5 GB; 12 GB+ total
recommended, 8–11 GB experimental, below that non-AI features only.
Floors: iOS 18+, Android 13+ (API 33). Context 4096 constrained / 8192
standard. Audio input is 16 kHz mono 16-bit PCM WAV (bounded clips).
Tool calling requires `thinkingEnabled` and registered allowlisted tool
definitions. **No cloud fallback. No PHI in logs. No base64 media across
the bridge. Thinking traces never leave native code.**

## Layout

```
src/            TypeScript bridge (validation, state machine, serialized
                generate queue, stale-event guards) + Jest tests
ios/            Swift: MedgemmaModule (Expo definition), EngineActor
                (serialized actor), LiteRTLMAdapter (ALL vendor calls),
                DeviceProbe, ModelStore, Medgemma.podspec (SPM pin)
android/        Kotlin mirror: MedgemmaModule, EngineManager (Mutex +
                coroutines), LiteRtLmAdapter (ALL vendor calls),
                DeviceProbe, ModelStore, build.gradle (exact pin)
```

`src/types.ts` is a structural mirror of the contracts package (no runtime
import, so the local module stays self-contained). The app layer should add
a compile-time assignability check against `@medora/contracts` so drift
fails typecheck. Do not fork contracts here.

## Install boundary (read this before wiring downloads)

`install(modelId)` in this module **verifies** an already-downloaded asset;
it does not download. The chunked, resumable, signed-manifest download
lives in the sibling **model-download module** (Team B), which owns:

- fetching/verifying the signed manifest and license acceptance UX;
- chunked download (128–256 MiB chunks / byte-range resume), storage
  pre-check (old + new + temp for updates), Wi-Fi preference, cancellation;
- writing the model file **and** its metadata JSON, then calling
  `install(modelId)` here to verify + transition to `ready`;
- emitting `downloadProgress` during transfer (same event contract).

Expected on-disk layout written by the download module:

| Platform | Model file | Metadata |
|---|---|---|
| iOS | `Application Support/medora/models/<modelId>.litertlm` (excluded from backup) | `<modelId>.json` beside it |
| Android | `filesDir/models/<modelId>.litertlm` (backup-excluded via plugin rules) | `<modelId>.json` beside it |

The sibling model-download module as built writes its own layout —
iOS `Application Support/MedoraModelDownload/models/<modelId>/<revision>/model.bin`,
Android `noBackupFilesDir/MedoraModelDownload/models/<modelId>/<revision>/model.bin`,
with `MedoraModelDownload/state/<modelId>.json` (`{active, rollback, revoked}`).
`install()`/`load()` resolve **both** layouts: an `active` sibling record is
verified (size + SHA-256, revoked refused) and implies license acceptance
(the downloader refuses to start without it). Prefer the download module's
own remove API at the app layer; engine `remove()` is the fallback that
deletes weights in either layout.

Metadata JSON (all fields required except `licenseAccepted`, which must be
`true` before use):

```json
{
  "modelId": "medgemma-2-e4b",
  "revision": "<registry revision>",
  "bytes": 4690000000,
  "sha256": "<64 hex chars>",
  "installedAt": "<ISO-8601>",
  "runtimeMinVersion": "0.20.1",
  "policyVersion": "<policy version>",
  "licenseAccepted": true
}
```

`install()` semantics: emits `verifying`, checks presence + exact byte size
+ streaming SHA-256, emits `ready`, returns `InstalledModel`. Absent asset
→ `offline_asset_unavailable`; metadata present but license not accepted →
`license_not_accepted`; size/hash mismatch or file without metadata →
`integrity_failure`. It never fakes an install. `load()` re-verifies before
loading. `remove(modelId)` unloads if needed and deletes file + metadata +
cache, independently of medical records.

## Behaviour guarantees

- **Serialized requests**: JS queues FIFO; native rejects overlap. One
  active generation; `generate()` resolves on acceptance, tokens arrive as
  batched `tokenBatch` events (~50 ms or 16 chars), exactly one terminal
  event (`inferenceComplete` / `inferenceError`) per `requestId`.
- **Stale guards**: events for unknown/finished/cancelled requestIds are
  dropped in JS; native cancel/close of unknown IDs is a no-op.
- **Patient isolation**: sessions bind `patientScope + policyId`; a request
  whose scope differs from its session is rejected in JS and native.
  Call `releaseForPatientChange()` (bridge) / `unload()` on patient
  change and logout; memory warnings unload natively (`suspended`).
- **Thermal**: serious/critical emits `thermalWarning`; critical cancels
  the active request and blocks load/generate with `thermal_limit`.
- **Media**: sandbox file paths only (absolute, inside app-private
  storage, must exist); max 4 images, 1 audio; prompts bounded
  (system ≤ 12000, user ≤ 24000 chars) in JS and native.
- **Probe honesty**: `certifiedProfile` is at most `experimental` from
  probe alone — `certified` requires the device allowlist + smoke test in
  the app layer. TPU is never claimed by probe (needs TPU-compiled model).

## Device-spike verification (required before any performance claim)

No Xcode/Android SDK was available where this was written; nothing here is
device-verified yet. At the spike, on real hardware (PRD §4/§8):

1. Reproduce the vendor LiteRT-LM sample first (Swift SPM + Android
   Kotlin) with the exact 0.20.1 pin; confirm artifact coordinates, SPM
   repo URL/tag spelling, and that the LiteRTLM product links into this
   module on EAS (podspec `spm_dependency` **or** the config-plugin Xcode
   patch — exactly one path active, see `apps/mobile/plugins/README.md`).
2. Diff the vendor API against `ios/LiteRTLMAdapter.swift` and
   `android/.../LiteRtLmAdapter.kt` (the only files allowed to change for
   vendor drift): Engine/Conversation creation, streaming chunk shape,
   thinking-channel key, cancel semantics, close/teardown releasing RAM.
3. Confirm Expo bridge mechanics for the pinned SDK: async
   `AsyncFunction`, Promise rejection codes, `sendEvent` map payloads,
   error-code propagation to JS `mapNativeError`.
4. Measure on each candidate device: cold/warm load time, time to first
   token, tokens/sec, peak RAM (jetsam headroom), thermal behaviour over a
   sustained session, cancellation latency, memory-warning unload, and
   background/foreground recovery. 12 GB is not a guarantee (PRD §4).
5. Verify vision + audio (16 kHz mono PCM) paths and that thinking traces
   are fully stripped; register allowlisted tool definitions only after
   per-device memory/safety validation, then remove the adapter gate.
6. Verify install boundary end-to-end with the download module: absent →
   `offline_asset_unavailable`, corrupt → `integrity_failure`, unlicensed
   → `license_not_accepted`, backup exclusion on both platforms.

## Tests

`src/__tests__/` (Jest): state-machine transitions incl. illegal moves,
error mapping, input-validation bounds, bridge serialization/stale-guard/
cancellation with a fake native module. Run after install:
`pnpm --filter medgemma test` (workspace inclusion is the orchestrator's
call — `pnpm-workspace.yaml` currently covers `apps/*` and `packages/*`).
