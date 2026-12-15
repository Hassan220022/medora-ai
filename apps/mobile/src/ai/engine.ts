/**
 * Typed wrapper over Team B's native MedGemma Expo module, via its own
 * TypeScript bridge (`apps/mobile/modules/medgemma/src`).
 *
 * Actual bridge contract (confirmed against the module source):
 * - Native module name is `Medgemma` (`NATIVE_MODULE_NAME`). There is no
 *   `MedoraMedGemma` module and no single `onEngineEvent` event.
 * - Native code emits one event per type — `downloadProgress`,
 *   `engineState`, `tokenBatch`, `inferenceComplete`, `inferenceError`,
 *   `thermalWarning`, `memoryWarning` — each with a payload that carries
 *   the event's fields but NO `type` field. The bridge class
 *   (`MedgemmaEngine`) subscribes to those names, normalises payloads into
 *   the contracts `EngineEvent` union (adding `type`), drops stale
 *   requestIds, serialises `generate()` calls, validates inputs, tracks
 *   sessions, and maps native errors to typed `EngineError`s whose
 *   messages never echo native strings.
 * - App code therefore never touches the raw native module: it goes
 *   through `MedgemmaEngine` (`MedicalEngine` methods plus
 *   `addEventListener(listener) => unsubscribe`, `state`,
 *   `releaseForPatientChange()`, `dispose()`).
 *
 * The bridge is loaded with a lazy `require` and the native module with
 * `requireOptionalNativeModule`, so web, Expo Go, and builds without the
 * native module degrade to "engine unavailable" — never to a fake or
 * cloud model. `probeDevice` falls back to expo-device / expo-file-system
 * / Platform when the native probe is absent. RAM tiers (PRD section 4):
 * >= 12 GB certified, 8-12 GB experimental, < 8 GB unsupported. All AI
 * features are false when the engine itself is absent, whatever the RAM.
 *
 * `generateAndCollect` buffers the full output (high-risk medical results
 * are not streamed to UI before validation), matches requestId, strips
 * any thinking traces, and supports timeout + AbortSignal cancellation.
 * A `memoryWarning`, or a `thermalWarning` at serious/critical, cancels
 * the in-flight request and rejects with the matching typed code instead
 * of letting the runtime die mid-generation.
 */

import {
  EngineConfigSchema,
  type DeviceCapabilities,
  type EngineEvent,
  type InferenceRequest,
  type MedicalEngine,
} from "@medora/contracts";
import { POLICY_VERSION } from "@medora/medical-policy";
import { onAppLock } from "../security/keys";
import type {
  MedgemmaEngine as MedgemmaBridge,
  NativeMedgemmaModule,
} from "../../modules/medgemma/src/index";
import type {
  EngineEvent as BridgeEngineEvent,
  MedicalEngine as BridgeMedicalEngine,
} from "../../modules/medgemma/src/types";

/**
 * Compile-time drift guard requested by the bridge's types.ts: the local
 * mirror types must stay identical to `@medora/contracts`. If either side
 * changes shape, one of these assertions stops compiling.
 */
type Assert<T extends true> = T;
type _EngineEventsMatch = Assert<
  EngineEvent extends BridgeEngineEvent
    ? BridgeEngineEvent extends EngineEvent
      ? true
      : false
    : false
>;
type _MedicalEngineMatches = Assert<
  MedicalEngine extends BridgeMedicalEngine
    ? BridgeMedicalEngine extends MedicalEngine
      ? true
      : false
    : false
>;

declare const require: (id: string) => unknown;

function optionalRequire<T>(load: () => unknown): T | null {
  // Metro requires static literal require() calls; callers pass a thunk
  // containing one, e.g. optionalRequire(() => require("expo-sqlite")).
  try {
    if (typeof require !== "function") return null;
    return load() as T;
  } catch {
    return null;
  }
}

export class EngineUnavailableError extends Error {
  readonly code = "engine_unavailable" as const;
  constructor(message = "The on-device medical model is not available on this device.") {
    super(message);
    this.name = "EngineUnavailableError";
  }
}

export class EngineGenerationError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "EngineGenerationError";
    this.code = code;
  }
}

/** EngineErrorCodes from the contracts/bridge union (kept in sync above). */
const ENGINE_ERROR_CODES: ReadonlySet<string> = new Set([
  "unsupported_device",
  "low_storage",
  "memory_pressure",
  "thermal_limit",
  "integrity_failure",
  "offline_asset_unavailable",
  "cancelled",
  "invalid_input",
  "runtime_failure",
  "license_not_accepted",
]);

