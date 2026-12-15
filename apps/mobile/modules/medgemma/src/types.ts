/**
 * Structural mirror of the engine slice of `packages/contracts/src/index.ts`.
 *
 * Why local types instead of importing `@medora/contracts` at runtime: this
 * Expo module must stay self-contained inside `apps/mobile/modules/medgemma`
 * (Metro/EAS resolve local modules independently of the pnpm workspace), and
 * it must not pull Zod into the native-module bundle. These types are
 * intentionally identical, field for field, to the contracts package; the
 * orchestrator should add a compile-time `satisfies`/assignability check in
 * the app layer (Team A) so any drift fails typecheck there. Do not fork:
 * if a contract changes, change it in `packages/contracts` first, then here.
 */

export type EngineState =
  | "unsupported"
  | "absent"
  | "downloading"
  | "verifying"
  | "ready"
  | "loading"
  | "running"
  | "suspended"
  | "error";

export type EngineErrorCode =
  | "unsupported_device"
  | "low_storage"
  | "memory_pressure"
  | "thermal_limit"
  | "integrity_failure"
  | "offline_asset_unavailable"
  | "cancelled"
  | "invalid_input"
  | "runtime_failure"
  | "license_not_accepted";

export interface DeviceCapabilities {
  platform: "ios" | "android" | "web" | "unknown";
  osVersion: string;
  totalRamBytes: number;
  availableRamBytes?: number;
  freeStorageBytes: number;
  gpuSupported: boolean;
  tpuSupported: boolean;
  thermalState: "nominal" | "fair" | "serious" | "critical" | "unknown";
  certifiedProfile: "certified" | "experimental" | "unsupported";
  features: {
    text: boolean;
    vision: boolean;
    audio: boolean;
    toolCalling: boolean;
  };
}

export interface InstalledModel {
  modelId: string;
  revision: string;
  bytes: number;
  /** Lowercase/uppercase hex, exactly 64 chars. */
  sha256: string;
  /** ISO-8601 datetime. */
  installedAt: string;
  runtimeMinVersion: string;
  policyVersion: string;
}

export interface EngineConfig {
  modelId: string;
  backend: "cpu" | "gpu" | "tpu";
  /** 4096 on constrained profiles, 8192 on standard profiles (PRD §4). */
  contextTokens: 4096 | 8192;
  maxOutputTokens: number;
  temperature: number;
  thinkingEnabled: boolean;
}

export interface InferenceRequest {
  /** UUID. Also the stale-event guard key for every streamed event. */
  requestId: string;
  sessionId: string;
  patientScope: string;
  policyId: string;
  systemPrompt: string;
  userPrompt: string;
  /** Sandbox file paths only — never base64, never remote URLs. Max 4. */
  imagePaths: string[];
  /** 16 kHz mono 16-bit PCM WAV sandbox path, bounded clip. */
  audioPath?: string;
  /** Allowlisted read-only tool names only. Max 8. Requires thinking. */
  toolNames: string[];
}

/** Application contract implemented by the native Expo module (not a vendor API). */
export interface MedicalEngine {
  probe(): Promise<DeviceCapabilities>;
  install(modelId: string): Promise<InstalledModel>;
  load(config: EngineConfig): Promise<void>;
  createSession(patientScope: string, policyId: string): Promise<string>;
  generate(request: InferenceRequest): Promise<{ requestId: string }>;
  cancel(requestId: string): Promise<void>;
  closeSession(sessionId: string): Promise<void>;
  unload(): Promise<void>;
  remove(modelId: string): Promise<void>;
}

export type EngineEvent =
  | { type: "downloadProgress"; modelId: string; receivedBytes: number; totalBytes: number }
  | { type: "engineState"; state: EngineState }
  | { type: "tokenBatch"; requestId: string; text: string }
  | { type: "inferenceComplete"; requestId: string; finishReason: "stop" | "length" | "cancelled" }
  | { type: "inferenceError"; requestId: string; code: EngineErrorCode; message: string }
  | { type: "thermalWarning"; state: string }
  | { type: "memoryWarning" };

export type EngineEventType = EngineEvent["type"];

/** Minimum LiteRT-LM runtime for MedGemma 2 E4B (PRD §4). Exact pin, no float. */
export const LITERT_LM_MIN_VERSION = "0.20.1";

/** Approximate on-disk size of the MedGemma 2 E4B .litertlm bundle (PRD §4). */
export const MODEL_APPROX_BYTES = 4_690_000_000;
