/**
 * Adapter over Team B's native secure-vault bridge
 * (`apps/mobile/modules/secure-vault/src/{index,types}.ts`).
 *
 * Architecture decision (final): keys stay native. This layer never
 * generates, receives (except the single SQLCipher reveal below), stores, or
 * logs raw key material:
 * - File encryption/decryption happen inside the native module via
 *   `encryptFile({ vaultId, sourcePath, destinationPath, ... })` /
 *   `decryptFile({ vaultId, sourcePath, destinationPath })`. There is no
 *   raw-key parameter anywhere in this layer.
 * - The SQLCipher key is obtained only via
 *   `revealDatabaseKeyForSqlCipher(vaultId, reason)` after an explicit
 *   biometric gate (`unlockVault`), is held by the caller in a local
 *   variable only long enough to run `PRAGMA key`, and is never persisted
 *   in JS state, SecureStore, or anywhere else.
 * - Wrapped keys live in the platform key store (iOS Keychain / Secure
 *   Enclave, Android Keystore) under native control.
 *
 * NON-PRODUCTION fallback: on web / Expo Go / any build where the native
 * module is absent, this layer reports `non_production_fallback` status and
 * refuses to store real records. Only clearly-labeled synthetic/demo data
 * may use the in-memory fallback. Nothing here silently falls back to
 * plaintext persistence.
 */

import * as nativeBridge from "../../modules/secure-vault/src/index";
import {
  assertVaultId,
  SecureVaultError,
  type BackupExclusionResult,
  type BiometricGateResult,
  type BiometricGateStatus,
  type DecryptFileRequest,
  type DecryptFileResult,
  type EncryptFileRequest,
  type EncryptFileResult,
  type EnsureVaultOptions,
  type KeyState,
  type SecureVaultErrorCode,
  type VaultId,
} from "../../modules/secure-vault/src/index";

export { SecureVaultError };
export type {
  BackupExclusionResult,
  BiometricGateResult,
  BiometricGateStatus,
  DecryptFileRequest,
  DecryptFileResult,
  EncryptFileRequest,
  EncryptFileResult,
  EnsureVaultOptions,
  KeyState,
  SecureVaultErrorCode,
  VaultId,
};

/* ------------------------------------------------------------------ */
/* Service status (exported for UI: honest unavailable state)          */
/* ------------------------------------------------------------------ */

export type VaultMode = "native" | "non_production_fallback";

export interface VaultServiceStatus {
  /** "native" only when Team B's SecureVault module is present in this build. */
  mode: VaultMode;
  /** Active opaque vault id (never a patient name / PHI). */
  vaultId: VaultId;
  nativeAvailable: boolean;
  /** True only when native AES-256-GCM file encryption is actually available. */
  encryptionAvailable: boolean;
  /**
   * True only in native mode. In the NON-PRODUCTION fallback real records
   * must be refused; only synthetic/demo data may be stored (in memory).
   * The database layer additionally requires a SQLCipher cipher_version
   * proof before it reports real-record storage as available.
   */
  canStoreRealRecords: boolean;
  /** False in the fallback: demo/preview only, never production. */
  production: boolean;
  /** Short UI label, safe to display verbatim. */
  label: string;
  /** Longer honest explanation, safe to display verbatim. */
  message: string;
}

/** Thrown when the native vault IS present but the encrypted database cannot be opened (gate denied, biometrics not enrolled, SQLCipher unavailable). Distinct from the NON-PRODUCTION fallback.
 */
export class VaultUnavailableError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "VaultUnavailableError";
    this.code = code;
  }
}

/** Thrown when real (non-synthetic) data is offered to the fallback. */
export class NonProductionFallbackError extends Error {
  readonly code = "non_production_fallback" as const;
  constructor(
    message = "NON-PRODUCTION fallback: the encrypted native vault is unavailable in this build, so real records cannot be stored. Only synthetic demo data is allowed here.",
  ) {
    super(message);
    this.name = "NonProductionFallbackError";
  }
}

/* ------------------------------------------------------------------ */
/* Active vault selection                                              */
/* ------------------------------------------------------------------ */

/**
 * Default vault for existing callers that do not yet select a vault.
 * Guest and clinician data must live in separate vaults: the app layer
 * should call `setActiveVaultId(vaultIdForRole(role, profileId))` whenever
 * the signed-in role/profile changes (see worker report: caller impact).
 */
export const DEFAULT_VAULT_ID: VaultId = assertVaultId("guest");

let activeVaultId: VaultId = DEFAULT_VAULT_ID;
let activeRequireBiometric = true;