function generationErrorFrom(error: unknown): EngineGenerationError {
  // Bridge errors carry a typed `code`; preserve it (e.g. invalid_input,
  // license_not_accepted, cancelled) instead of flattening everything to
  // runtime_failure. Messages stay generic: native/bridge detail strings
  // are never forwarded to UI.
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && ENGINE_ERROR_CODES.has(code)) {
    return new EngineGenerationError(code, "On-device inference failed.");
  }
  return new EngineGenerationError(
    "runtime_failure",
    "On-device inference failed to start.",
  );
}

interface MedgemmaBridgeModule {
  MedgemmaEngine: new (nativeModule: NativeMedgemmaModule) => MedgemmaBridge;
  NATIVE_MODULE_NAME: string;
}

const MEDICAL_ENGINE_METHODS = [
  "probe",
  "install",
  "load",
  "createSession",
  "generate",
  "cancel",
  "closeSession",
  "unload",
  "remove",
] as const;

let cachedBridge: MedgemmaBridge | null | undefined;
let loadedModelId: string | null = null;

function getBridge(): MedgemmaBridge | null {
  if (cachedBridge !== undefined) return cachedBridge;
  try {
    const core = optionalRequire<{
      requireOptionalNativeModule?: (name: string) => unknown;
    }>(() => require("expo-modules-core"));
    const bridgeModule = optionalRequire<MedgemmaBridgeModule>(() => require("../../modules/medgemma/src/index"));
    if (!core?.requireOptionalNativeModule || !bridgeModule?.MedgemmaEngine) {
      cachedBridge = null;
      return null;
    }
    const native = core.requireOptionalNativeModule(
      bridgeModule.NATIVE_MODULE_NAME,
    ) as NativeMedgemmaModule | null | undefined;
    if (
      !native ||
      !MEDICAL_ENGINE_METHODS.every(
        (method) => typeof native[method] === "function",
      )
    ) {
      cachedBridge = null;
      return null;
    }
    const bridge = new bridgeModule.MedgemmaEngine(native);
    cachedBridge = bridge;
    // Global lifecycle reactions, subscribed once per bridge instance:
    // - any state other than loading/running means no model is loaded
    //   (install -> ready, unload -> ready, error, suspended, ...);
    // - a memory warning releases sessions and unloads the model before
    //   the OS kills the process (bridge releaseForPatientChange).
    bridge.addEventListener((event) => {
      if (event.type === "engineState") {
        if (event.state !== "loading" && event.state !== "running") {
          loadedModelId = null;
        }
      } else if (event.type === "memoryWarning") {
        loadedModelId = null;
        void bridge.releaseForPatientChange().catch(() => undefined);
      }
    });
    return bridge;
  } catch {
    cachedBridge = null;
    return null;
  }
}

/**
 * The on-device engine, or null when this build/device has none.
 * Returns the Team B bridge instance: it implements the full
 * `MedicalEngine` contract (probe/install/load/createSession/generate/
 * cancel/closeSession/unload/remove) with validation, serialised
 * generation, session scope guards, and typed errors.
 */
export function getEngine(): MedicalEngine | null {
  return getBridge();
}

export function isEngineAvailable(): boolean {
  return getBridge() !== null;
}

/** Test/dev hook: detach native listeners and forget the cached bridge. */
export function resetEngineCache(): void {
  try {
    cachedBridge?.dispose();
  } catch {
    /* already disposed */
  }
  cachedBridge = undefined;
  loadedModelId = null;
}

/* ---------------- device probe ---------------- */

interface ExpoDeviceModule {
  totalMemory?: number | null;
  osVersion?: string | null;
  osName?: string | null;
}
interface ExpoFileSystemModule {
  getFreeDiskStorageAsync?: () => Promise<number>;
}
interface ReactNativeModule {
  Platform?: { OS?: string; Version?: string | number };
}

const GB = 1_000_000_000;

