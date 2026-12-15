# ADR-0002: Expo development builds with a native Swift/Kotlin bridge

- **Status:** Proposed — pending native proof-of-concept on real devices
- **Date:** 2026-12-15 (per PRD v2.0)
- **Deciders:** Mobile engineering, product

## Context

MedGemma 2 E4B runs on device via LiteRT-LM ≥ 0.20.1 (Swift `LiteRTLM` via SPM;
Android `com.google.ai.edge.litertlm:litertlm-android`). The app is a TypeScript
monorepo; Expo SDK 58 is the candidate (React Native 0.88, React 19.3.0, Node
≥ 22.13.x), with exact patches frozen after the native spike. No Ollama, Python, or
external model API on the phone. Expo Go cannot host this native code.

## Decision

Use **Expo development builds** (`expo-dev-client`) with **local Expo modules**
(Swift/Kotlin) for model execution and platform services: `modules/medgemma`,
`secure-vault`, `document-processing`, `model-download`. Application code talks to the
typed `MedicalEngine` contract in `packages/contracts` (`probe/install/load/
createSession/generate/cancel/closeSession/unload/remove` + native events), which is
an application contract, not a vendor API.

Implementation rules: reproduce vendor samples on each real device first; prove SPM
target linkage on EAS — if CocoaPods/SPM mixed linkage fails, keep explicit native
projects with a tested framework wrapper, not a JS workaround. Native edits are
reproducible via config plugins or committed `ios/`/`android/` with explicit
ownership; never combine uncontrolled prebuild regeneration with manual edits. Pin
versions (lockfiles, `Package.resolved`, Gradle dependency locks, SBOM); no canary
SDK, dynamic Gradle, or floating SPM versions in production.

## Consequences

- Positive: one TypeScript codebase for patient/doctor/shared flows; native code owns
  engine, serialized requests, cleanup, and file handles; sandbox paths instead of
  multi-MB base64; batched streaming callbacks avoid main-thread jank.
- Negative: EAS cloud builds cannot replace real-device evaluation; iOS work needs
  macOS/Xcode and a physical device; GPU/TPU paths each need validation (CPU fallback
  must pass the same tests or be disabled; Pixel TPU needs its own compiled package).
- OTA updates only for compatible reviewed JS/assets, signed and runtime-gated;
  native/runtime changes require a new binary and store review.
- Revisit trigger: SPM linkage failure, SDK 58 template/package unavailability, or
  device-matrix results that force a different runtime floor.

Refs: PRD §§2–4, 7–8, 10 [1][3][4][5][6][15].