export function getActiveVaultId(): VaultId {
  return activeVaultId;
}

/**
 * Select the active vault. Switching vaults does not migrate data; the
 * database layer detects the change and reopens the per-vault database
 * (prompting through the biometric gate) instead of reusing the old handle.
 */
export function setActiveVaultId(
  vaultId: string,
  options: EnsureVaultOptions = {},
): VaultId {
  activeVaultId = assertVaultId(vaultId);
  if (typeof options.requireBiometric === "boolean") {
    activeRequireBiometric = options.requireBiometric;
  }
  return activeVaultId;
}

/**
 * Map an app role (+ opaque profile id) to a vault id. Profile ids that do
 * not fit the vault-id pattern are dropped rather than embedded, so a name
 * or other PHI can never leak into a vault id.
 */
export function vaultIdForRole(
  role: "guest" | "patient" | "clinician",
  profileId?: string | null,
): VaultId {
  if (role === "guest") return assertVaultId("guest");
  const suffix =
    profileId && /^[A-Za-z0-9-]{1,64}$/.test(profileId) ? `:${profileId}` : "";
  return assertVaultId(`${role}${suffix}`);
}

function resolveVaultId(vaultId?: string): VaultId {
  return vaultId === undefined ? activeVaultId : assertVaultId(vaultId);
}

/* ------------------------------------------------------------------ */
/* Optional native probes (biometric enrollment, sqlite file presence) */
/* ------------------------------------------------------------------ */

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

interface LocalAuthenticationModule {
  hasHardwareAsync(): Promise<boolean>;
  isEnrolledAsync(): Promise<boolean>;
}

interface FileSystemModule {
  documentDirectory: string | null;
  getInfoAsync(uri: string): Promise<{ exists: boolean }>;
}

/**
 * True only when the device reports biometric hardware AND enrolled
 * biometrics. Simulators/devices without Face ID/Touch ID enrollment
 * return false, so the vault must be created without a biometric gate
 * (keys still live only in the native platform key store and SQLite is
 * still SQLCipher).
 */
export async function isBiometricEnrolled(): Promise<boolean> {
  const auth = optionalRequire<LocalAuthenticationModule>(() =>
    require("expo-local-authentication"),
  );
  if (!auth) return false;
  try {
    return (await auth.hasHardwareAsync()) && (await auth.isEnrolledAsync());
  } catch {
    return false;
  }
}

/** Per-vault database file name (shared with db/database.ts). */
export function sqliteDatabaseFileNameForVault(vaultId: string): string {
  return `medora-${vaultId.replace(/[^A-Za-z0-9_-]/g, "_")}.db`;
}

/**
 * True when a SQLCipher database file already exists on disk for this
 * vault. Conservative: returns true when the filesystem API is absent, so
 * a possible real vault is never destroyed by the recovery path.
 */