export async function probeDevice(): Promise<DeviceCapabilities> {
  const engine = getBridge();
  if (engine) {
    try {
      return await engine.probe();
    } catch {
      /* fall through to the JS probe; features stay gated below */
    }
  }

  const rn = optionalRequire<ReactNativeModule>(() => require("react-native"));
  const device = optionalRequire<ExpoDeviceModule>(() => require("expo-device"));
  const fs =
    optionalRequire<ExpoFileSystemModule>(() => require("expo-file-system/legacy")) ??
    optionalRequire<ExpoFileSystemModule>(() => require("expo-file-system"));

  const os = rn?.Platform?.OS;
  const platform: DeviceCapabilities["platform"] =
    os === "ios" || os === "android" || os === "web" ? os : "unknown";
  const osVersion = String(device?.osVersion ?? rn?.Platform?.Version ?? "unknown");
  const totalRamBytes = Math.max(0, Math.floor(device?.totalMemory ?? 0));

  let freeStorageBytes = 0;
  if (fs && typeof fs.getFreeDiskStorageAsync === "function") {
    try {
      freeStorageBytes = Math.max(0, Math.floor(await fs.getFreeDiskStorageAsync()));
    } catch {
      freeStorageBytes = 0;
    }
  }

  // RAM tiers per PRD. Unknown RAM (0, e.g. web) is unsupported, not assumed.
  const certifiedProfile: DeviceCapabilities["certifiedProfile"] =
    totalRamBytes >= 12 * GB
      ? "certified"
      : totalRamBytes >= 8 * GB
        ? "experimental"
        : "unsupported";

  const enginePresent = engine !== null;
  return {
    platform,
    osVersion,
    totalRamBytes,
    freeStorageBytes,
    gpuSupported: false, // unknown without native probe; never assumed
    tpuSupported: false,
    thermalState: "unknown",
    certifiedProfile,
    features: {
      // No engine -> no AI features, whatever the hardware tier.
      text: enginePresent && certifiedProfile !== "unsupported",
      vision: false,
      audio: false,
      toolCalling: false,
    },
  };
}

/* ---------------- events ---------------- */

/**
 * Subscribe to typed engine events. The bridge normalises the native
 * per-type events (downloadProgress, engineState, tokenBatch,
 * inferenceComplete, inferenceError, thermalWarning, memoryWarning)
 * into the contracts `EngineEvent` union; payloads arrive exactly as
 * typed there. Returns an unsubscribe function; a no-op when no engine
 * exists in this build.
 */
export function subscribeEngineEvents(
  callback: (event: EngineEvent) => void,
): () => void {
  const bridge = getBridge();
  if (!bridge) return () => undefined;
  return bridge.addEventListener(callback);
}

/* ---------------- lifecycle ---------------- */

export async function ensureEngineLoaded(modelId: string): Promise<boolean> {
  const bridge = getBridge();
  if (!bridge) return false;
  if (loadedModelId === modelId) return true;
  try {
    // Context size follows the device tier (PRD section 4): 4096 on
    // constrained/experimental profiles, 8192 on standard/certified.
    // A failed probe does not block the load attempt; an explicitly
    // unsupported profile does.
    const capabilities = await bridge.probe().catch(() => null);
    if (capabilities?.certifiedProfile === "unsupported") {
      loadedModelId = null;
      return false;
    }
    const config = EngineConfigSchema.parse({
      modelId,
      contextTokens:
        capabilities?.certifiedProfile === "experimental" ? 4096 : 8192,
    });
    await bridge.load(config);
    loadedModelId = modelId;
    return true;
  } catch {
    loadedModelId = null;
    return false;
  }
}

/**
 * Release the engine completely: cancel any active request, close all
 * patient-scoped sessions, and unload the model. Used on app lock and
 * patient change/logout hygiene.
 */
export async function unloadEngine(): Promise<void> {
  const bridge = getBridge();
  loadedModelId = null;
  if (!bridge) return;
  try {
    await bridge.releaseForPatientChange();
  } catch {
    /* already unloaded */
  }
}

/* ---------------- generation ---------------- */

/** Remove internal thinking traces so they can never reach UI or storage. */
export function stripThinkingTraces(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, "")
    .replace(/<start_of_thought>[\s\S]*?<end_of_thought>/gi, "")
    // Unterminated trailing thought block: drop from the opening tag on.
    .replace(/<(?:think|thinking|start_of_thought)>[\s\S]*$/i, "")
    .trim();
}

