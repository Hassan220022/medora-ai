/**
 * App-layer adapter over Team B's native `MedoraModelDownload` module
 * (`apps/mobile/modules/model-download/src/index.ts`).
 *
 * Trust chain is unchanged and never bypassed:
 *   consent + license gates -> structural manifest validation -> Ed25519
 *   signature verification in native against the embedded release key
 *   (fail-closed while the key is the REPLACE_BEFORE_RELEASE placeholder) ->
 *   storage reservation check -> native chunked transfer with per-chunk and
 *   whole-file SHA-256 verification -> atomic install.
 *
 * After the native module reports a verified install, this adapter asks the
 * sibling `Medgemma` engine to verify the installed asset (verify-only) and
 * persists the installation metadata for the model manager UI.
 *
 * Everything native is loaded lazily so Jest and web builds never crash on
 * import; they simply report the downloader as unavailable (never a fake
 * success). No PHI crosses this layer: manifests, byte counts, model IDs.
 */

import type { ModelInstallation } from "../shared/types";
import type {
  DownloadOptions,
  DownloadProgressEvent,
  DownloadState,
  EngineErrorCode,
  InstalledModelRecord,
  ModelManifest,
  ReleaseKeyStatus,
} from "../../modules/model-download/src/types";

export type {
  DownloadOptions,
  DownloadState,
  EngineErrorCode,
  InstalledModelRecord,
  ModelManifest,
  ReleaseKeyStatus,
} from "../../modules/model-download/src/types";

declare const require: (id: string) => unknown;

/** Installed LiteRT-LM runtime version (PRD §4 floor). */
export const MODEL_RUNTIME_VERSION = "0.20.1";

const NATIVE_MODULE_NAME = "MedoraModelDownload";
const MANIFEST_FETCH_TIMEOUT_MS = 15_000;

type ModelDownloadModule = typeof import("../../modules/model-download/src/index");

export class ModelDownloadAdapterError extends Error {
  readonly code: EngineErrorCode;
  readonly retryable: boolean;

  constructor(code: EngineErrorCode, message: string, retryable = false) {
    super(message);
    this.name = "ModelDownloadAdapterError";
    this.code = code;
    this.retryable = retryable;
  }
}

export interface ModelDownloadProgress {
  modelId: string;
  receivedBytes: number;
  totalBytes: number;
}

export interface DownloaderDiagnostics {
  nativeDownloaderAvailable: boolean;
  releaseKeyConfigured: boolean;
  releaseKeyFingerprint: string | null;
  apiBaseUrlConfigured: boolean;
  apiBaseUrl: string | null;
  freeStorageBytes: number | null;
  /** Primary human-readable blocker, or null when downloader + key are ready. */
  reason: string | null;
}

export interface DownloadAndInstallInput {
  manifest: unknown;
  /** Require unmetered Wi-Fi. Defaults to true (multi-GB download). */
  wifiOnly?: boolean;
  licenseAccepted: boolean;
  onProgress?: (progress: ModelDownloadProgress) => void;
}

export interface ResumeDownloadInput {
  wifiOnly?: boolean;
  onProgress?: (progress: ModelDownloadProgress) => void;
}

export interface ModelInstallOutcome {
  installed: InstalledModelRecord;
  engineVerified: boolean;
  metadataPersisted: boolean;
}

interface NativeDownloaderLike {
  startDownload?: unknown;
  getReleaseKeyStatus?: unknown;
  addListener?: unknown;
}

interface EngineLike {
  install?: (modelId: string) => Promise<unknown>;
  remove?: (modelId: string) => Promise<unknown>;
}

interface EngineModuleLike {
  getEngine?: () => EngineLike | null;
}

interface RepositoriesModuleLike {
  repositories?: {
    upsertModelInstallation?: (m: ModelInstallation) => Promise<void>;
    deleteModelInstallation?: (modelId: string) => Promise<void>;
  };
}

