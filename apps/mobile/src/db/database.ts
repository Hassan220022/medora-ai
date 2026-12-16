/**
 * Local database: expo-sqlite with SQLCipher, keyed from Team B's native
 * secure vault (`apps/mobile/modules/secure-vault`).
 *
 * Key acquisition (native architecture, final):
 * - Keys stay native, wrapped by the platform key store. The SQLCipher key
 *   is acquired per vault via `acquireDatabaseKeyForSqlCipher`, i.e.
 *   ensureVault -> unlockVault (biometric gate) ->
 *   revealDatabaseKeyForSqlCipher(vaultId, reason). It is held in a local
 *   variable only, used immediately as the first statement
 *   (`PRAGMA key = "x'<hex>'"`), then dropped. It is never persisted in JS
 *   state or SecureStore, and no JS-generated key exists anymore.
 * - `PRAGMA cipher_version` must prove SQLCipher is active. A plain-SQLite
 *   build is closed and refused: real records are never stored unencrypted.
 * - Each vault gets its own database file, so guest/clinician vaults do not
 *   share a database or a key.
 *
 * NON-PRODUCTION fallback (web / Expo Go / native module absent / gate
 * denied / SQLCipher unavailable): getDatabase() returns null and
 * repositories use the in-memory store below, which refuses real records
 * and holds synthetic/demo data only (see repositories.ts write guard and
 * `getDatabaseStatus()` / `getVaultServiceStatus()` for UI). The fallback
 * is NON-PERSISTENT (lost on reload).
 *
 * Migrations use PRAGMA user_version, run in a transaction, and are preceded
 * by PRAGMA integrity_check per PRD section 5.
 */

import { isLocked, onAppLock, wipeKeys } from "../security/keys";
import {
  acquireDatabaseKeyForSqlCipher,
  getActiveVaultId,
  getVaultServiceStatus,
  isNativeVaultAvailable,
  sqliteDatabaseFileNameForVault,
  type VaultId,
  type VaultServiceStatus,
} from "../security/nativeVault";
import { vaultClearAll } from "../security/vault";
import type {
  AuditEvent,
  ConsentEvent,
  Conversation,
  DocumentPage,
  DocumentRecord,
  Encounter,
  MedicationRecord,
  Message,
  ModelInstallation,
  NoteDraft,
  Observation,
  PatientScope,
  Profile,
  ReferenceChunk,
  ReferencePack,
  SyncOutboxItem,
} from "../shared/types";

export { getVaultServiceStatus };
export type { VaultServiceStatus };

declare const require: (id: string) => unknown;

/** Minimal structural type for the expo-sqlite database handle we use. */
export interface SQLiteDatabase {
  execAsync(source: string): Promise<void>;
  runAsync(
    source: string,
    params?: (string | number | null)[],
  ): Promise<{ lastInsertRowId: number; changes: number }>;
  getAllAsync<T>(source: string, params?: (string | number | null)[]): Promise<T[]>;
  getFirstAsync<T>(source: string, params?: (string | number | null)[]): Promise<T | null>;
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
  closeAsync(): Promise<void>;
}