/** Structural subset of AbortSignal (RN/Hermes typings vary). */
export interface AbortSignalLike {
  aborted: boolean;
  addEventListener(type: "abort", listener: () => void): void;
  removeEventListener(type: "abort", listener: () => void): void;
}
export interface GenerateOptions {
  timeoutMs?: number;
  signal?: AbortSignalLike;
}

const DEFAULT_TIMEOUT_MS = 180_000;

/**
 * Run one inference request and collect the full text.
 * Throws EngineUnavailableError when no native engine exists — callers must
 * surface that honestly; there is no fallback model.
 */
export async function generateAndCollect(
  request: InferenceRequest,
  options: GenerateOptions = {},
): Promise<string> {
  const bridge = getBridge();
  if (!bridge) throw new EngineUnavailableError();
  if (options.signal?.aborted) {
    throw new EngineGenerationError("cancelled", "Generation was cancelled.");
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let collected = "";
  let settled = false;

  return new Promise<string>((resolve, reject) => {
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe();
      options.signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const cancelAndReject = (error: EngineGenerationError) => {
      void bridge.cancel(request.requestId).catch(() => undefined);
      finish(() => reject(error));
    };
    const onAbort = () => {
      cancelAndReject(
        new EngineGenerationError("cancelled", "Generation was cancelled."),
      );
    };
    const timer = setTimeout(() => {
      cancelAndReject(
        new EngineGenerationError(
          "runtime_failure",
          "The on-device model did not respond in time.",
        ),
      );
    }, timeoutMs);

    const unsubscribe = bridge.addEventListener((event) => {
      switch (event.type) {
        case "tokenBatch":
          if (event.requestId === request.requestId) collected += event.text;
          break;
        case "inferenceComplete":
          if (event.requestId !== request.requestId) break;
          if (event.finishReason === "cancelled") {
            finish(() =>
              reject(
                new EngineGenerationError(
                  "cancelled",
                  "Generation was cancelled.",
                ),
              ),
            );
          } else {
            // "stop" and "length" both resolve with what was produced;
            // truncated output fails downstream schema validation and
            // becomes an abstention, never a presented answer.
            finish(() => resolve(stripThinkingTraces(collected)));
          }
          break;
        case "inferenceError":
          if (event.requestId !== request.requestId) break;
          finish(() =>
            reject(
              new EngineGenerationError(
                event.code,
                "On-device inference failed.",
              ),
            ),
          );
          break;
        case "memoryWarning":
          cancelAndReject(
            new EngineGenerationError(
              "memory_pressure",
              "Not enough available memory to run the on-device model safely.",
            ),
          );
          break;
        case "thermalWarning":
          if (event.state === "serious" || event.state === "critical") {
            cancelAndReject(
              new EngineGenerationError(
                "thermal_limit",
                "The device is too warm to run on-device AI right now.",
              ),
            );
          }
          break;
        default:
          // downloadProgress / engineState: not generation outcomes.
          break;
      }
      // Events for other requestIds are ignored (stale-event race guard;
      // the bridge drops them too).
    });

    options.signal?.addEventListener("abort", onAbort);

    // The bridge validates synchronously (unknown session, scope
    // mismatch, duplicate requestId, bad input) and can throw before
    // returning a promise; normalise both paths to a typed rejection.
    // On native failure the bridge also emits inferenceError, which
    // races this catch — `finish` settles exactly once, same code.
    try {
      bridge.generate(request).catch((error: unknown) => {
        finish(() => reject(generationErrorFrom(error)));
      });
    } catch (error) {
      finish(() => reject(generationErrorFrom(error)));
    }
  });
}

/**
 * Convenience session wrapper: create a patient-scoped session, run one
 * request, always close the session (patient-change/logout hygiene).
 */
export async function generateInSession(
  request: Omit<InferenceRequest, "sessionId" | "policyId">,
  options: GenerateOptions = {},
): Promise<string> {
  const bridge = getBridge();
  if (!bridge) throw new EngineUnavailableError();
  let sessionId: string;
  try {
    sessionId = await bridge.createSession(request.patientScope, POLICY_VERSION);
  } catch {
    throw new EngineUnavailableError("Could not create an on-device model session.");
  }
  try {
    return await generateAndCollect(
      { ...request, sessionId, policyId: POLICY_VERSION },
      options,
    );
  } finally {
    await bridge.closeSession(sessionId).catch(() => undefined);
  }
}

// Locking the app unloads the model and releases its contexts.
onAppLock(() => {
  void unloadEngine();
});