export async function isVaultDatabaseFilePresent(vaultId: string): Promise<boolean> {
  const fs =
    optionalRequire<FileSystemModule>(() => require("expo-file-system/legacy")) ??
    optionalRequire<FileSystemModule>(() => require("expo-file-system"));
  if (!fs || !fs.documentDirectory) return true;
  const base = fs.documentDirectory.endsWith("/")
    ? fs.documentDirectory
    : `${fs.documentDirectory}/`;
  const name = sqliteDatabaseFileNameForVault(vaultId);
  for (const suffix of ["", "-wal", "-shm"]) {
    try {
      const info = await fs.getInfoAsync(`${base}SQLite/${name}${suffix}`);
      if (info?.exists) return true;
    } catch {
      /* treat probe failure as absent for this file */
    }
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Availability + status                                               */
/* ------------------------------------------------------------------ */

export function isNativeVaultAvailable(): boolean {
  try {
    return nativeBridge.isSecureVaultAvailable();
  } catch {
    return false;
  }
}

export function getVaultServiceStatus(vaultId?: string): VaultServiceStatus {
  const id = resolveVaultId(vaultId);
  if (isNativeVaultAvailable()) {
    return {
      mode: "native",
      vaultId: id,
      nativeAvailable: true,
      encryptionAvailable: true,
      canStoreRealRecords: true,
      production: true,
      label: "Encrypted vault available",
      message:
        "Records are encrypted on this device with per-vault keys held in the platform key store. Biometric unlock is required to open the vault.",
    };
  }
  return {
    mode: "non_production_fallback",
    vaultId: id,
    nativeAvailable: false,
    encryptionAvailable: false,
    canStoreRealRecords: false,
    production: false,
    label: "NON-PRODUCTION DEMO — encrypted vault unavailable",
    message:
      "This build has no native encrypted vault (web, Expo Go, or missing native module). Real records cannot be stored here; only clearly labeled synthetic demo data works, in memory only, and is lost on reload.",
  };
}

/* ------------------------------------------------------------------ */
/* Synthetic/demo context (the only data the fallback may hold)        */
/* ------------------------------------------------------------------ */

let syntheticDemoDepth = 0;

/** True while seedDemoData() (or an equivalent synthetic-only flow) runs. */
export function isSyntheticDemoContext(): boolean {
  return syntheticDemoDepth > 0;
}

/**
 * Run `fn` as a synthetic/demo-only flow. Repository and vault writes made
 * inside are treated as synthetic for fallback gating. Callers must only
 * wrap flows that write clearly-labeled synthetic data.
 */
export async function withSyntheticDemoData<T>(fn: () => Promise<T>): Promise<T> {
  syntheticDemoDepth += 1;
  try {
    return await fn();
  } finally {
    syntheticDemoDepth -= 1;
  }
}

/** Throw unless the native vault can store real records. */
export function assertCanStoreRealRecords(vaultId?: string): void {
  if (!getVaultServiceStatus(vaultId).canStoreRealRecords) {
    throw new NonProductionFallbackError();
  }
}

/**
 * Throw when a record offered for storage is real data but only the
 * NON-PRODUCTION fallback is available. Synthetic-labeled records and
 * writes inside `withSyntheticDemoData` are allowed in the fallback.
 */
export function assertCanStoreRecord(options: {
  synthetic?: boolean;
  vaultId?: string;
} = {}): void {
  if (options.synthetic === true || isSyntheticDemoContext()) return;
  assertCanStoreRealRecords(options.vaultId);
}

/* ------------------------------------------------------------------ */
/* Native operations (exact Team B TS API; no raw keys)                */
/* ------------------------------------------------------------------ */

/**
 * Ensure wrapped key material exists for the vault. Returns null in the
 * NON-PRODUCTION fallback (no keys are created in JS, ever).
 */
export async function ensureNativeVault(
  vaultId?: string,
  options: EnsureVaultOptions = {},
): Promise<KeyState | null> {
  if (!isNativeVaultAvailable()) return null;
  const id = resolveVaultId(vaultId);
  // Explicit boolean wins; otherwise only require biometrics when this
  // device actually has biometrics enrolled. A vault created with
  // requireBiometric: true on a device without enrollment can never be
  // unlocked. requireBiometric: false still keeps the random key inside the
  // native platform key store (never JS/SecureStore) and SQLite still runs
  // SQLCipher (proven via PRAGMA cipher_version in db/database.ts).
  const requireBiometric =
    typeof options.requireBiometric === "boolean"
      ? options.requireBiometric
      : activeRequireBiometric && (await isBiometricEnrolled());
  return nativeBridge.ensureVault(id, { requireBiometric });
}

export async function getNativeKeyState(vaultId?: string): Promise<KeyState | null> {
  if (!isNativeVaultAvailable()) return null;
  return nativeBridge.getKeyState(resolveVaultId(vaultId));
}

/**
 * Biometric gate: prompt (when the vault requires it) and unwrap keys into
 * native memory. Returns null in the fallback, where there is no gate and
 * no protection to claim.
 */
export async function unlockNativeVault(
  reason: string,
  vaultId?: string,
): Promise<BiometricGateResult | null> {
  if (!isNativeVaultAvailable()) return null;
  const id = resolveVaultId(vaultId);
  await ensureNativeVault(id);
  return nativeBridge.unlockVault(id, reason);
}

export function isGateSuccess(result: BiometricGateResult | null): boolean {
  return result?.status === "authenticated" || result?.status === "no_auth_required";
}

const GATE_STATUS_TO_CODE: Record<BiometricGateStatus, SecureVaultErrorCode> = {
  authenticated: "unknown",
  no_auth_required: "unknown",
  denied: "biometric_denied",
  cancelled: "cancelled",
  unavailable: "biometric_unavailable",
  not_enrolled: "biometric_not_enrolled",
  lockout: "biometric_lockout",
  enrollment_changed: "enrollment_changed",
};

export function gateFailureError(result: BiometricGateResult): SecureVaultError {
  return new SecureVaultError(
    GATE_STATUS_TO_CODE[result.status] ?? "biometric_denied",
    `Vault unlock was not completed (${result.status}). Records stay encrypted and locked.`,
  );
}

/** Zeroise unwrapped keys in native memory. No-op in the fallback. */
export async function lockNativeVault(vaultId?: string): Promise<void> {
  if (!isNativeVaultAvailable()) return;
  await nativeBridge.lockVault(resolveVaultId(vaultId));
}

/**
 * Destroy wrapped key material (crypto-shredding). Containers and the
 * SQLCipher database become permanently unreadable. No-op in the fallback,
 * where no keys exist.
 */
export async function destroyNativeVault(vaultId?: string): Promise<void> {
  if (!isNativeVaultAvailable()) return;
  await nativeBridge.destroyVault(resolveVaultId(vaultId));
}

export async function getNativeVaultDirectory(vaultId?: string): Promise<string> {
  if (!isNativeVaultAvailable()) {
    throw new NonProductionFallbackError();
  }
  return nativeBridge.getVaultDirectory(resolveVaultId(vaultId));
}

/** Encrypt a sandbox file into the vault. The file key never leaves native code. */
export async function encryptVaultFile(
  request: EncryptFileRequest,
): Promise<EncryptFileResult> {
  if (!isNativeVaultAvailable()) {
    throw new NonProductionFallbackError();
  }
  return nativeBridge.encryptFile(request);
}

/** Decrypt a vault container to a sandbox plaintext path. Caller secure-deletes it. */
export async function decryptVaultFile(
  request: DecryptFileRequest,
): Promise<DecryptFileResult> {
  if (!isNativeVaultAvailable()) {
    throw new NonProductionFallbackError();
  }
  return nativeBridge.decryptFile(request);
}

export async function secureDeleteNativeFile(path: string): Promise<void> {
  if (!isNativeVaultAvailable()) return;
  await nativeBridge.secureDelete(path);
}

export async function applyNativeBackupExclusion(
  path: string,
): Promise<BackupExclusionResult | null> {
  if (!isNativeVaultAvailable()) return null;
  return nativeBridge.applyBackupExclusion(path);
}

/**
 * Acquire the SQLCipher key for opening the per-vault database.
 *
 * Sequence: ensureVault -> unlockVault (biometric gate) ->
 * revealDatabaseKeyForSqlCipher(vaultId, reason). Returns null only in the
 * NON-PRODUCTION fallback. Throws a typed SecureVaultError when the gate
 * is denied/cancelled/unavailable or the vault is invalidated.
 *
 * The returned hex key is the single raw-key bridge crossing. The caller
 * must hold it in a local variable only, use it immediately for
 * `PRAGMA key`, then drop the reference. Never log or persist it.
 */
export async function acquireDatabaseKeyForSqlCipher(
  reason: string,
  vaultId?: string,
): Promise<string | null> {
  if (!isNativeVaultAvailable()) return null;
  const id = resolveVaultId(vaultId);
  const existingState = await nativeBridge.getKeyState(id);
  if (existingState.status === "absent") {
    await ensureNativeVault(id);
  }
  let gate: BiometricGateResult | null = null;
  let unlockError: unknown = null;
  try {
    gate = await nativeBridge.unlockVault(id, reason);
  } catch (err) {
    unlockError = err;
  }
  const unlockCode = (unlockError as { code?: unknown } | null)?.code;
  const recoverableEmptyKey =
    (gate !== null &&
      (gate.status === "not_enrolled" ||
        gate.status === "unavailable" ||
        gate.status === "enrollment_changed")) ||
    unlockCode === "key_invalidated" ||
    unlockCode === "key_not_found" ||
    unlockCode === "enrollment_changed";
  if (
    recoverableEmptyKey &&
    existingState.status !== "absent" &&
    !(await isVaultDatabaseFilePresent(id))
  ) {
    // An empty vault (no DB file ever created on disk) has a stale/unusable
    // key (e.g. simulator rebuild or biometrics never enrolled). Recreate it
    // cleanly without losing any data; if a DB file DOES exist we never touch it.
    await nativeBridge.destroyVault(id);
    await ensureNativeVault(id);
    unlockError = null;
    gate = await nativeBridge.unlockVault(id, reason);
  }
  if (unlockError) throw unlockError;
  if (!gate || !isGateSuccess(gate)) {
    throw gate
      ? gateFailureError(gate)
      : new SecureVaultError("unknown", "Vault unlock did not return a gate result.");
  }
  const key = await nativeBridge.revealDatabaseKeyForSqlCipher(id, reason);
  if (!/^[a-f0-9]{64}$/i.test(key)) {
    // Never echo the value; a malformed reveal is a native contract breach.
    throw new SecureVaultError(
      "unknown",
      "Native vault returned a malformed database key; refusing to open the database.",
    );
  }
  return key.toLowerCase();
}
