/**
 * JS bridge for the MedoraModelDownload native module.
 *
 * Trust order on every download: consent + license gates -> structural
 * manifest validation -> Ed25519 signature verification in native against
 * the embedded release key (fail-closed while the key is the
 * REPLACE_BEFORE_RELEASE placeholder) -> storage reservation check ->
 * native transfer. Native re-verifies the signature and binds it to the
 * manifest it downloads, so bypassing this file does not bypass trust.
 *
 * No PHI ever crosses this bridge: manifests, byte counts, and model IDs
 * only. Chunk URLs are never logged here.
 */

import { canonicalizeManifestForSigning, verifyManifest } from "./manifest";
import { planStorage } from "./planner";
import {
  ModelDownloadError,
  type DownloadOptions,
  type DownloadProgressEvent,
  type DownloadState,
  type DownloadStateEvent,
  type EngineErrorCode,
  type InstalledModelRecord,
  type ModelManifest,
  type ReleaseKeyStatus,
} from "./types";

export * from "./types";
export {
  EMBEDDED_RELEASE_PUBLIC_KEY_BASE64,
  MAX_RECOMMENDED_CHUNK_BYTES,
  MIN_RECOMMENDED_CHUNK_BYTES,
  MIN_RUNTIME_VERSION,
  canonicalizeManifestForSigning,
  compareSemver,
  isPlaceholderReleaseKey,
  parseSemver,
  validateManifest,
  verifyManifest,
  type ManifestIssue,
  type ManifestSignatureVerifier,
  type ManifestValidationResult,
  type ValidateManifestOptions,
} from "./manifest";
export {
  chunkOffsets,
  evaluateRevocationFreshness,
  evaluateRollback,
  overheadBytesFor,
  planResume,
  planStorage,
  type ResumeChunk,
  type ResumePlan,
  type RollbackDecision,
  type RollbackInput,
  type StoragePlan,
  type StoragePlanInput,
} from "./planner";

declare const require: (id: string) => unknown;

interface NativeModelDownloadModule {
  verifyManifestSignature(
    canonicalPayload: string,
    signatureBase64: string,
  ): Promise<boolean>;
  getReleaseKeyStatus(): Promise<ReleaseKeyStatus>;
  getFreeStorageBytes(): Promise<number>;
  startDownload(
    manifestJson: string,
    canonicalPayload: string,
    optionsJson: string,
  ): Promise<InstalledModelRecord>;
  pauseDownload(modelId: string): Promise<void>;
  resumeDownload(modelId: string, optionsJson: string): Promise<InstalledModelRecord>;
  cancelDownload(modelId: string): Promise<void>;
  discardDownload(modelId: string): Promise<void>;
  removeModel(modelId: string): Promise<void>;
  getInstalledModel(modelId: string): Promise<InstalledModelRecord | null>;
  listInstalledModels(): Promise<InstalledModelRecord[]>;
  rollback(modelId: string, runtimeVersion: string): Promise<InstalledModelRecord>;
  applyRevocation(
    manifestJson: string,
    canonicalPayload: string,
  ): Promise<InstalledModelRecord | null>;
  getDownloadState(modelId: string): Promise<DownloadState>;
  addListener(
    eventName: string,
    listener: (event: never) => void,
  ): { remove: () => void };
}

let cachedNative: NativeModelDownloadModule | null = null;

function nativeModule(): NativeModelDownloadModule {
  if (cachedNative) return cachedNative;
  try {
    // Lazy require so pure-logic consumers (tests, tooling) never load Expo.
    const core = require("expo-modules-core") as {
      requireOptionalNativeModule: (name: string) => NativeModelDownloadModule | null;
    };
    cachedNative = core.requireOptionalNativeModule("MedoraModelDownload");
    if (!cachedNative) throw new Error("MedoraModelDownload native module unavailable in this build");
    return cachedNative;
  } catch {
    throw new ModelDownloadError(
      "runtime_failure",
      "MedoraModelDownload native module is unavailable (development build required; not available in Expo Go or web).",
    );
  }
}

