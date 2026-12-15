/**
 * App-lock and vault-key lifecycle, on Team B's native architecture.
 *
 * Keys stay native: per-vault file + SQLCipher keys are generated on device
 * and wrapped by the platform key store inside
 * `apps/mobile/modules/secure-vault`. This module never generates, reads,
 * caches, or persists raw key material — in particular there is no
 * JS-generated database key in SecureStore anymore. The only raw-key
 * crossing is `revealDatabaseKeyForSqlCipher` inside
 * `acquireDatabaseKeyForSqlCipher` (see nativeVault.ts), consumed
 * immediately by db/database.ts for `PRAGMA key` and never retained.
 *
 * Legacy cleanup: earlier Team A builds stored a JS-generated key in
 * SecureStore under `medora.vaultKey.v1`. That value is never read here;
 * it is deleted on first vault use / wipe so no raw key remains in
 * SecureStore. (Data encrypted under that legacy key is not migrated; it
 * was pre-release synthetic/dev data only.)
 *
 * NON-PRODUCTION fallback (web / Expo Go / native module absent): no keys
 * exist, `ensureVaultReady()` is false, and the service status reports
 * `non_production_fallback`. Only synthetic/demo data may be stored, in
 * memory. Unlocking in the fallback merely reopens the demo session; it is
 * not biometric protection and UI must show the fallback status.
 */

import {
  destroyNativeVault,
  ensureNativeVault,
  getActiveVaultId,
  getNativeKeyState,
  isGateSuccess,
  isNativeVaultAvailable,
  lockNativeVault,
  unlockNativeVault,
  type KeyState,
  type VaultServiceStatus,
} from "./nativeVault";

export {
  getActiveVaultId,
  getVaultServiceStatus,
  setActiveVaultId,
  vaultIdForRole,
  NonProductionFallbackError,
  type VaultMode,
  type VaultServiceStatus,
} from "./nativeVault";

declare const require: (id: string) => unknown;

interface SecureStoreModule {
  deleteItemAsync(key: string): Promise<void>;
}

interface LocalAuthenticationModule {
  hasHardwareAsync(): Promise<boolean>;
  isEnrolledAsync(): Promise<boolean>;
}

interface ExpoCryptoModule {
  getRandomBytes(byteCount: number): Uint8Array;
}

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

/** Legacy Team A SecureStore entry. Deleted, never read or written. */
const LEGACY_VAULT_KEY_NAME = "medora.vaultKey.v1";
let legacyKeyCleanupDone = false;

async function deleteLegacySecureStoreKey(): Promise<void> {
  if (legacyKeyCleanupDone) return;
  legacyKeyCleanupDone = true;
  const store = optionalRequire<SecureStoreModule>(() => require("expo-secure-store"));
  if (!store || typeof store.deleteItemAsync !== "function") return;
  try {
    await store.deleteItemAsync(LEGACY_VAULT_KEY_NAME);
  } catch {
    /* SecureStore unavailable (web); nothing to clean */
  }
}

let locked = false;

/* ---------- random ids (never key material) ---------- */

function randomBytes(byteCount: number): Uint8Array | null {
  const expoCrypto = optionalRequire<ExpoCryptoModule>(() => require("expo-crypto"));
  if (expoCrypto && typeof expoCrypto.getRandomBytes === "function") {
    try {
      const bytes = expoCrypto.getRandomBytes(byteCount);
      if (bytes && bytes.length === byteCount) return bytes;
    } catch {
      /* fall through to WebCrypto */
    }
  }
  const webCrypto = (globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } }).crypto;
  if (webCrypto && typeof webCrypto.getRandomValues === "function") {
    const bytes = new Uint8Array(byteCount);
    webCrypto.getRandomValues(bytes);
    return bytes;
  }
  return null;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/** Generate a fresh random UUID v4 from a CSPRNG. Null if none. Ids only. */