interface SQLiteModule {
  openDatabaseAsync(name: string): Promise<SQLiteDatabase>;
  deleteDatabaseAsync?(name: string): Promise<void>;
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

/** Legacy single-database name from the JS-key era; deleted on wipe, never opened. */
const LEGACY_DB_NAME = "medora.db";
const SCHEMA_VERSION = 2;

/** Per-vault database file: separate vaults never share a DB or key. */
export function databaseNameForVault(vaultId: string): string {
  return sqliteDatabaseFileNameForVault(vaultId);
}

/** Normalise an open failure into a typed error code (never PHI). */
function errorCodeFor(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  if (typeof code === "string" && code.length > 0) return code;
  const message = String((error as { message?: unknown })?.message ?? "");
  if (/not a database|cipher/i.test(message)) return "authentication_failed";
  return "unknown";
}

let dbPromise: Promise<SQLiteDatabase | null> | null = null;
let dbInstance: SQLiteDatabase | null = null;
let openVaultId: VaultId | null = null;
let sqlCipherActive = false;
let fts5Active = false;
let lastDatabaseErrorCode: string | null = null;

export interface DatabaseStatus {
  /** Vault service status (native vs NON-PRODUCTION fallback) for UI. */
  vault: VaultServiceStatus;
  dbAvailable: boolean;
  /** True only when PRAGMA cipher_version proved SQLCipher is active. */
  sqlCipherActive: boolean;
  /**
   * True only when the native vault is present AND the database is open
   * with SQLCipher proven. Otherwise repositories refuse real records and
   * hold synthetic/demo data in memory only.
   */
  canStoreRealRecords: boolean;
  vaultId: VaultId;
  /** Typed error code from the last open attempt (never PHI), if any. */
  errorCode: string | null;
  label: string;
  message: string;
}

export function getDatabaseStatus(): DatabaseStatus {
  const vault = getVaultServiceStatus();
  const canStoreRealRecords =
    vault.canStoreRealRecords && dbInstance !== null && sqlCipherActive;
  return {
    vault,
    dbAvailable: dbInstance !== null,
    sqlCipherActive,
    canStoreRealRecords,
    vaultId: getActiveVaultId(),
    errorCode: lastDatabaseErrorCode,
    label: canStoreRealRecords
      ? "Encrypted database available"
      : vault.mode === "non_production_fallback"
        ? vault.label
        : "Encrypted database unavailable",
    message: canStoreRealRecords
      ? vault.message
      : vault.mode === "non_production_fallback"
        ? vault.message
        : "The encrypted database could not be opened (biometric gate, SQLCipher, or native vault unavailable). Real records cannot be stored until it opens; only synthetic demo data works in memory.",
  };
}

export function isDatabaseAvailable(): boolean {
  return dbInstance !== null;
}

/** True only when PRAGMA cipher_version proved SQLCipher is really active. */
export function isSqlCipherAvailable(): boolean {
  return sqlCipherActive;
}

/** True when the FTS5 virtual tables were created successfully. */
export function isFts5Available(): boolean {
  return fts5Active;
}

export async function getDatabase(): Promise<SQLiteDatabase | null> {
  if (isLocked()) return null; // never reopen (or fall back) while locked
  if (dbInstance && openVaultId === getActiveVaultId()) return dbInstance;
  if (dbInstance) await closeDatabase(); // active vault switched: reopen per-vault DB
  if (!dbPromise) {
    const vaultId = getActiveVaultId();
    dbPromise = openDatabaseForVault(vaultId, (code) => {
      lastDatabaseErrorCode = code;
    })
      .then((db) => {
        sqlCipherActive = db !== null;
        if (db) {
          openVaultId = vaultId;
          lastDatabaseErrorCode = null;
        }
        return db;
      })
      .catch((error: unknown) => {
        lastDatabaseErrorCode = errorCodeFor(error);
        sqlCipherActive = false;
        return null;
      });
  }
  dbInstance = await dbPromise;
  if (!dbInstance) {
    dbPromise = null; // allow retry (e.g. after unlock)
    openVaultId = null;
  }
  return dbInstance;
}

/**
 * Open a SQLCipher-verified connection to ``vaultId`` and run migrations.
 * Does not touch the active-vault globals (dbInstance/openVaultId/flags);
 * callers decide what state to update. Errors are reported through
 * ``onError`` (active path) or thrown with a typed code.
 */
async function openDatabaseForVault(
  vaultId: VaultId,
  onError: (code: string) => void,
): Promise<SQLiteDatabase | null> {
  // NON-PRODUCTION fallback: never open plain SQLite for real records.
  if (!isNativeVaultAvailable()) {
    onError("unsupported");
    return null;
  }
  const sqlite = optionalRequire<SQLiteModule>(() => require("expo-sqlite"));
  if (!sqlite || typeof sqlite.openDatabaseAsync !== "function") {
    onError("unsupported");
    return null;
  }

  // Biometric gate first, then the single raw-key reveal. Held in this
  // local variable only; dropped immediately after PRAGMA key. A denied
  // gate throws a typed SecureVaultError, caught by the caller.
  let key: string | null = await acquireDatabaseKeyForSqlCipher(
    "Unlock Medora to open your encrypted records",
    vaultId,
  );
  if (!key) {
    onError("unsupported");
    return null;
  }

  const db = await sqlite.openDatabaseAsync(databaseNameForVault(vaultId));
  try {
    // PRAGMA key MUST be the first statement for SQLCipher. Raw-key form
    // x'<hex>' avoids passphrase KDF ambiguity. The hex shape was already
    // validated in acquireDatabaseKeyForSqlCipher.
    await db.execAsync(`PRAGMA key = "x'${key}'";`);
  } finally {
    key = null; // drop the only JS reference; never persisted or logged
  }

  let cipherOk = false;
  try {
    const row = await db.getFirstAsync<Record<string, unknown>>("PRAGMA cipher_version;");
    const value = row ? Object.values(row)[0] : null;
    cipherOk = typeof value === "string" && value.length > 0;
  } catch {
    cipherOk = false;
  }
  if (!cipherOk) {
    // Plain-SQLite build: fail closed rather than store real records
    // unencrypted. Repositories stay on the synthetic-only memory fallback.
    onError("sqlcipher_unavailable");
    try { await db.closeAsync(); } catch { /* already closed */ }
    return null;
  }

  await db.execAsync("PRAGMA foreign_keys = ON;");
  try {
    await db.execAsync("PRAGMA journal_mode = WAL;");
  } catch {
    /* WAL unsupported on some platforms; default journal is acceptable */
  }
  await runMigrations(db);
  return db;
}

/* ------------------------------------------------------------------ */
/* Fixed bootstrap vault for non-PHI session pointers                  */
/* ------------------------------------------------------------------ */

/**
 * Non-PHI session pointers (role, profileId, patientScopeId) must be
 * readable before the active vault is known on cold start, so they live in
 * the default "guest" vault database (SQLCipher, per-device key). This
 * handle is independent of active-vault switching and is closed on app
 * lock / wipe.
 */
const POINTER_VAULT_ID: VaultId = "guest";
let pointerDb: SQLiteDatabase | null = null;
let pointerDbPromise: Promise<SQLiteDatabase | null> | null = null;

export async function getSessionPointerDatabase(): Promise<SQLiteDatabase | null> {
  if (isLocked()) return null;
  if (pointerDb) return pointerDb;
  if (!pointerDbPromise) {
    const previousFts = fts5Active;
    pointerDbPromise = openDatabaseForVault(POINTER_VAULT_ID, (code) => {
      if (!dbInstance) lastDatabaseErrorCode = code;
    })
      .then((db) => {
        fts5Active = previousFts;
        return db;
      })
      .catch((error: unknown) => {
        if (!dbInstance) lastDatabaseErrorCode = errorCodeFor(error);
        fts5Active = previousFts;
        return null;
      })
      .finally(() => {
        pointerDbPromise = null;
      });
  }
  pointerDb = await pointerDbPromise;
  return pointerDb;
}

async function closeSessionPointerDatabase(): Promise<void> {
  const db = pointerDb;
  pointerDb = null;
  pointerDbPromise = null;
  if (db) {
    try {
      await db.closeAsync();
    } catch {
      /* already closed */
    }
  }
}

const SCHEMA_V2 = `
CREATE TABLE IF NOT EXISTS session_pointers (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  role TEXT NOT NULL,
  profile_id TEXT,
  patient_scope_id TEXT,
  updated_at TEXT NOT NULL
);
`;

const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  display_name TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'en',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS patient_scopes (
  id TEXT PRIMARY KEY,
  owner_profile_id TEXT NOT NULL REFERENCES profiles(id),
  display_name TEXT NOT NULL,
  date_of_birth TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  archived_at TEXT,
  synthetic INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  patient_scope TEXT NOT NULL REFERENCES patient_scopes(id),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  page_count INTEGER NOT NULL DEFAULT 1,
  vault_path TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  extraction_state TEXT NOT NULL DEFAULT 'pending'
);
CREATE TABLE IF NOT EXISTS document_pages (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page_index INTEGER NOT NULL,
  vault_path TEXT,
  ocr_text TEXT,
  width INTEGER,
  height INTEGER,
  UNIQUE(document_id, page_index)
);
CREATE TABLE IF NOT EXISTS observations (
  id TEXT PRIMARY KEY,
  patient_scope TEXT NOT NULL REFERENCES patient_scopes(id),
  document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  value REAL NOT NULL,
  unit TEXT NOT NULL,
  reference_low REAL,
  reference_high REAL,
  observed_at TEXT,
  provenance TEXT NOT NULL,
  validation_state TEXT NOT NULL DEFAULT 'unconfirmed',
  source_span_json TEXT
);
CREATE TABLE IF NOT EXISTS medication_records (
  id TEXT PRIMARY KEY,
  patient_scope TEXT NOT NULL REFERENCES patient_scopes(id),
  name TEXT NOT NULL,
  strength TEXT,
  form TEXT,
  schedule_text TEXT,
  started_at TEXT,
  stopped_at TEXT,
  provenance TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS encounters (
  id TEXT PRIMARY KEY,
  patient_scope TEXT NOT NULL REFERENCES patient_scopes(id),
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  starts_at TEXT,
  location TEXT,
  clinician_name TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY,
  patient_scope TEXT NOT NULL REFERENCES patient_scopes(id),
  kind TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ai_draft',
  source_ids_json TEXT NOT NULL DEFAULT '[]',
  model_revision TEXT,
  policy_version TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  approved_by TEXT,
  approved_at TEXT
);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  patient_scope TEXT NOT NULL REFERENCES patient_scopes(id),
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  patient_scope TEXT NOT NULL REFERENCES patient_scopes(id),
  role TEXT NOT NULL,
  body TEXT NOT NULL,
  ai_output_json TEXT,
  source_ids_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reference_packs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  jurisdiction TEXT,
  language TEXT NOT NULL DEFAULT 'en',
  reviewed_at TEXT,
  expires_at TEXT,
  license TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reference_chunks (
  id TEXT PRIMARY KEY,
  pack_id TEXT NOT NULL REFERENCES reference_packs(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  source_label TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS consent_events (
  id TEXT PRIMARY KEY,
  patient_scope TEXT NOT NULL REFERENCES patient_scopes(id),
  kind TEXT NOT NULL,
  granted INTEGER NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS model_installations (
  model_id TEXT PRIMARY KEY,
  revision TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  installed_at TEXT NOT NULL,
  state TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_outbox (
  id TEXT PRIMARY KEY,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS idx_patient_scopes_owner ON patient_scopes(owner_profile_id);
CREATE INDEX IF NOT EXISTS idx_documents_scope ON documents(patient_scope, imported_at);
CREATE INDEX IF NOT EXISTS idx_document_pages_doc ON document_pages(document_id, page_index);
CREATE INDEX IF NOT EXISTS idx_observations_scope ON observations(patient_scope, name, observed_at);
CREATE INDEX IF NOT EXISTS idx_observations_doc ON observations(document_id);
CREATE INDEX IF NOT EXISTS idx_medications_scope ON medication_records(patient_scope);
CREATE INDEX IF NOT EXISTS idx_encounters_scope ON encounters(patient_scope, starts_at);
CREATE INDEX IF NOT EXISTS idx_notes_scope ON notes(patient_scope, updated_at);
CREATE INDEX IF NOT EXISTS idx_conversations_scope ON conversations(patient_scope, updated_at);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_scope ON messages(patient_scope);
CREATE INDEX IF NOT EXISTS idx_reference_chunks_pack ON reference_chunks(pack_id);
CREATE INDEX IF NOT EXISTS idx_consent_scope ON consent_events(patient_scope, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_events(created_at);
CREATE INDEX IF NOT EXISTS idx_outbox_created ON sync_outbox(created_at);
`;

/**
 * FTS5 standalone virtual tables (kept in sync manually by repositories).
 * Created separately so a build without FTS5 degrades to LIKE search instead
 * of failing the whole migration.
 */
const FTS_V1 = `
CREATE VIRTUAL TABLE IF NOT EXISTS reference_chunks_fts USING fts5(
  title, body, source_label, chunk_id UNINDEXED, pack_id UNINDEXED
);
CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  body, message_id UNINDEXED, conversation_id UNINDEXED, patient_scope UNINDEXED
);
CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(
  title, document_id UNINDEXED, patient_scope UNINDEXED
);
`;

export async function runMigrations(db: SQLiteDatabase): Promise<void> {
  // Integrity check before any upgrade (PRD section 5). A fresh empty
  // database reports "ok" as well.
  try {
    const row = await db.getFirstAsync<Record<string, unknown>>("PRAGMA integrity_check;");
    const result = row ? String(Object.values(row)[0] ?? "") : "";
    if (result !== "ok") {
      throw new Error("Local database integrity check failed.");
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes("integrity")) throw error;
    /* pragma unsupported: continue, schema creation will surface real errors */
  }

  const versionRow = await db.getFirstAsync<Record<string, unknown>>("PRAGMA user_version;");
  const currentVersion = versionRow ? Number(Object.values(versionRow)[0] ?? 0) : 0;
  if (currentVersion >= SCHEMA_VERSION) {
    fts5Active = await probeFts(db);
    return;
  }

  await db.withTransactionAsync(async () => {
    if (currentVersion < 1) {
      await db.execAsync(SCHEMA_V1);
    }
    if (currentVersion < 2) {
      await db.execAsync(SCHEMA_V2);
    }
    await db.execAsync(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  });

  try {
    await db.execAsync(FTS_V1);
    fts5Active = true;
  } catch {
    // FTS5 unavailable in this SQLite build: repositories use LIKE fallback.
    fts5Active = false;
  }
}

async function probeFts(db: SQLiteDatabase): Promise<boolean> {
  try {
    const row = await db.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='reference_chunks_fts';",
    );
    return row !== null;
  } catch {
    return false;
  }
}

export async function closeDatabase(): Promise<void> {
  const db = dbInstance;
  dbInstance = null;
  dbPromise = null;
  openVaultId = null;
  sqlCipherActive = false;
  fts5Active = false;
  if (db) {
    try {
      await db.closeAsync();
    } catch {
      /* already closed */
    }
  }
}

/**
 * Irreversibly delete all local data: per-vault database file (plus the
 * legacy JS-key-era file), vault containers, in-memory fallback store, and
 * the native vault keys (crypto-shredding via destroyVault). Callers must
 * confirm with the user.
 */
export async function deleteAllLocalData(): Promise<void> {
  const vaultId = getActiveVaultId();
  const pointers = pointerDb ?? (await getSessionPointerDatabase());
  if (pointers) {
    try {
      await pointers.runAsync("DELETE FROM session_pointers;");
    } catch {
      /* table/file may not exist */
    }
  }
  await closeDatabase();
  await closeSessionPointerDatabase();
  clearMemoryStore();
  await vaultClearAll({ vaultId });
  const sqlite = optionalRequire<SQLiteModule>(() => require("expo-sqlite"));
  if (sqlite && typeof sqlite.deleteDatabaseAsync === "function") {
    for (const name of [
      databaseNameForVault(vaultId),
      databaseNameForVault(POINTER_VAULT_ID),
      LEGACY_DB_NAME,
    ]) {
      try {
        await sqlite.deleteDatabaseAsync(name);
      } catch {
        /* database file may not exist (web / fallback) */
      }
    }
  }
  await wipeKeys();
}

export async function getStorageStats(): Promise<{
  documents: number;
  observations: number;
  conversations: number;
  dbAvailable: boolean;
  sqlCipherActive: boolean;
  canStoreRealRecords: boolean;
  vaultMode: VaultServiceStatus["mode"];
  label: string;
}> {
  const db = await getDatabase();
  const status = getDatabaseStatus();
  if (!db) {
    return {
      documents: memoryStore.documents.size,
      observations: memoryStore.observations.size,
      conversations: memoryStore.conversations.size,
      dbAvailable: false,
      sqlCipherActive: false,
      canStoreRealRecords: false,
      vaultMode: status.vault.mode,
      label: status.label,
    };
  }
  const count = async (table: string): Promise<number> => {
    const row = await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table};`);
    return row?.n ?? 0;
  };
  return {
    documents: await count("documents"),
    observations: await count("observations"),
    conversations: await count("conversations"),
    dbAvailable: true,
    sqlCipherActive,
    canStoreRealRecords: status.canStoreRealRecords,
    vaultMode: status.vault.mode,
    label: status.label,
  };
}

/* ------------------------------------------------------------------ */
/* In-memory NON-PRODUCTION fallback store (web / Expo Go / no native  */
/* vault / gate denied / no SQLCipher). Synthetic/demo data only:      */
/* repositories refuse real records while this store is in use.        */
/* NON-PERSISTENT: everything here is lost on reload. It exists so     */
/* the demo and web preview run the exact same repository API.         */
/* ------------------------------------------------------------------ */

export interface MemoryStore {
  profiles: Map<string, Profile>;
  patientScopes: Map<string, PatientScope>;
  documents: Map<string, DocumentRecord>;
  documentPages: Map<string, DocumentPage>;
  observations: Map<string, Observation>;
  medications: Map<string, MedicationRecord>;
  encounters: Map<string, Encounter>;
  notes: Map<string, NoteDraft>;
  conversations: Map<string, Conversation>;
  messages: Map<string, Message>;
  referencePacks: Map<string, ReferencePack>;
  referenceChunks: Map<string, ReferenceChunk>;
  consentEvents: Map<string, ConsentEvent>;
  auditEvents: Map<string, AuditEvent>;
  modelInstallations: Map<string, ModelInstallation>;
  syncOutbox: Map<string, SyncOutboxItem>;
}

export const memoryStore: MemoryStore = {
  profiles: new Map(),
  patientScopes: new Map(),
  documents: new Map(),
  documentPages: new Map(),
  observations: new Map(),
  medications: new Map(),
  encounters: new Map(),
  notes: new Map(),
  conversations: new Map(),
  messages: new Map(),
  referencePacks: new Map(),
  referenceChunks: new Map(),
  consentEvents: new Map(),
  auditEvents: new Map(),
  modelInstallations: new Map(),
  syncOutbox: new Map(),
};

export function clearMemoryStore(): void {
  for (const map of Object.values(memoryStore)) map.clear();
}

// Locking the app closes the database connection; keys.lockApp also
// zeroises unwrapped keys natively. Reopening requires the biometric gate
// + a fresh revealDatabaseKeyForSqlCipher.
onAppLock(() => {
  void closeDatabase();
  void closeSessionPointerDatabase();
});
