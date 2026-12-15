/**
 * File vault for imported medical documents, on Team B's native
 * architecture (`apps/mobile/modules/secure-vault`).
 *
 * Native mode (development/production build with SecureVault present):
 * - Files are encrypted inside the native module with the per-vault file
 *   key (AES-256-GCM, MDVAULT1 container) via
 *   `encryptFile({ vaultId, sourcePath, destinationPath, deleteSourceAfterSuccess })`.
 *   No raw key ever crosses into JS.
 * - Containers live in the native vault directory (`getVaultDirectory`),
 *   named by opaque document id only — never title/patient.
 * - Import and read go through the biometric gate (`unlockVault`) first;
 *   a denied gate fails the import and returns null on read.
 * - Plaintext staging/preview files are secure-deleted after use.
 *
 * NON-PRODUCTION fallback (web / Expo Go / native module absent):
 * - Real records are REFUSED (`NonProductionFallbackError`). Nothing is
 *   stored unencrypted on disk as a silent fallback.
 * - Only clearly-labeled synthetic/demo files (`{ synthetic: true }` or
 *   inside `withSyntheticDemoData`) may be kept, in a session-only
 *   in-memory map under `memory-vault://` paths. Non-persistent.
 * - `getVaultServiceStatus()` surfaces this honestly for UI.
 *
 * No PHI is logged. Path traversal is rejected on every entry point.
 */

import { isLocked } from "./keys";
import {
  assertCanStoreRecord,
  decryptVaultFile,
  encryptVaultFile,
  gateFailureError,
  getActiveVaultId,
  getNativeVaultDirectory,
  getVaultServiceStatus,
  isGateSuccess,
  isNativeVaultAvailable,
  NonProductionFallbackError,
  secureDeleteNativeFile,
  unlockNativeVault,
  applyNativeBackupExclusion,
  type VaultId,
  type VaultServiceStatus,
} from "./nativeVault";
import { sha256HexSync, utf8Decode, utf8Encode } from "./sha256";

export { NonProductionFallbackError, getVaultServiceStatus };
export type { VaultServiceStatus };

declare const require: (id: string) => unknown;

interface FileSystemModule {
  documentDirectory: string | null;
  cacheDirectory: string | null;
  EncodingType: { Base64: string; UTF8: string };
  getInfoAsync(uri: string): Promise<{ exists: boolean; size?: number; isDirectory?: boolean }>;
  makeDirectoryAsync(uri: string, options?: { intermediates?: boolean }): Promise<void>;
  copyAsync(options: { from: string; to: string }): Promise<void>;
  readAsStringAsync(uri: string, options?: { encoding?: string }): Promise<string>;
  writeAsStringAsync(uri: string, contents: string, options?: { encoding?: string }): Promise<void>;
  deleteAsync(uri: string, options?: { idempotent?: boolean }): Promise<void>;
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

function fileSystem(): FileSystemModule | null {
  // SDK 54+ moved the classic API to expo-file-system/legacy; older SDKs
  // expose it from the package root. Try both.
  const legacy = optionalRequire<FileSystemModule>(() => require("expo-file-system/legacy"));
  if (legacy && typeof legacy.copyAsync === "function") return legacy;
  const root = optionalRequire<FileSystemModule>(() => require("expo-file-system"));
  if (root && typeof root.copyAsync === "function") return root;
  return null;
}

/**
 * True only when the native encrypted vault is actually present.
 * When false, the app is in the NON-PRODUCTION fallback: real records are
 * refused and only synthetic demo data is held in memory.
 * Prefer `isEncryptionAvailable()` / `getVaultServiceStatus()` in new code.
 */
export const encryptionAvailable: boolean = isNativeVaultAvailable();

export function isEncryptionAvailable(): boolean {
  return isNativeVaultAvailable();
}

export class VaultUnavailableError extends Error {
  readonly code?: string;
  constructor(message = "File vault is unavailable on this platform.", code?: string) {
    super(message);
    this.name = "VaultUnavailableError";
    this.code = code;
  }
}

export interface VaultFileOptions {
  /**
   * Mark the file as clearly-labeled synthetic/demo data. Required to use
   * the NON-PRODUCTION in-memory fallback; ignored in native mode (native
   * encryption applies either way). Never set this for real records.
   */
  synthetic?: boolean;
  /** Vault to use; defaults to the active vault (see setActiveVaultId). */
  vaultId?: string;
}

/* ---------- base64 helpers (no Buffer/atob dependency) ---------- */

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, "");
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64.indexOf(clean[i]);
    const b = B64.indexOf(clean[i + 1] ?? "=");
    const c = clean[i + 2] === "=" || clean[i + 2] === undefined ? -1 : B64.indexOf(clean[i + 2]);
    const d = clean[i + 3] === "=" || clean[i + 3] === undefined ? -1 : B64.indexOf(clean[i + 3]);
    out.push(((a << 2) | (b >> 4)) & 0xff);
    if (c >= 0) out.push((((b & 0x0f) << 4) | (c >> 2)) & 0xff);
    if (d >= 0) out.push((((c & 0x03) << 6) | d) & 0xff);
  }
  return new Uint8Array(out);
}