export function randomUuid(): string | null {
  const bytes = randomBytes(16);
  if (!bytes) return null;
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/* ---------- vault readiness (no raw key ever returned) ---------- */

/**
 * Ensure the active vault's wrapped keys exist natively.
 * Returns true only when the native vault is present and usable.
 * Returns false in the NON-PRODUCTION fallback and while the app is locked.
 * Never returns key material.
 */
export async function ensureVaultReady(): Promise<boolean> {
  if (locked) return false;
  await deleteLegacySecureStoreKey();
  if (!isNativeVaultAvailable()) return false;
  try {
    const state = await ensureNativeVault(getActiveVaultId());
    return state !== null && state.status !== "absent" && state.status !== "invalidated";
  } catch {
    return false;
  }
}

/**
 * @deprecated Signature changed with the native architecture: this used to
 * return the raw vault key hex (JS-generated, SecureStore-persisted). Raw
 * keys no longer cross into JS, so it now returns readiness as a boolean.
 * Existing truthiness checks (`!!key`) keep working; use
 * `ensureVaultReady()` / `getVaultServiceStatus()` in new code.
 */
export async function ensureVaultKey(): Promise<boolean> {
  return ensureVaultReady();
}

/** Native key state for the active vault; null in the fallback. */
export async function getVaultKeyState(): Promise<KeyState | null> {
  if (!isNativeVaultAvailable()) return null;
  try {
    return await getNativeKeyState(getActiveVaultId());
  } catch {
    return null;
  }
}

/* ---------- biometric gate / app lock ---------- */

export async function isBiometricAvailable(): Promise<boolean> {
  const auth = optionalRequire<LocalAuthenticationModule>(() => require("expo-local-authentication"));
  if (!auth) return false;
  try {
    return (await auth.hasHardwareAsync()) && (await auth.isEnrolledAsync());
  } catch {
    return false;
  }
}

/**
 * Unlock through the native biometric gate (`unlockVault`): prompts when
 * the vault requires biometrics and unwraps keys into native memory only.
 * Returns false when the gate is denied/cancelled/unavailable or the vault
 * is invalidated; the app stays locked.
 *
 * In the NON-PRODUCTION fallback there is no gate and nothing to protect:
 * this reopens the synthetic demo session and returns true. UI must show
 * `getVaultServiceStatus()` so this is never presented as biometric unlock.
 */
export async function unlockWithBiometrics(
  reason = "Unlock Medora AI",
): Promise<boolean> {
  await deleteLegacySecureStoreKey();
  if (!isNativeVaultAvailable()) {
    locked = false;
    return true;
  }
  try {
    const gate = await unlockNativeVault(reason, getActiveVaultId());
    if (isGateSuccess(gate)) {
      locked = false;
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

const lockHooks = new Set<() => void>();
/** Register cleanup run on lockApp (e.g. close DB, unload engine). */
export function onAppLock(hook: () => void): () => void {
  lockHooks.add(hook);
  return () => lockHooks.delete(hook);
}

/**
 * Lock the app: mark locked, run cleanup hooks (database close, engine
 * unload), and zeroise unwrapped keys in native memory via `lockVault`.
 * Awaitable; existing fire-and-forget callers keep working.
 */
export async function lockApp(): Promise<void> {
  locked = true;
  for (const hook of lockHooks) {
    try { hook(); } catch { /* cleanup must not block locking */ }
  }
  try {
    await lockNativeVault(getActiveVaultId());
  } catch {
    /* native lock is best-effort once JS state is locked; process death also locks */
  }
}

export function isLocked(): boolean {
  return locked;
}

/**
 * Destroy the active vault's wrapped keys natively (crypto-shredding) and
 * delete any legacy SecureStore key entry. Irreversible: vault containers
 * and the SQLCipher database become permanently unreadable. Callers should
 * delete container/DB files too (see deleteAllLocalData).
 */
export async function wipeKeys(): Promise<void> {
  locked = false;
  legacyKeyCleanupDone = false;
  await deleteLegacySecureStoreKey();
  await destroyNativeVault(getActiveVaultId());
}

/** Re-exported for callers that import status from the key layer. */
export type { VaultServiceStatus as VaultStatus };