const ERROR_CODES: readonly EngineErrorCode[] = [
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
];

const RETRYABLE: ReadonlySet<EngineErrorCode> = new Set([
  "low_storage",
  "offline_asset_unavailable",
  "runtime_failure",
]);

/** Normalize native rejections (Expo CodedException) to ModelDownloadError. */
function toModelDownloadError(cause: unknown): ModelDownloadError {
  if (cause instanceof ModelDownloadError) return cause;
  const record =
    typeof cause === "object" && cause !== null
      ? (cause as { code?: unknown; message?: unknown })
      : {};
  const code = ERROR_CODES.includes(record.code as EngineErrorCode)
    ? (record.code as EngineErrorCode)
    : "runtime_failure";
  const message =
    typeof record.message === "string" && record.message.length > 0
      ? record.message
      : "Model download failed in native code.";
  return new ModelDownloadError(code, message, RETRYABLE.has(code));
}

async function callNative<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (cause) {
    throw toModelDownloadError(cause);
  }
}

export function getReleaseKeyStatus(): Promise<ReleaseKeyStatus> {
  return callNative(() => nativeModule().getReleaseKeyStatus());
}

export function getFreeStorageBytes(): Promise<number> {
  return callNative(() => nativeModule().getFreeStorageBytes());
}

/**
 * Verify a manifest end-to-end (structure + native Ed25519 signature)
 * without downloading. Used for update checks and revocation processing.
 */
export async function verifyModelManifest(
  manifest: unknown,
  options: { runtimeVersion?: string; allowRevoked?: boolean } = {},
): Promise<ModelManifest> {
  const status = await getReleaseKeyStatus();
  if (status.isPlaceholder) {
    throw new ModelDownloadError(
      "integrity_failure",
      "Embedded release key is still the REPLACE_BEFORE_RELEASE placeholder; refusing to trust any manifest.",
    );
  }
  return verifyManifest(
    manifest,
    {
      verifySignature: (canonical, signature) =>
        callNative(() =>
          nativeModule().verifyManifestSignature(canonical, signature),
        ),
    },
    options,
  );
}

export interface StartDownloadInput {
  manifest: unknown;
  options: DownloadOptions;
  /** Installed LiteRT-LM runtime version, for the runtimeMinVersion gate. */
  runtimeVersion: string;
}

/**
 * Download, verify, and atomically install a model revision. Resolves with
 * the installed record once the whole-file SHA-256 matches and the staging
 * file has been renamed into place. Progress arrives via
 * addDownloadProgressListener; an existing verified staging file for the
 * same revision resumes instead of restarting.
 */
export async function startDownload(
  input: StartDownloadInput,
): Promise<InstalledModelRecord> {
  const { options } = input;
  if (!options.userConsented) {
    throw new ModelDownloadError(
      "invalid_input",
      "Download requires explicit user consent after showing the download size.",
    );
  }
  if (!options.licenseAccepted) {
    throw new ModelDownloadError(
      "license_not_accepted",
      "Download requires acceptance of the model license notice.",
    );
  }

  const manifest = await verifyModelManifest(input.manifest, {
    runtimeVersion: input.runtimeVersion,
  });

  const [freeBytes, installed, existingState] = await Promise.all([
    getFreeStorageBytes(),
    getInstalledModel(manifest.modelId),
    getDownloadState(manifest.modelId).catch(() => null),
  ]);
  const alreadyStagedBytes =
    existingState &&
    "revision" in existingState &&
    existingState.revision === manifest.revision &&
    "receivedBytes" in existingState
      ? existingState.receivedBytes
      : 0;
  const plan = planStorage({
    downloadBytes: manifest.downloadBytes,
    freeBytes,
    installedBytes:
      installed && installed.revision !== manifest.revision
        ? installed.bytes
        : 0,
    alreadyStagedBytes,
  });
  if (!plan.canProceed) {
    throw new ModelDownloadError(
      "low_storage",
      plan.isUpdate
        ? `Update needs ${plan.requiredFreeBytes} free bytes (old + new + temp peak ${plan.peakFootprintBytes}); free ${plan.shortfallBytes} more bytes.`
        : `Download needs ${plan.requiredFreeBytes} free bytes; free ${plan.shortfallBytes} more bytes.`,
      true,
    );
  }

  return callNative(() =>
    nativeModule().startDownload(
      JSON.stringify(manifest),
      canonicalizeManifestForSigning(manifest),
      JSON.stringify(options),
    ),
  );
}

