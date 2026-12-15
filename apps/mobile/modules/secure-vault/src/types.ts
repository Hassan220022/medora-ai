/**
 * Secure vault bridge types (application contract, not a vendor API).
 *
 * Security invariants enforced by the native implementations:
 * - Each vault owns two independent random 256-bit keys (file key + SQLCipher
 *   database key), generated on device and wrapped by the platform key store
 *   (iOS Keychain / Secure Enclave, Android Keystore). Raw keys never cross
 *   this bridge except `revealDatabaseKeyForSqlCipher`, which is biometric
 *   gated and exists only because expo-sqlite needs the key to open SQLCipher.
 * - Guest and clinician data live in separate vaults with separate keys.
 * - No PHI in logs, errors, file names, or caches. `vaultId` must be an opaque
 *   identifier (e.g. "guest", "clinician:<uuid>") — never a patient name.
 */

/** Opaque vault identifier. Pattern enforced in TS and again natively. */
export type VaultId = string & { readonly __vaultIdBrand?: unique symbol };

export const VAULT_ID_PATTERN = /^[a-z][a-z0-9_-]{0,31}(:[A-Za-z0-9-]{1,64})?$/;

export function assertVaultId(value: string): VaultId {
  if (!VAULT_ID_PATTERN.test(value)) {
    throw new SecureVaultError(
      "invalid_argument",
      "vaultId must be an opaque id like 'guest' or 'clinician:<uuid>'; never embed names or PHI.",
    );
  }
  return value as VaultId;
}

export type SecureVaultErrorCode =
  | "invalid_argument"
  | "unsupported"
  | "vault_not_found"
  | "key_not_found"
  | "key_invalidated"
  | "enrollment_changed"
  | "biometric_denied"
  | "biometric_unavailable"
  | "biometric_not_enrolled"
  | "biometric_lockout"
  | "vault_locked"
  | "vault_mismatch"
  | "malformed_container"
  | "authentication_failed"
  | "path_outside_sandbox"
  | "low_storage"
  | "io_error"
  | "cancelled"
  | "unknown";

export class SecureVaultError extends Error {
  readonly code: SecureVaultErrorCode;
  constructor(code: SecureVaultErrorCode, message: string) {
    super(message);
    this.name = "SecureVaultError";
    this.code = code;
  }
}

export type KeyStateStatus =
  | "absent" // no wrapped key material for this vault
  | "locked" // wrapped keys exist, not unwrapped in memory
  | "unlocked" // keys unwrapped in native memory until lockVault()/process death
  | "invalidated"; // wrapping key destroyed (biometric enrollment change / keystore wipe)

export interface KeyState {
  vaultId: VaultId;
  status: KeyStateStatus;
  /** True when the wrapping key requires biometric (or device credential) auth. */
  authRequired: boolean;
  /** True when unwrap is bound to the current biometric enrollment set. */
  enrollmentBound: boolean;
  /** "secure_enclave" | "keychain" | "android_keystore" | "android_strongbox" | "none" */
  wrapping: string;
  createdAt?: string;
}

export type BiometricGateStatus =
  | "authenticated"
  | "denied"
  | "cancelled"
  | "unavailable"
  | "not_enrolled"
  | "lockout"
  | "enrollment_changed"
  | "no_auth_required";

export interface BiometricGateResult {
  status: BiometricGateStatus;
  /** e.g. "face_id" | "touch_id" | "fingerprint" | "face" | "device_credential" | "none" */
  method: string;
}

export interface EnsureVaultOptions {
  /**
   * When true (default), unwrapping requires biometric authentication bound to
   * the current enrollment set: adding/removing a fingerprint or face
   * invalidates the wrapping key and the vault becomes unrecoverable without an
   * encrypted export. When false, the wrapping key still lives in the platform
   * key store but does not prompt (guest vault convenience mode).
   */
  requireBiometric?: boolean;
}

export interface EncryptFileRequest {
  vaultId: VaultId;
  /** Absolute path or file:// URI inside the app sandbox (import staging copy). */
  sourcePath: string;
  /** Destination container path inside the vault directory. Must not exist. */
  destinationPath: string;
  /** Secure-delete the plaintext source after the container is durably written. */
  deleteSourceAfterSuccess?: boolean;
}

export interface EncryptFileResult {
  destinationPath: string;
  plaintextBytes: number;
  containerBytes: number;
  chunkCount: number;
  /** SHA-256 (hex) of the plaintext, computed while streaming. Safe to store. */
  sha256Plaintext: string;
}

export interface DecryptFileRequest {
  vaultId: VaultId;
  sourcePath: string;
  /** Plaintext destination inside the sandbox. Must not exist. Caller deletes after use. */
  destinationPath: string;
}

export interface DecryptFileResult {
  destinationPath: string;
  plaintextBytes: number;
  chunkCount: number;
  sha256Plaintext: string;
}

export interface BackupExclusionResult {
  path: string;
  /** iOS: isExcludedFromBackup set. Android: path is under noBackupFilesDir. */
  excludedFromBackup: boolean;
  /** iOS file protection class applied, or "android_private" / "none". */
  protection: string;
}

/** Native module surface implemented identically by Swift and Kotlin. */
export interface SecureVaultNativeModule {
  isAvailable(): boolean;
  getVaultDirectory(vaultId: string): Promise<string>;
  ensureVault(vaultId: string, requireBiometric: boolean): Promise<KeyState>;
  getKeyState(vaultId: string): Promise<KeyState>;
  unlockVault(vaultId: string, reason: string): Promise<BiometricGateResult>;
  lockVault(vaultId: string): Promise<void>;
  encryptFile(request: EncryptFileRequest): Promise<EncryptFileResult>;
  decryptFile(request: DecryptFileRequest): Promise<DecryptFileResult>;
  revealDatabaseKeyForSqlCipher(vaultId: string, reason: string): Promise<string>;
  secureDelete(path: string): Promise<void>;
  applyBackupExclusion(path: string): Promise<BackupExclusionResult>;
  destroyVault(vaultId: string): Promise<void>;
}
