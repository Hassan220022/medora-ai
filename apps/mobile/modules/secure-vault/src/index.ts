/**
 * Medora secure vault — TS bridge over the native Swift/Kotlin module.
 * On web / Expo Go the native module is absent: every call fails with a typed
 * `unsupported` SecureVaultError instead of silently falling back to plaintext.
 */
import { requireOptionalNativeModule } from "expo-modules-core";
import {
  assertVaultId,
  SecureVaultError,
  type BackupExclusionResult,
  type BiometricGateResult,
  type DecryptFileRequest,
  type DecryptFileResult,
  type EncryptFileRequest,
  type EncryptFileResult,
  type EnsureVaultOptions,
  type KeyState,
  type SecureVaultErrorCode,
  type SecureVaultNativeModule,
  type VaultId,
} from "./types";

export * from "./types";
export * from "./format";

const native = requireOptionalNativeModule<SecureVaultNativeModule>("SecureVault");

const KNOWN_CODES: ReadonlySet<string> = new Set<SecureVaultErrorCode>([
  "invalid_argument", "unsupported", "vault_not_found", "key_not_found",
  "key_invalidated", "enrollment_changed", "biometric_denied",
  "biometric_unavailable", "biometric_not_enrolled", "biometric_lockout",
  "vault_locked", "vault_mismatch", "malformed_container",
  "authentication_failed", "path_outside_sandbox", "low_storage",
  "io_error", "cancelled", "unknown",
]);

function requireNative(): SecureVaultNativeModule {
  if (!native) {
    throw new SecureVaultError(
      "unsupported",
      "SecureVault native module is unavailable (development build required). Refusing plaintext fallback.",
    );
  }
  return native;
}

/** Normalise native coded errors; never surface raw native messages with paths/PHI. */
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof SecureVaultError) throw error;
    const code = (error as { code?: unknown })?.code;
    const mapped: SecureVaultErrorCode =
      typeof code === "string" && KNOWN_CODES.has(code)
        ? (code as SecureVaultErrorCode)
        : "unknown";
    throw new SecureVaultError(mapped, `Secure vault operation failed (${mapped}).`);
  }
}

export function isSecureVaultAvailable(): boolean {
  try {
    return native?.isAvailable() ?? false;
  } catch {
    return false;
  }
}

/** Directory the app must place vault containers in (backup-excluded natively). */
export function getVaultDirectory(vaultId: VaultId): Promise<string> {
  assertVaultId(vaultId);
  return call(() => requireNative().getVaultDirectory(vaultId));
}

export function ensureVault(vaultId: VaultId, options: EnsureVaultOptions = {}): Promise<KeyState> {
  assertVaultId(vaultId);
  return call(() => requireNative().ensureVault(vaultId, options.requireBiometric ?? true));
}

export function getKeyState(vaultId: VaultId): Promise<KeyState> {
  assertVaultId(vaultId);
  return call(() => requireNative().getKeyState(vaultId));
}

/** Prompt for biometrics (if required) and unwrap keys into native memory. */
export function unlockVault(vaultId: VaultId, reason: string): Promise<BiometricGateResult> {
  assertVaultId(vaultId);
  return call(() => requireNative().unlockVault(vaultId, reason));
}

/** Zeroise unwrapped keys in native memory. Call on lock, logout, background timeout. */
export function lockVault(vaultId: VaultId): Promise<void> {
  assertVaultId(vaultId);
  return call(() => requireNative().lockVault(vaultId));
}

export function encryptFile(request: EncryptFileRequest): Promise<EncryptFileResult> {
  assertVaultId(request.vaultId);
  return call(() =>
    requireNative().encryptFile({ deleteSourceAfterSuccess: false, ...request }),
  );
}

export function decryptFile(request: DecryptFileRequest): Promise<DecryptFileResult> {
  assertVaultId(request.vaultId);
  return call(() => requireNative().decryptFile(request));
}

/**
 * Biometric-gated reveal of the SQLCipher key (hex, 64 chars) for opening the
 * per-vault database via expo-sqlite `PRAGMA key`. The caller must not log,
 * persist, or retain the value beyond opening the database. File keys are
 * never revealed.
 */
export function revealDatabaseKeyForSqlCipher(vaultId: VaultId, reason: string): Promise<string> {
  assertVaultId(vaultId);
  return call(() => requireNative().revealDatabaseKeyForSqlCipher(vaultId, reason));
}

/** Overwrite-then-unlink a sandbox file. Best-effort on flash storage; see README. */
export function secureDelete(path: string): Promise<void> {
  return call(() => requireNative().secureDelete(path));
}

export function applyBackupExclusion(path: string): Promise<BackupExclusionResult> {
  return call(() => requireNative().applyBackupExclusion(path));
}

/**
 * Destroy wrapped key material for a vault. Containers become permanently
 * unreadable. Delete container files first if the intent is full erasure.
 */
export function destroyVault(vaultId: VaultId): Promise<void> {
  assertVaultId(vaultId);
  return call(() => requireNative().destroyVault(vaultId));
}