/* ---------- path safety ---------- */

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function assertSafeId(id: string, label: string): void {
  if (!SAFE_ID.test(id) || id.includes("..")) {
    throw new VaultUnavailableError(`Invalid ${label}.`);
  }
}

function fileNameFromUri(uri: string): string {
  const withoutQuery = uri.split(/[?#]/)[0];
  const last = withoutQuery.split("/").pop() ?? "document";
  let decoded = last;
  try {
    decoded = decodeURIComponent(last);
  } catch {
    /* keep raw */
  }
  const safe = decoded.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "");
  return safe.length > 0 ? safe : "document";
}

function joinPath(dir: string, name: string): string {
  return dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`;
}

function assertSandboxPath(path: string): void {
  if (path.includes("..") || path.includes("\0")) {
    throw new VaultUnavailableError("Refusing to access a path outside the vault.");
  }
}

/* ---------- web / in-memory synthetic fallback (non-persistent) ---------- */

const memoryVault = new Map<string, Uint8Array>();
const MEMORY_PREFIX = "memory-vault://";

async function readSourceBytes(sourceUri: string): Promise<Uint8Array | null> {
  const fs = fileSystem();
  if (fs && !sourceUri.startsWith("blob:") && !sourceUri.startsWith("data:")) {
    try {
      const base64 = await fs.readAsStringAsync(sourceUri, {
        encoding: fs.EncodingType.Base64,
      });
      return base64ToBytes(base64);
    } catch {
      return null;
    }
  }
  const fetchFn = (globalThis as { fetch?: (u: string) => Promise<{ arrayBuffer(): Promise<ArrayBuffer> }> }).fetch;
  if (fetchFn) {
    try {
      const response = await fetchFn(sourceUri);
      return new Uint8Array(await response.arrayBuffer());
    } catch {
      return null;
    }
  }
  return null;
}

/* ---------- native gate ---------- */

async function unlockOrThrow(vaultId: VaultId, reason: string): Promise<void> {
  if (isLocked()) {
    throw new VaultUnavailableError(
      "Medora is locked. Unlock with biometrics to open the encrypted vault.",
      "vault_locked",
    );
  }
  const gate = await unlockNativeVault(reason, vaultId);
  if (!isGateSuccess(gate)) {
    const error = gate ? gateFailureError(gate) : new NonProductionFallbackError();
    throw new VaultUnavailableError(error.message, error.code);
  }
}

let tempCounter = 0;
function tempName(prefix: string): string {
  tempCounter += 1;
  return `.${prefix}-${Date.now()}-${tempCounter}.tmp`;
}

/* ---------- public API ---------- */

/** SHA-256 hex digest. Pure-TS implementation; see sha256.ts. */
export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  return sha256HexSync(data);
}

/**
 * Copy an imported file into the encrypted vault under the given document
 * id. Returns the container path, SHA-256 of the ORIGINAL plaintext bytes,
 * and plaintext size (all reported by the native module in native mode).
 *
 * In the NON-PRODUCTION fallback this refuses real files; synthetic/demo
 * files (`options.synthetic`) are held in memory only.
 */
export async function vaultImportFile(
  sourceUri: string,
  documentId: string,
  options: VaultFileOptions = {},
): Promise<{ vaultPath: string; sha256: string; bytes: number }> {
  assertSafeId(documentId, "document id");
  const vaultId = (options.vaultId ?? getActiveVaultId()) as VaultId;

  if (!isNativeVaultAvailable()) {
    // Refuse real records in the fallback; synthetic demo only, in memory.
    assertCanStoreRecord({ synthetic: options.synthetic, vaultId });
    const plaintext = await readSourceBytes(sourceUri);
    if (!plaintext) {
      throw new VaultUnavailableError("Could not read the selected file.");
    }
    const vaultPath = `${MEMORY_PREFIX}${documentId}/${fileNameFromUri(sourceUri)}`;
    memoryVault.set(vaultPath, plaintext);
    return { vaultPath, sha256: sha256HexSync(plaintext), bytes: plaintext.length };
  }

  const fs = fileSystem();
  if (!fs) {
    throw new VaultUnavailableError("File system is unavailable; refusing unencrypted import.");
  }
  await unlockOrThrow(vaultId, "Unlock Medora to import this document");
  const vaultDir = await getNativeVaultDirectory(vaultId);
  await fs.makeDirectoryAsync(vaultDir, { intermediates: true }).catch(() => undefined);

  // Stage a plaintext copy inside the vault directory (backup-excluded
  // natively), encrypt it in native code, and secure-delete the staging
  // copy on success. The source may be a content:// / picker URI that the
  // native module cannot read directly.
  const stagingPath = joinPath(vaultDir, tempName(`import-${documentId}`));
  const destinationPath = joinPath(vaultDir, `${documentId}.mdvault`);
  await fs.copyAsync({ from: sourceUri, to: stagingPath });
  try {
    const existing = await fs.getInfoAsync(destinationPath).catch(() => ({ exists: false }));
    if (existing.exists) await secureDeleteNativeFile(destinationPath);
    const result = await encryptVaultFile({
      vaultId,
      sourcePath: stagingPath,
      destinationPath,
      deleteSourceAfterSuccess: true,
    });
    return {
      vaultPath: result.destinationPath,
      sha256: result.sha256Plaintext,
      bytes: result.plaintextBytes,
    };
  } catch (error) {
    await secureDeleteNativeFile(stagingPath).catch(() => undefined);
    if (error instanceof VaultUnavailableError) throw error;
    const code = (error as { code?: string })?.code;
    throw new VaultUnavailableError(
      "Encrypted vault import failed. The file was not stored unencrypted.",
      typeof code === "string" ? code : undefined,
    );
  }
}

/** Decrypt a native container to a temp plaintext path; caller deletes it. */
async function decryptToTemp(vaultPath: string, vaultId: VaultId): Promise<string> {
  assertSandboxPath(vaultPath);
  await unlockOrThrow(vaultId, "Unlock Medora to open this document");
  const vaultDir = await getNativeVaultDirectory(vaultId);
  const tempPath = joinPath(vaultDir, tempName("preview"));
  const result = await decryptVaultFile({
    vaultId,
    sourcePath: vaultPath,
    destinationPath: tempPath,
  });
  return result.destinationPath;
}

/**
 * Decrypt a vault container to a short-lived plaintext temp file inside the
 * native vault directory (backup-excluded), for native consumers that need a
 * real file path: PDF page rendering, OCR re-extraction, image preview.
 * Goes through the biometric gate. Returns null in the NON-PRODUCTION
 * fallback / for in-memory synthetic files (nothing plaintext is written).
 * The caller MUST secure-delete the temp with `vaultSecureDeleteTemp` as
 * soon as it is done; plaintext must never outlive the immediate use.
 */
export async function vaultDecryptToTemp(
  vaultPath: string,
  options: VaultFileOptions = {},
): Promise<string | null> {
  if (vaultPath.startsWith(MEMORY_PREFIX)) return null;
  if (!isNativeVaultAvailable()) return null;
  const vaultId = (options.vaultId ?? getActiveVaultId()) as VaultId;
  try {
    return await decryptToTemp(vaultPath, vaultId);
  } catch {
    return null;
  }
}

/** Secure-delete a temp file produced by `vaultDecryptToTemp`. */
export async function vaultSecureDeleteTemp(tempPath: string): Promise<void> {
  assertSandboxPath(tempPath);
  await secureDeleteNativeFile(tempPath).catch(() => undefined);
}

/** Read a vault file as UTF-8 text (decrypting via native module when needed). */
export async function vaultReadText(
  vaultPath: string,
  options: VaultFileOptions = {},
): Promise<string | null> {
  if (vaultPath.startsWith(MEMORY_PREFIX)) {
    const bytes = memoryVault.get(vaultPath);
    if (!bytes) return null;
    return utf8Decode(bytes);
  }
  if (!isNativeVaultAvailable()) return null;
  const fs = fileSystem();
  if (!fs) return null;
  const vaultId = (options.vaultId ?? getActiveVaultId()) as VaultId;
  let tempPath: string | null = null;
  try {
    tempPath = await decryptToTemp(vaultPath, vaultId);
    return await fs.readAsStringAsync(tempPath, { encoding: fs.EncodingType.UTF8 });
  } catch {
    return null;
  } finally {
    if (tempPath) await secureDeleteNativeFile(tempPath).catch(() => undefined);
  }
}

/** Read raw bytes of a vault file (used for magic-byte checks / OCR handoff). */
export async function vaultReadBytes(
  vaultPath: string,
  options: VaultFileOptions = {},
): Promise<Uint8Array | null> {
  if (vaultPath.startsWith(MEMORY_PREFIX)) {
    return memoryVault.get(vaultPath) ?? null;
  }
  if (!isNativeVaultAvailable()) return null;
  const fs = fileSystem();
  if (!fs) return null;
  const vaultId = (options.vaultId ?? getActiveVaultId()) as VaultId;
  let tempPath: string | null = null;
  try {
    tempPath = await decryptToTemp(vaultPath, vaultId);
    const base64 = await fs.readAsStringAsync(tempPath, {
      encoding: fs.EncodingType.Base64,
    });
    return base64ToBytes(base64);
  } catch {
    return null;
  } finally {
    if (tempPath) await secureDeleteNativeFile(tempPath).catch(() => undefined);
  }
}

export async function vaultDelete(
  vaultPath: string,
  options: VaultFileOptions = {},
): Promise<void> {
  if (vaultPath.startsWith(MEMORY_PREFIX)) {
    memoryVault.delete(vaultPath);
    return;
  }
  assertSandboxPath(vaultPath);
  if (isNativeVaultAvailable()) {
    await secureDeleteNativeFile(vaultPath);
    return;
  }
  // Fallback: only legacy/dev plaintext cleanup; nothing new is stored here.
  const fs = fileSystem();
  if (fs) await fs.deleteAsync(vaultPath, { idempotent: true });
  void options;
}

/**
 * Write an export payload to a temporary file and return its URI.
 * Temp exports are plaintext by necessity (share sheet); callers must get
 * explicit user confirmation first and delete after sharing. In the
 * NON-PRODUCTION fallback the payload stays in memory under a
 * `memory-vault://` path (no plaintext file is written).
 */
export async function vaultExportTemp(
  title: string,
  contents: string,
  mime: string,
  options: VaultFileOptions = {},
): Promise<string> {
  const safeTitle = title.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "") || "export";
  const extension = mime.includes("pdf")
    ? "pdf"
    : mime.includes("json")
      ? "json"
      : mime.includes("html")
        ? "html"
        : "txt";
  const fileName = safeTitle.includes(".") ? safeTitle : `${safeTitle}.${extension}`;
  const fs = fileSystem();
  if (!isNativeVaultAvailable() || !fs || !fs.cacheDirectory) {
    const vaultPath = `${MEMORY_PREFIX}exports/${fileName}`;
    memoryVault.set(vaultPath, utf8Encode(contents));
    return vaultPath;
  }
  const dir = `${fs.cacheDirectory}medora-exports/`;
  await fs.makeDirectoryAsync(dir, { intermediates: true });
  const path = `${dir}${fileName}`;
  await fs.writeAsStringAsync(path, contents, { encoding: fs.EncodingType.UTF8 });
  await applyNativeBackupExclusion(path).catch(() => null);
  void options;
  return path;
}

/**
 * Delete every vault container for the active vault (used by
 * deleteAllLocalData, which also destroys the native keys). Also clears
 * the synthetic in-memory fallback and any legacy plaintext vault folder.
 */
export async function vaultClearAll(options: VaultFileOptions = {}): Promise<void> {
  memoryVault.clear();
  const fs = fileSystem();
  if (isNativeVaultAvailable()) {
    const vaultId = (options.vaultId ?? getActiveVaultId()) as VaultId;
    try {
      const vaultDir = await getNativeVaultDirectory(vaultId);
      if (fs) await fs.deleteAsync(vaultDir, { idempotent: true });
    } catch {
      /* directory may not exist yet */
    }
  }
  if (!fs) return;
  if (fs.documentDirectory) {
    const base = fs.documentDirectory.endsWith("/")
      ? fs.documentDirectory
      : `${fs.documentDirectory}/`;
    await fs.deleteAsync(`${base}vault/`, { idempotent: true });
  }
  if (fs.cacheDirectory) {
    await fs.deleteAsync(`${fs.cacheDirectory}medora-exports/`, { idempotent: true });
  }
}