function optionalRequire<T>(loader: () => unknown): T | null {
  try {
    if (typeof require !== "function") return null;
    return loader() as T;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface FetchLikeResponse {
  ok?: boolean;
  status?: number;
  json: () => Promise<unknown>;
}

function isDevRuntime(): boolean {
  return (
    (globalThis as { __DEV__?: unknown }).__DEV__ === true ||
    (typeof __DEV__ !== "undefined" && __DEV__ === true)
  );
}

let cachedModule: ModelDownloadModule | null | undefined;

function getModelDownloadModule(): ModelDownloadModule | null {
  if (cachedModule !== undefined) return cachedModule;
  cachedModule = optionalRequire<ModelDownloadModule>(
    () => require("../../modules/model-download/src/index"),
  );
  return cachedModule;
}

/** Test/dev hook: forget the lazily required bridge module. */
export function resetModelDownloadModuleCache(): void {
  cachedModule = undefined;
}

/**
 * True only when the native `MedoraModelDownload` module is present in this
 * build with the methods the bridge calls. Expo Go, web, and builds without
 * the module report false — the UI must surface that honestly.
 */
export function isModelDownloaderAvailable(): boolean {
  const core = optionalRequire<{
    requireOptionalNativeModule?: (name: string) => unknown;
  }>(() => require("expo-modules-core"));
  if (typeof core?.requireOptionalNativeModule !== "function") return false;
  try {
    const native = core.requireOptionalNativeModule(
      NATIVE_MODULE_NAME,
    ) as NativeDownloaderLike | null | undefined;
    return (
      !!native &&
      typeof native.startDownload === "function" &&
      typeof native.getReleaseKeyStatus === "function" &&
      typeof native.addListener === "function"
    );
  } catch {
    return false;
  }
}

function readApiBaseUrl(): string {
  try {
    const fromEnv =
      typeof process !== "undefined" && process.env
        ? process.env.EXPO_PUBLIC_API_URL ?? ""
        : "";
    const trimmed = fromEnv.trim();
    if (trimmed) return trimmed.replace(/\/+$/, "");
  } catch {
    /* fall through to expo-constants */
  }
  const constants = optionalRequire<{
    default?: { expoConfig?: { extra?: { apiUrl?: string } } };
    expoConfig?: { extra?: { apiUrl?: string } };
  }>(() => require("expo-constants"));
  const config = constants?.default?.expoConfig ?? constants?.expoConfig;
  const fromConfig = config?.extra?.apiUrl;
  return typeof fromConfig === "string"
    ? fromConfig.trim().replace(/\/+$/, "")
    : "";
}

/**
 * Honest readiness snapshot for the download readiness UI. Never throws.
 * `reason` explains the first real blocker when there is one.
 */
export async function getDownloaderDiagnostics(): Promise<DownloaderDiagnostics> {
  const apiBaseUrl = readApiBaseUrl();
  const nativeDownloaderAvailable = isModelDownloaderAvailable();
  const mod = getModelDownloadModule();
  const blockers: string[] = [];

  let releaseKeyConfigured = false;
  let releaseKeyFingerprint: string | null = null;
  let freeStorageBytes: number | null = null;

  if (!nativeDownloaderAvailable || !mod) {
    blockers.push(
      "The native MedoraModelDownload module is unavailable in this build (a development build is required; it is not available in Expo Go or web).",
    );
  } else {
    try {
      const status = await mod.getReleaseKeyStatus();
      releaseKeyFingerprint = status.fingerprintSha256 ?? null;
      releaseKeyConfigured =
        !status.isPlaceholder && typeof status.fingerprintSha256 === "string";
      if (status.isPlaceholder) {
        blockers.push(
          "The embedded Ed25519 release key is still the REPLACE_BEFORE_RELEASE placeholder. Embed the real release public key in native ManifestVerifier.swift / ManifestVerifier.kt and host a signed manifest before weights can verify.",
        );
      }
    } catch {
      blockers.push(
        "The embedded release signing key status could not be read from native code.",
      );
    }
    try {
      const free = await mod.getFreeStorageBytes();
      freeStorageBytes =
        typeof free === "number" && Number.isFinite(free) && free >= 0
          ? Math.floor(free)
          : null;
    } catch {
      freeStorageBytes = null;
    }
  }

  return {
    nativeDownloaderAvailable,
    releaseKeyConfigured,
    releaseKeyFingerprint,
    apiBaseUrlConfigured: apiBaseUrl.length > 0,
    apiBaseUrl: apiBaseUrl.length > 0 ? apiBaseUrl : null,
    freeStorageBytes,
    reason: blockers.length > 0 ? blockers.join(" ") : null,
  };
}

function validateManifestUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new ModelDownloadAdapterError(
      "invalid_input",
      "Enter a manifest URL first.",
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ModelDownloadAdapterError(
      "invalid_input",
      "The manifest URL is not a valid URL.",
    );
  }
  if (parsed.username || parsed.password || /^[a-z]+:\/\/[^/@]*@/i.test(trimmed)) {
    throw new ModelDownloadAdapterError(
      "invalid_input",
      "The manifest URL must not contain embedded credentials.",
    );
  }
  if (parsed.protocol === "https:") return parsed.toString();
  if (parsed.protocol === "http:") {
    const host = parsed.hostname.toLowerCase();
    const localhost =
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]";
    if (localhost && isDevRuntime()) return parsed.toString();
    throw new ModelDownloadAdapterError(
      "invalid_input",
      "The manifest URL must use HTTPS. Plain HTTP is allowed only for localhost in development builds.",
    );
  }
  throw new ModelDownloadAdapterError(
    "invalid_input",
    "The manifest URL must use HTTPS.",
  );
}