/** Pause an in-flight download; verified chunks stay staged for resume. */
export function pauseDownload(modelId: string): Promise<void> {
  return callNative(() => nativeModule().pauseDownload(modelId));
}

/**
 * Resume a paused/interrupted download of the revision native has staged.
 * The staged manifest was signature-verified when the download started and
 * native re-verifies it before transferring another byte.
 */
export function resumeDownload(
  modelId: string,
  options: Pick<DownloadOptions, "requireWifi" | "allowMetered">,
): Promise<InstalledModelRecord> {
  return callNative(() =>
    nativeModule().resumeDownload(modelId, JSON.stringify(options)),
  );
}

/**
 * Cancel the transfer. Staging + verified-chunk bitmap are kept so the user
 * can resume later; use discardDownload to reclaim the space instead.
 */
export function cancelDownload(modelId: string): Promise<void> {
  return callNative(() => nativeModule().cancelDownload(modelId));
}

/** Delete staged partial download data for a model. Installed model untouched. */
export function discardDownload(modelId: string): Promise<void> {
  return callNative(() => nativeModule().discardDownload(modelId));
}

/**
 * Remove the model (all revisions + staging) independently of medical
 * records, which live in the separate encrypted vault and are never touched
 * by this module.
 */
export function removeModel(modelId: string): Promise<void> {
  return callNative(() => nativeModule().removeModel(modelId));
}

export function getInstalledModel(
  modelId: string,
): Promise<InstalledModelRecord | null> {
  return callNative(() => nativeModule().getInstalledModel(modelId));
}

export function listInstalledModels(): Promise<InstalledModelRecord[]> {
  return callNative(() => nativeModule().listInstalledModels());
}

/**
 * Roll back to the retained previous revision. Native refuses unless the
 * candidate is still approved (not revoked) and its whole-file hash
 * re-verifies; see planner.evaluateRollback for the same rules in TS.
 */
export function rollbackModel(
  modelId: string,
  runtimeVersion: string,
): Promise<InstalledModelRecord> {
  return callNative(() => nativeModule().rollback(modelId, runtimeVersion));
}

/**
 * Process a signed manifest fetched while online: stamps the revocation
 * check time, and if the manifest revokes the installed revision, enforces
 * it immediately (weights deleted, tombstone record kept). Returns the
 * updated record, or null when nothing is installed for that model.
 */
export async function checkRevocation(
  manifestInput: unknown,
): Promise<InstalledModelRecord | null> {
  const manifest = await verifyModelManifest(manifestInput, {
    allowRevoked: true,
  });
  return callNative(() =>
    nativeModule().applyRevocation(
      JSON.stringify(manifest),
      canonicalizeManifestForSigning(manifest),
    ),
  );
}

export function getDownloadState(modelId: string): Promise<DownloadState> {
  return callNative(() => nativeModule().getDownloadState(modelId));
}

export function addDownloadProgressListener(
  listener: (event: DownloadProgressEvent) => void,
): { remove: () => void } {
  return nativeModule().addListener(
    "downloadProgress",
    listener as (event: never) => void,
  );
}

export function addDownloadStateListener(
  listener: (event: DownloadStateEvent) => void,
): { remove: () => void } {
  return nativeModule().addListener(
    "downloadStateChanged",
    listener as (event: never) => void,
  );
}
