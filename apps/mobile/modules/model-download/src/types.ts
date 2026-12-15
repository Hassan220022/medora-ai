/**
 * Types for the Medora model-download native module.
 *
 * These mirror `packages/contracts/src/index.ts` (ModelManifestSchema,
 * EngineErrorCodeSchema, InstalledModelSchema, EngineEvent downloadProgress).
 * They are duplicated — not imported — because this is an Expo local module
 * that must build inside the mobile app's native projects without a workspace
 * package dependency. Keep the two in sync; the contracts package wins.
 */

export type SupportedFeature = "text" | "vision" | "audio" | "tool_calling";

/** Mirrors EngineErrorCode in @medora/contracts. */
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

/** One immutable chunk of the model file (128–256 MiB; see README). */
export interface ManifestChunk {
  /** Zero-based position; indexes must be contiguous 0..n-1. */
  index: number;
  /** Exact byte length of this chunk. */
  bytes: number;
  /** Lowercase hex SHA-256 of this chunk's bytes. */
  sha256: string;
  /** HTTPS URL. Must never contain PHI, credentials, or a user identifier. */
  url: string;
}

/** Mirrors ModelManifest in @medora/contracts. */
export interface ModelManifest {
  modelId: string;
  revision: string;
  /** Minimum LiteRT-LM runtime version, semver. Floor is 0.20.1 (PRD §4). */
  runtimeMinVersion: string;
  /** Exact total byte count; must equal the sum of chunk bytes. */
  downloadBytes: number;
  /** Lowercase hex SHA-256 of the whole assembled model file. */
  sha256: string;
  chunks: ManifestChunk[];
  /** HAI-DEF license notice shown to the user before download consent. */
  licenseNotice: string;
  policyVersion: string;
  supportedFeatures: SupportedFeature[];
  /** ISO-8601 datetime the manifest was signed. */
  signedAt: string;
  /** Base64 Ed25519 signature over canonicalizeManifestForSigning(manifest). */
  signature: string;
  /** Signed safety revocation flag. Enforced as soon as it is seen online. */
  revoked: boolean;
}

export interface DownloadOptions {
  /** Only download on unmetered Wi-Fi. Takes precedence over allowMetered. */
  requireWifi: boolean;
  /** Allow metered (cellular / metered Wi-Fi) transfer. Ignored if requireWifi. */
  allowMetered: boolean;
  /**
   * The user explicitly consented to this download after seeing its size.
   * The bridge refuses to start without it — no silent multi-GB downloads.
   */
  userConsented: boolean;
  /** The user accepted manifest.licenseNotice. Refused otherwise. */
  licenseAccepted: boolean;
}

export type InstalledModelState = "active" | "rollback" | "revoked";

/** Mirrors InstalledModel in @medora/contracts, plus lifecycle bookkeeping. */
export interface InstalledModelRecord {
  modelId: string;
  revision: string;
  bytes: number;
  sha256: string;
  installedAt: string;
  runtimeMinVersion: string;
  policyVersion: string;
  state: InstalledModelState;
  /**
   * Path relative to the module's private model store. Never an absolute
   * path across the bridge; native resolves it inside its own sandbox dir.
   */
  relativePath: string;
  /** ISO datetime of the last successful online revocation check, if any. */
  lastRevocationCheckAt?: string;
  /** ISO datetime this revision was revoked, when state === "revoked". */
  revokedAt?: string;
}

/** Mirrors the downloadProgress EngineEvent in @medora/contracts. */
export interface DownloadProgressEvent {
  type: "downloadProgress";
  modelId: string;
  receivedBytes: number;
  totalBytes: number;
}

export type DownloadPauseReason =
  | "user"
  | "network_unavailable"
  | "wifi_required"
  | "low_storage"
  | "app_restarted";

export type DownloadState =
  | { status: "idle"; modelId: string }
  | { status: "checking_storage"; modelId: string }
  | {
      status: "downloading";
      modelId: string;
      revision: string;
      receivedBytes: number;
      totalBytes: number;
    }
  | {
      status: "paused";
      modelId: string;
      revision: string;
      reason: DownloadPauseReason;
      receivedBytes: number;
      totalBytes: number;
    }
  | { status: "verifying"; modelId: string; revision: string }
  | { status: "installing"; modelId: string; revision: string }
  | { status: "ready"; modelId: string; installed: InstalledModelRecord }
  | { status: "cancelled"; modelId: string; revision: string }
  | {
      status: "error";
      modelId: string;
      code: EngineErrorCode;
      message: string;
      retryable: boolean;
    };

export interface DownloadStateEvent {
  type: "downloadStateChanged";
  state: DownloadState;
}

export interface ReleaseKeyStatus {
  /** True while the embedded key is still the REPLACE_BEFORE_RELEASE placeholder. */
  isPlaceholder: boolean;
  /** SHA-256 hex fingerprint of the embedded public key, or null if placeholder. */
  fingerprintSha256: string | null;
}

/** Typed error thrown by every bridge function. `code` is stable API. */
export class ModelDownloadError extends Error {
  readonly code: EngineErrorCode;
  readonly retryable: boolean;

  constructor(code: EngineErrorCode, message: string, retryable = false) {
    super(message);
    this.name = "ModelDownloadError";
    this.code = code;
    this.retryable = retryable;
  }
}