/**
 * Fetch a hosted signed manifest JSON document from a URL and validate its
 * structure (runtime floor, chunk hashes, URL scheme, etc.). The Ed25519
 * signature is verified in native during startDownload — never here.
 *
 * Accepts either a bare manifest object or a `{ manifest: {...} }` envelope.
 */
export async function fetchManifestFromUrl(
  url: string,
): Promise<ModelManifest> {
  const target = validateManifestUrl(url);
  const mod = getModelDownloadModule();
  if (!mod) {
    throw new ModelDownloadAdapterError(
      "runtime_failure",
      "The model download bridge could not be loaded in this build.",
    );
  }

  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), MANIFEST_FETCH_TIMEOUT_MS)
    : null;
  let response: FetchLikeResponse;
  try {
    response = (await fetch(target, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller?.signal,
    })) as unknown as FetchLikeResponse;
  } catch {
    if (controller?.signal.aborted) {
      throw new ModelDownloadAdapterError(
        "runtime_failure",
        "The manifest request timed out. Check the URL and network connection, then retry.",
        true,
      );
    }
    throw new ModelDownloadAdapterError(
      "runtime_failure",
      "Could not reach the manifest URL. Check the address and network connection, then retry.",
      true,
    );
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (response.ok === false) {
    throw new ModelDownloadAdapterError(
      "runtime_failure",
      `The manifest URL returned HTTP ${response.status ?? "error"}.`,
    );
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ModelDownloadAdapterError(
      "invalid_input",
      "The manifest URL did not return valid JSON.",
    );
  }

  const unwrapped =
    isRecord(body) && !("modelId" in body) && isRecord(body.manifest)
      ? body.manifest
      : body;

  const validation = mod.validateManifest(unwrapped, {
    runtimeVersion: MODEL_RUNTIME_VERSION,
  });
  if (!validation.ok) {
    const first = validation.errors[0];
    throw new ModelDownloadAdapterError(
      first?.code ?? "invalid_input",
      first
        ? `Manifest failed validation (${first.field}): ${first.message}`
        : "Manifest failed structural validation.",
    );
  }
  return validation.manifest;
}

function releaseKeyPlaceholderError(): ModelDownloadAdapterError {
  return new ModelDownloadAdapterError(
    "integrity_failure",
    "The embedded Ed25519 release key is still the REPLACE_BEFORE_RELEASE placeholder, so no manifest can be trusted. Embed the real release public key in native ManifestVerifier.swift / ManifestVerifier.kt before downloading.",
  );
}

function subscribeProgress(
  mod: ModelDownloadModule,
  modelId: string,
  onProgress?: (progress: ModelDownloadProgress) => void,
): () => void {
  if (!onProgress) return () => undefined;
  const subscription = mod.addDownloadProgressListener(
    (event: DownloadProgressEvent) => {
      if (event.modelId !== modelId) return;
      onProgress({
        modelId: event.modelId,
        receivedBytes: event.receivedBytes,
        totalBytes: event.totalBytes,
      });
    },
  );
  return () => {
    try {
      subscription?.remove?.();
    } catch {
      /* listener already detached */
    }
  };
}

function toOptions(wifiOnly: boolean, licenseAccepted: boolean): DownloadOptions {
  return {
    requireWifi: wifiOnly,
    allowMetered: !wifiOnly,
    userConsented: true,
    licenseAccepted,
  };
}

function toResumeOptions(
  wifiOnly: boolean,
): Pick<DownloadOptions, "requireWifi" | "allowMetered"> {
  return { requireWifi: wifiOnly, allowMetered: !wifiOnly };
}

/**
 * After the downloader has verified and installed the weights, verify the
 * asset inside the Medgemma runtime (verify-only) when present and persist
 * installation metadata for the model manager.
 */
async function finalizeInstall(
  installed: InstalledModelRecord,
): Promise<ModelInstallOutcome> {
  let engineVerified = false;
  const engineMod = optionalRequire<EngineModuleLike>(() => require("./engine"));
  const engine = engineMod?.getEngine?.() ?? null;
  if (engine && typeof engine.install === "function") {
    await engine.install(installed.modelId);
    engineVerified = true;
  }

  const repos = optionalRequire<RepositoriesModuleLike>(
    () => require("../db/repositories"),
  );
  const upsert = repos?.repositories?.upsertModelInstallation;
  if (typeof upsert === "function") {
    await upsert.call(repos?.repositories, {
      modelId: installed.modelId,
      revision: installed.revision,
      bytes: installed.bytes,
      sha256: installed.sha256,
      installedAt: installed.installedAt,
      state: "ready",
    });
  }

  return {
    installed,
    engineVerified,
    metadataPersisted: typeof upsert === "function",
  };
}

/**
 * Download, verify, install, runtime-verify, and persist a model revision.
 * Fails closed when the native downloader is absent, the release key is a
 * placeholder, the manifest is invalid/revoked, or the license is not
 * accepted. Never returns a fake success.
 */
export async function downloadAndInstallModel(
  input: DownloadAndInstallInput,
): Promise<ModelInstallOutcome> {
  const mod = getModelDownloadModule();
  if (!mod || !isModelDownloaderAvailable()) {
    throw new ModelDownloadAdapterError(
      "runtime_failure",
      "The native model downloader (MedoraModelDownload) is unavailable in this build. A development build with the model-download native module is required; Expo Go and web cannot download model weights.",
    );
  }
  if (!input.licenseAccepted) {
    throw new ModelDownloadAdapterError(
      "license_not_accepted",
      "The model license notice must be accepted before any weights are downloaded.",
    );
  }

  let keyStatus: ReleaseKeyStatus;
  try {
    keyStatus = await mod.getReleaseKeyStatus();
  } catch {
    throw new ModelDownloadAdapterError(
      "runtime_failure",
      "Could not read the embedded release signing key status from native code.",
    );
  }
  if (keyStatus.isPlaceholder) throw releaseKeyPlaceholderError();

  const validation = mod.validateManifest(input.manifest, {
    runtimeVersion: MODEL_RUNTIME_VERSION,
  });
  if (!validation.ok) {
    const first = validation.errors[0];
    throw new ModelDownloadAdapterError(
      first?.code ?? "invalid_input",
      first
        ? `Manifest failed validation (${first.field}): ${first.message}`
        : "Manifest failed structural validation.",
    );
  }
  const manifest = validation.manifest;
  if (manifest.revoked) {
    throw new ModelDownloadAdapterError(
      "integrity_failure",
      "This model revision is revoked and cannot be downloaded.",
    );
  }

  const wifiOnly = input.wifiOnly ?? true;
  const unsubscribe = subscribeProgress(mod, manifest.modelId, input.onProgress);
  try {
    const installed = await mod.startDownload({
      manifest,
      options: toOptions(wifiOnly, true),
      runtimeVersion: MODEL_RUNTIME_VERSION,
    });
    return await finalizeInstall(installed);
  } finally {
    unsubscribe();
  }
}

/** Pause an in-flight download; verified chunks stay staged for resume. */
export async function pauseModelDownload(modelId: string): Promise<void> {
  const mod = requireBridge();
  await mod.pauseDownload(modelId);
}

/**
 * Resume a paused/interrupted download, then verify inside the runtime and
 * persist metadata exactly like a fresh download.
 */
export async function resumeModelDownload(
  modelId: string,
  input: ResumeDownloadInput = {},
): Promise<ModelInstallOutcome> {
  const mod = requireBridge();
  const wifiOnly = input.wifiOnly ?? true;
  const unsubscribe = subscribeProgress(mod, modelId, input.onProgress);
  try {
    const installed = await mod.resumeDownload(
      modelId,
      toResumeOptions(wifiOnly),
    );
    return await finalizeInstall(installed);
  } finally {
    unsubscribe();
  }
}

/** Stop a transfer; staging is kept so resume/discard remain possible. */
export async function cancelModelDownload(modelId: string): Promise<void> {
  const mod = requireBridge();
  await mod.cancelDownload(modelId);
}

/** Remove downloaded weights + staging and delete installation metadata. */
export async function removeDownloadedModel(modelId: string): Promise<void> {
  const mod = requireBridge();
  await mod.removeModel(modelId);
  const engineMod = optionalRequire<EngineModuleLike>(() => require("./engine"));
  const engine = engineMod?.getEngine?.() ?? null;
  if (engine && typeof engine.remove === "function") {
    try {
      await engine.remove(modelId);
    } catch {
      /* downloader already removed its own storage; keep deletion idempotent */
    }
  }
  const repos = optionalRequire<RepositoriesModuleLike>(
    () => require("../db/repositories"),
  );
  const removeMeta = repos?.repositories?.deleteModelInstallation;
  if (typeof removeMeta === "function") {
    await removeMeta.call(repos?.repositories, modelId);
  }
}

function requireBridge(): ModelDownloadModule {
  const mod = getModelDownloadModule();
  if (!mod || !isModelDownloaderAvailable()) {
    throw new ModelDownloadAdapterError(
      "runtime_failure",
      "The native model downloader (MedoraModelDownload) is unavailable in this build.",
    );
  }
  return mod;
}

export async function getModelDownloadState(
  modelId: string,
): Promise<DownloadState> {
  const mod = requireBridge();
  return mod.getDownloadState(modelId);
}

export async function listDownloadedModels(): Promise<InstalledModelRecord[]> {
  const mod = requireBridge();
  return mod.listInstalledModels();
}
