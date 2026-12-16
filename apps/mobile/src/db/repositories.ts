/**
 * Repositories over the SQLCipher database, with a Map-based in-memory
 * fallback (web preview / Expo Go without native SQLite).
 *
 * Rules enforced here:
 * - Patient-scope isolation: every patient-owned query filters by
 *   patient_scope. There is no cross-patient list method.
 * - Every mutation writes an audit event (action + entity id only, never PHI)
 *   and enqueues a sync_outbox row. Audit/outbox writes themselves do not
 *   recurse. Outbox payloads stay inside the encrypted local DB; sync is
 *   consent-gated by the API layer, never automatic here.
 * - Search uses FTS5 when available, LIKE otherwise.
 * - The in-memory fallback is NON-PERSISTENT and NON-PRODUCTION: when the
 *   native vault / SQLCipher database is unavailable (web, Expo Go, gate
 *   denied, plain-SQLite build), the write guard below refuses real
 *   records and allows only clearly-labeled synthetic/demo data
 *   (seedDemoData, synthetic scopes, demo ids). Real records are never
 *   silently stored unencrypted or in memory.
 */

import { randomUuid } from "../security/keys";
import {
  isSyntheticDemoContext,
  NonProductionFallbackError,
  VaultUnavailableError,
  withSyntheticDemoData,
} from "../security/nativeVault";
import { sha256HexSync } from "../security/sha256";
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
  Role,
  SyncOutboxItem,
} from "../shared/types";
import {
  getDatabase,
  getDatabaseStatus,
  isFts5Available,
  memoryStore,
  type SQLiteDatabase,
} from "./database";

export { NonProductionFallbackError };

export function newId(): string {
  const uuid = randomUuid();
  if (uuid) return uuid;
  // Non-cryptographic fallback ONLY for record ids (never key material),
  // used when no CSPRNG exists (rare web contexts). Still UUID-shaped.
  const hex = (n: number) =>
    Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${["8", "9", "a", "b"][Math.floor(Math.random() * 4)]}${hex(3)}-${hex(12)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

let actorRole: Role = "patient";
/** Set the role recorded on audit events for repository mutations. */
export function setRepositoryActorRole(role: Role): void {
  actorRole = role;
}

type SqlValue = string | number | null;
const n = (v: string | number | undefined | null): SqlValue => (v === undefined ? null : v);
const parseJsonArray = (raw: unknown): string[] => {
  try {
    const parsed: unknown = JSON.parse(typeof raw === "string" ? raw : "[]");
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/* ---------- audit + outbox (internal, non-recursive) ---------- */

async function writeAudit(
  db: SQLiteDatabase | null,
  action: string,
  entity?: string,
  entityId?: string,
  role: Role = actorRole,
): Promise<void> {
  const event: AuditEvent = {
    id: newId(),
    actorRole: role,
    action,
    entity,
    entityId,
    createdAt: nowIso(),
  };
  if (db) {
    await db.runAsync(
      "INSERT INTO audit_events (id, actor_role, action, entity, entity_id, created_at) VALUES (?,?,?,?,?,?);",
      [event.id, event.actorRole, event.action, n(event.entity), n(event.entityId), event.createdAt],
    );
  } else {
    memoryStore.auditEvents.set(event.id, event);
  }
}

async function writeOutbox(
  db: SQLiteDatabase | null,
  entity: string,
  entityId: string,
  operation: "upsert" | "delete",
  payload: unknown,
): Promise<void> {
  const item: SyncOutboxItem = {
    id: newId(),
    entity,
    entityId,
    operation,
    payloadJson: JSON.stringify(payload ?? { id: entityId }),
    attempts: 0,
    createdAt: nowIso(),
  };
  if (db) {
    await db.runAsync(
      "INSERT INTO sync_outbox (id, entity, entity_id, operation, payload_json, attempts, created_at, last_error) VALUES (?,?,?,?,?,?,?,NULL);",
      [item.id, item.entity, item.entityId, item.operation, item.payloadJson, 0, item.createdAt],
    );
  } else {
    memoryStore.syncOutbox.set(item.id, item);
  }
}

async function mutated(
  db: SQLiteDatabase | null,
  action: string,
  entity: string,
  entityId: string,
  operation: "upsert" | "delete",
  payload: unknown,
): Promise<void> {
  await writeAudit(db, action, entity, entityId);
  await writeOutbox(db, entity, entityId, operation, payload);
}

/* ---------- row mappers ---------- */

type Row = Record<string, unknown>;
const str = (row: Row, key: string): string => String(row[key] ?? "");
const optStr = (row: Row, key: string): string | undefined =>
  row[key] === null || row[key] === undefined ? undefined : String(row[key]);
const optNum = (row: Row, key: string): number | undefined =>
  row[key] === null || row[key] === undefined ? undefined : Number(row[key]);

const toProfile = (r: Row): Profile => ({
  id: str(r, "id"),
  role: str(r, "role") as Role,
  displayName: str(r, "display_name"),
  locale: str(r, "locale") === "ar" ? "ar" : "en",
  createdAt: str(r, "created_at"),
});
const toPatientScope = (r: Row): PatientScope => ({
  id: str(r, "id"),
  ownerProfileId: str(r, "owner_profile_id"),
  displayName: str(r, "display_name"),
  dateOfBirth: optStr(r, "date_of_birth"),
  notes: optStr(r, "notes"),
  createdAt: str(r, "created_at"),
  archivedAt: optStr(r, "archived_at"),
  synthetic: Number(r.synthetic ?? 0) === 1,
});
const toDocument = (r: Row): DocumentRecord => ({
  id: str(r, "id"),
  patientScope: str(r, "patient_scope"),
  kind: str(r, "kind") as DocumentRecord["kind"],
  title: str(r, "title"),
  mimeType: str(r, "mime_type"),
  pageCount: Number(r.page_count ?? 1),
  vaultPath: str(r, "vault_path"),
  sha256: str(r, "sha256"),
  importedAt: str(r, "imported_at"),
  extractionState: str(r, "extraction_state") as DocumentRecord["extractionState"],
});
const toDocumentPage = (r: Row): DocumentPage => ({
  id: str(r, "id"),
  documentId: str(r, "document_id"),
  pageIndex: Number(r.page_index ?? 0),
  vaultPath: optStr(r, "vault_path"),
  ocrText: optStr(r, "ocr_text"),
  width: optNum(r, "width"),
  height: optNum(r, "height"),
});
const toObservation = (r: Row): Observation => {
  let sourceSpan: Observation["sourceSpan"];
  const rawSpan = optStr(r, "source_span_json");
  if (rawSpan) {
    try {
      sourceSpan = JSON.parse(rawSpan) as Observation["sourceSpan"];
    } catch {
      sourceSpan = undefined;
    }
  }
  return {
    id: str(r, "id"),
    patientScope: str(r, "patient_scope"),
    documentId: optStr(r, "document_id"),
    name: str(r, "name"),
    value: Number(r.value),
    unit: str(r, "unit"),
    referenceLow: optNum(r, "reference_low"),
    referenceHigh: optNum(r, "reference_high"),
    observedAt: optStr(r, "observed_at"),
    provenance: str(r, "provenance") as Observation["provenance"],
    validationState: str(r, "validation_state") as Observation["validationState"],
    sourceSpan,
  };
};
const toMedication = (r: Row): MedicationRecord => ({
  id: str(r, "id"),
  patientScope: str(r, "patient_scope"),
  name: str(r, "name"),
  strength: optStr(r, "strength"),
  form: optStr(r, "form"),
  scheduleText: optStr(r, "schedule_text"),
  startedAt: optStr(r, "started_at"),
  stoppedAt: optStr(r, "stopped_at"),
  provenance: str(r, "provenance") as MedicationRecord["provenance"],
});
const toEncounter = (r: Row): Encounter => ({
  id: str(r, "id"),
  patientScope: str(r, "patient_scope"),
  title: str(r, "title"),
  kind: str(r, "kind"),
  startsAt: optStr(r, "starts_at"),
  location: optStr(r, "location"),
  clinicianName: optStr(r, "clinician_name"),
  status: str(r, "status") as Encounter["status"],
  createdAt: str(r, "created_at"),
});
const toNote = (r: Row): NoteDraft => ({
  id: str(r, "id"),
  patientScope: str(r, "patient_scope"),
  kind: str(r, "kind") as NoteDraft["kind"],
  body: str(r, "body"),
  status: str(r, "status") as NoteDraft["status"],
  sourceIds: parseJsonArray(r.source_ids_json),
  modelRevision: optStr(r, "model_revision"),
  policyVersion: str(r, "policy_version"),
  createdAt: str(r, "created_at"),
  updatedAt: str(r, "updated_at"),
  approvedBy: optStr(r, "approved_by"),
  approvedAt: optStr(r, "approved_at"),
});
const toConversation = (r: Row): Conversation => ({
  id: str(r, "id"),
  patientScope: str(r, "patient_scope"),
  title: str(r, "title"),
  createdAt: str(r, "created_at"),
  updatedAt: str(r, "updated_at"),
});
const toMessage = (r: Row): Message => ({
  id: str(r, "id"),
  conversationId: str(r, "conversation_id"),
  role: str(r, "role") as Message["role"],
  body: str(r, "body"),
  aiOutputJson: optStr(r, "ai_output_json"),
  sourceIds: parseJsonArray(r.source_ids_json),
  createdAt: str(r, "created_at"),
});
const toReferencePack = (r: Row): ReferencePack => ({
  id: str(r, "id"),
  name: str(r, "name"),
  version: str(r, "version"),
  jurisdiction: optStr(r, "jurisdiction"),
  language: str(r, "language"),
  reviewedAt: optStr(r, "reviewed_at"),
  expiresAt: optStr(r, "expires_at"),
  license: str(r, "license"),
});
const toReferenceChunk = (r: Row): ReferenceChunk => ({
  id: str(r, "id"),
  packId: str(r, "pack_id"),
  title: str(r, "title"),
  body: str(r, "body"),
  sourceLabel: str(r, "source_label"),
});
const toConsent = (r: Row): ConsentEvent => ({
  id: str(r, "id"),
  patientScope: str(r, "patient_scope"),
  kind: str(r, "kind"),
  granted: Number(r.granted ?? 0) === 1,
  detail: optStr(r, "detail"),
  createdAt: str(r, "created_at"),
});
const toAudit = (r: Row): AuditEvent => ({
  id: str(r, "id"),
  actorRole: str(r, "actor_role") as Role,
  action: str(r, "action"),
  entity: optStr(r, "entity"),
  entityId: optStr(r, "entity_id"),
  createdAt: str(r, "created_at"),
});
const toModelInstallation = (r: Row): ModelInstallation => ({
  modelId: str(r, "model_id"),
  revision: str(r, "revision"),
  bytes: Number(r.bytes ?? 0),
  sha256: str(r, "sha256"),
  installedAt: str(r, "installed_at"),
  state: str(r, "state") as ModelInstallation["state"],
});
const toOutbox = (r: Row): SyncOutboxItem => ({
  id: str(r, "id"),
  entity: str(r, "entity"),
  entityId: str(r, "entity_id"),
  operation: str(r, "operation") as SyncOutboxItem["operation"],
  payloadJson: str(r, "payload_json"),
  attempts: Number(r.attempts ?? 0),
  createdAt: str(r, "created_at"),
  lastError: optStr(r, "last_error"),
});

/** Sanitize a user query into a safe FTS5 MATCH expression (prefix OR search). */
function ftsQuery(query: string): string | null {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9\u0600-\u06ff]+/i)
    .filter((t) => t.length >= 2)
    .slice(0, 8);
  if (tokens.length === 0) return null;
  return tokens.map((t) => `"${t.replace(/"/g, "")}"*`).join(" OR ");
}

const likePattern = (query: string): string =>
  `%${query.replace(/[%_\\]/g, "\\$&")}%`;

const rawRepositories = {
  /* ---------------- profiles ---------------- */
  async upsertProfile(p: Profile): Promise<Profile> {
    const db = await getDatabase();
    if (db) {
      await db.runAsync(
        `INSERT INTO profiles (id, role, display_name, locale, created_at) VALUES (?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET role=excluded.role, display_name=excluded.display_name, locale=excluded.locale;`,
        [p.id, p.role, p.displayName, p.locale, p.createdAt],
      );
    } else {
      memoryStore.profiles.set(p.id, { ...p });
    }
    await mutated(db, "profile.upsert", "profile", p.id, "upsert", p);
    return p;
  },
  async getProfile(id: string): Promise<Profile | null> {
    const db = await getDatabase();
    if (!db) return memoryStore.profiles.get(id) ?? null;
    const row = await db.getFirstAsync<Row>("SELECT * FROM profiles WHERE id = ?;", [id]);
    return row ? toProfile(row) : null;
  },
  async listProfiles(): Promise<Profile[]> {
    const db = await getDatabase();
    if (!db) return [...memoryStore.profiles.values()];
    const rows = await db.getAllAsync<Row>("SELECT * FROM profiles ORDER BY created_at;");
    return rows.map(toProfile);
  },

  /* ---------------- patient scopes ---------------- */
  async createPatientScope(
    input: Partial<PatientScope> & { ownerProfileId: string; displayName: string },
  ): Promise<PatientScope> {
    const scope: PatientScope = {
      id: input.id ?? newId(),
      ownerProfileId: input.ownerProfileId,
      displayName: input.displayName,
      dateOfBirth: input.dateOfBirth,
      notes: input.notes,
      createdAt: input.createdAt ?? nowIso(),
      archivedAt: input.archivedAt,
      synthetic: input.synthetic ?? false,
    };
    const db = await getDatabase();
    if (db) {
      await db.runAsync(
        `INSERT INTO patient_scopes (id, owner_profile_id, display_name, date_of_birth, notes, created_at, archived_at, synthetic)
         VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name, date_of_birth=excluded.date_of_birth,
           notes=excluded.notes, archived_at=excluded.archived_at, synthetic=excluded.synthetic;`,
        [scope.id, scope.ownerProfileId, scope.displayName, n(scope.dateOfBirth), n(scope.notes),
         scope.createdAt, n(scope.archivedAt), scope.synthetic ? 1 : 0],
      );
    } else {
      memoryStore.patientScopes.set(scope.id, { ...scope });
    }
    await mutated(db, "patient_scope.create", "patient_scope", scope.id, "upsert", scope);
    return scope;
  },
  async listPatientScopes(ownerId?: string): Promise<PatientScope[]> {
    const db = await getDatabase();
    if (!db) {
      return [...memoryStore.patientScopes.values()]
        .filter((s) => !ownerId || s.ownerProfileId === ownerId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    }
    const rows = ownerId
      ? await db.getAllAsync<Row>(
          "SELECT * FROM patient_scopes WHERE owner_profile_id = ? ORDER BY created_at;", [ownerId])
      : await db.getAllAsync<Row>("SELECT * FROM patient_scopes ORDER BY created_at;");
    return rows.map(toPatientScope);
  },
  async getPatientScope(id: string): Promise<PatientScope | null> {
    const db = await getDatabase();
    if (!db) return memoryStore.patientScopes.get(id) ?? null;
    const row = await db.getFirstAsync<Row>("SELECT * FROM patient_scopes WHERE id = ?;", [id]);
    return row ? toPatientScope(row) : null;
  },
  async archivePatientScope(id: string): Promise<void> {
    const db = await getDatabase();
    const archivedAt = nowIso();
    if (db) {
      await db.runAsync("UPDATE patient_scopes SET archived_at = ? WHERE id = ?;", [archivedAt, id]);
    } else {
      const scope = memoryStore.patientScopes.get(id);
      if (scope) memoryStore.patientScopes.set(id, { ...scope, archivedAt });
    }
    await mutated(db, "patient_scope.archive", "patient_scope", id, "upsert", { id, archivedAt });
  },

  /* ---------------- documents ---------------- */
  async insertDocument(d: DocumentRecord, pages: DocumentPage[] = []): Promise<DocumentRecord> {
    const db = await getDatabase();
    if (db) {
      await db.withTransactionAsync(async () => {
        await db.runAsync(
          `INSERT INTO documents (id, patient_scope, kind, title, mime_type, page_count, vault_path, sha256, imported_at, extraction_state)
           VALUES (?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET title=excluded.title, page_count=excluded.page_count,
             vault_path=excluded.vault_path, sha256=excluded.sha256, extraction_state=excluded.extraction_state;`,
          [d.id, d.patientScope, d.kind, d.title, d.mimeType, d.pageCount, d.vaultPath, d.sha256,
           d.importedAt, d.extractionState],
        );
        for (const page of pages) {
          await db.runAsync(
            `INSERT INTO document_pages (id, document_id, page_index, vault_path, ocr_text, width, height)
             VALUES (?,?,?,?,?,?,?)
             ON CONFLICT(document_id, page_index) DO UPDATE SET vault_path=excluded.vault_path,
               ocr_text=excluded.ocr_text, width=excluded.width, height=excluded.height;`,
            [page.id, d.id, page.pageIndex, n(page.vaultPath), n(page.ocrText), n(page.width), n(page.height)],
          );
        }
        if (isFts5Available()) {
          await db.runAsync("DELETE FROM documents_fts WHERE document_id = ?;", [d.id]);
          await db.runAsync(
            "INSERT INTO documents_fts (title, document_id, patient_scope) VALUES (?,?,?);",
            [d.title, d.id, d.patientScope],
          );
        }
      });
    } else {
      memoryStore.documents.set(d.id, { ...d });
      for (const page of pages) memoryStore.documentPages.set(page.id, { ...page, documentId: d.id });
    }
    await mutated(db, "document.insert", "document", d.id, "upsert", d);
    return d;
  },
  async listDocuments(scope: string): Promise<DocumentRecord[]> {
    const db = await getDatabase();
    if (!db) {
      return [...memoryStore.documents.values()]
        .filter((d) => d.patientScope === scope)
        .sort((a, b) => b.importedAt.localeCompare(a.importedAt));
    }
    const rows = await db.getAllAsync<Row>(
      "SELECT * FROM documents WHERE patient_scope = ? ORDER BY imported_at DESC;", [scope]);
    return rows.map(toDocument);
  },
  async getDocument(id: string): Promise<DocumentRecord | null> {
    const db = await getDatabase();
    if (!db) return memoryStore.documents.get(id) ?? null;
    const row = await db.getFirstAsync<Row>("SELECT * FROM documents WHERE id = ?;", [id]);
    return row ? toDocument(row) : null;
  },
  /** Extra beyond INTERFACES.md: pages (with OCR text) for a document. */
  async listDocumentPages(documentId: string): Promise<DocumentPage[]> {
    const db = await getDatabase();
    if (!db) {
      return [...memoryStore.documentPages.values()]
        .filter((p) => p.documentId === documentId)
        .sort((a, b) => a.pageIndex - b.pageIndex);
    }
    const rows = await db.getAllAsync<Row>(
      "SELECT * FROM document_pages WHERE document_id = ? ORDER BY page_index;", [documentId]);
    return rows.map(toDocumentPage);
  },
  async updateDocumentState(
    id: string,
    state: DocumentRecord["extractionState"],
  ): Promise<void> {
    const db = await getDatabase();
    if (db) {
      await db.runAsync("UPDATE documents SET extraction_state = ? WHERE id = ?;", [state, id]);
    } else {
      const doc = memoryStore.documents.get(id);
      if (doc) memoryStore.documents.set(id, { ...doc, extractionState: state });
    }
    await mutated(db, "document.state", "document", id, "upsert", { id, extractionState: state });
  },
  async deleteDocument(id: string): Promise<void> {
    const db = await getDatabase();
    if (db) {
      await db.withTransactionAsync(async () => {
        if (isFts5Available()) {
          await db.runAsync("DELETE FROM documents_fts WHERE document_id = ?;", [id]);
        }
        // document_pages cascade; observations.document_id sets null.
        await db.runAsync("DELETE FROM documents WHERE id = ?;", [id]);
      });
    } else {
      memoryStore.documents.delete(id);
      for (const [pageId, page] of memoryStore.documentPages) {
        if (page.documentId === id) memoryStore.documentPages.delete(pageId);
      }
      for (const [obsId, obs] of memoryStore.observations) {
        if (obs.documentId === id) {
          memoryStore.observations.set(obsId, { ...obs, documentId: undefined });
        }
      }
    }
    await mutated(db, "document.delete", "document", id, "delete", { id });
  },

  /* ---------------- observations ---------------- */
  async insertObservations(list: Observation[]): Promise<Observation[]> {
    const db = await getDatabase();
    if (db) {
      await db.withTransactionAsync(async () => {
        for (const o of list) {
          await db.runAsync(
            `INSERT INTO observations (id, patient_scope, document_id, name, value, unit, reference_low,
               reference_high, observed_at, provenance, validation_state, source_span_json)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, value=excluded.value, unit=excluded.unit,
               reference_low=excluded.reference_low, reference_high=excluded.reference_high,
               observed_at=excluded.observed_at, provenance=excluded.provenance,
               validation_state=excluded.validation_state, source_span_json=excluded.source_span_json;`,
            [o.id, o.patientScope, n(o.documentId), o.name, o.value, o.unit, n(o.referenceLow),
             n(o.referenceHigh), n(o.observedAt), o.provenance, o.validationState,
             o.sourceSpan ? JSON.stringify(o.sourceSpan) : null],
          );
        }
      });
    } else {
      for (const o of list) memoryStore.observations.set(o.id, { ...o });
    }
    for (const o of list) {
      await mutated(db, "observation.insert", "observation", o.id, "upsert", o);
    }
    return list;
  },
  async listObservations(scope: string): Promise<Observation[]> {
    const db = await getDatabase();
    if (!db) {
      return [...memoryStore.observations.values()]
        .filter((o) => o.patientScope === scope)
        .sort((a, b) => (b.observedAt ?? "").localeCompare(a.observedAt ?? ""));
    }
    const rows = await db.getAllAsync<Row>(
      "SELECT * FROM observations WHERE patient_scope = ? ORDER BY observed_at DESC, rowid DESC;",
      [scope]);
    return rows.map(toObservation);
  },
  async listObservationsForDocument(docId: string): Promise<Observation[]> {
    const db = await getDatabase();
    if (!db) {
      return [...memoryStore.observations.values()].filter((o) => o.documentId === docId);
    }
    const rows = await db.getAllAsync<Row>(
      "SELECT * FROM observations WHERE document_id = ? ORDER BY rowid;", [docId]);
    return rows.map(toObservation);
  },
  async confirmObservation(
    id: string,
    patch?: Partial<Observation>,
  ): Promise<Observation | null> {
    const db = await getDatabase();
    let current: Observation | null;
    if (db) {
      const row = await db.getFirstAsync<Row>("SELECT * FROM observations WHERE id = ?;", [id]);
      current = row ? toObservation(row) : null;
    } else {
      current = memoryStore.observations.get(id) ?? null;
    }
    if (!current) return null;
    const updated: Observation = {
      ...current,
      ...patch,
      id: current.id,
      patientScope: current.patientScope, // scope can never move via patch
      validationState: "confirmed",
      provenance:
        patch?.provenance ??
        (current.provenance === "imported" ? "ocr_confirmed" : current.provenance),
    };
    await repositories.insertObservations([updated]);
    await writeAudit(db, "observation.confirm", "observation", id);
    return updated;
  },
  async rejectObservation(id: string): Promise<void> {
    const db = await getDatabase();
    if (db) {
      await db.runAsync(
        "UPDATE observations SET validation_state = 'rejected' WHERE id = ?;", [id]);
    } else {
      const obs = memoryStore.observations.get(id);
      if (obs) memoryStore.observations.set(id, { ...obs, validationState: "rejected" });
    }
    await mutated(db, "observation.reject", "observation", id, "upsert",
      { id, validationState: "rejected" });
  },
  async trendFor(scope: string, name: string): Promise<Observation[]> {
    const db = await getDatabase();
    if (!db) {
      return [...memoryStore.observations.values()]
        .filter(
          (o) =>
            o.patientScope === scope &&
            o.name.toLowerCase() === name.toLowerCase() &&
            o.validationState === "confirmed",
        )
        .sort((a, b) => (a.observedAt ?? "").localeCompare(b.observedAt ?? ""));
    }
    const rows = await db.getAllAsync<Row>(
      `SELECT * FROM observations
       WHERE patient_scope = ? AND lower(name) = lower(?) AND validation_state = 'confirmed'
       ORDER BY observed_at ASC, rowid ASC;`,
      [scope, name]);
    return rows.map(toObservation);
  },

  /* ---------------- medications ---------------- */
  async upsertMedication(m: MedicationRecord): Promise<MedicationRecord> {
    const db = await getDatabase();
    if (db) {
      await db.runAsync(
        `INSERT INTO medication_records (id, patient_scope, name, strength, form, schedule_text, started_at, stopped_at, provenance)
         VALUES (?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, strength=excluded.strength, form=excluded.form,
           schedule_text=excluded.schedule_text, started_at=excluded.started_at,
           stopped_at=excluded.stopped_at, provenance=excluded.provenance;`,
        [m.id, m.patientScope, m.name, n(m.strength), n(m.form), n(m.scheduleText),
         n(m.startedAt), n(m.stoppedAt), m.provenance],
      );
    } else {
      memoryStore.medications.set(m.id, { ...m });
    }
    await mutated(db, "medication.upsert", "medication", m.id, "upsert", m);
    return m;
  },
  async listMedications(scope: string): Promise<MedicationRecord[]> {
    const db = await getDatabase();
    if (!db) {
      return [...memoryStore.medications.values()].filter((m) => m.patientScope === scope);
    }
    const rows = await db.getAllAsync<Row>(
      "SELECT * FROM medication_records WHERE patient_scope = ? ORDER BY name;", [scope]);
    return rows.map(toMedication);
  },
  async deleteMedication(id: string): Promise<void> {
    const db = await getDatabase();
    if (db) await db.runAsync("DELETE FROM medication_records WHERE id = ?;", [id]);
    else memoryStore.medications.delete(id);
    await mutated(db, "medication.delete", "medication", id, "delete", { id });
  },

  /* ---------------- encounters ---------------- */
  async upsertEncounter(e: Encounter): Promise<Encounter> {
    const db = await getDatabase();
    if (db) {
      await db.runAsync(
        `INSERT INTO encounters (id, patient_scope, title, kind, starts_at, location, clinician_name, status, created_at)
         VALUES (?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title, kind=excluded.kind, starts_at=excluded.starts_at,
           location=excluded.location, clinician_name=excluded.clinician_name, status=excluded.status;`,
        [e.id, e.patientScope, e.title, e.kind, n(e.startsAt), n(e.location),
         n(e.clinicianName), e.status, e.createdAt],
      );
    } else {
      memoryStore.encounters.set(e.id, { ...e });
    }
    await mutated(db, "encounter.upsert", "encounter", e.id, "upsert", e);
    return e;
  },
  async listEncounters(scope: string): Promise<Encounter[]> {
    const db = await getDatabase();
    if (!db) {
      return [...memoryStore.encounters.values()]
        .filter((e) => e.patientScope === scope)
        .sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? ""));
    }
    const rows = await db.getAllAsync<Row>(
      "SELECT * FROM encounters WHERE patient_scope = ? ORDER BY starts_at ASC;", [scope]);
    return rows.map(toEncounter);
  },

  /* ---------------- notes ---------------- */
  async upsertNote(note: NoteDraft): Promise<NoteDraft> {
    const db = await getDatabase();
    if (db) {
      await db.runAsync(
        `INSERT INTO notes (id, patient_scope, kind, body, status, source_ids_json, model_revision,
           policy_version, created_at, updated_at, approved_by, approved_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET body=excluded.body, status=excluded.status,
           source_ids_json=excluded.source_ids_json, updated_at=excluded.updated_at,
           approved_by=excluded.approved_by, approved_at=excluded.approved_at;`,
        [note.id, note.patientScope, note.kind, note.body, note.status,
         JSON.stringify(note.sourceIds), n(note.modelRevision), note.policyVersion,
         note.createdAt, note.updatedAt, n(note.approvedBy), n(note.approvedAt)],
      );
    } else {
      memoryStore.notes.set(note.id, { ...note });
    }
    await mutated(db, "note.upsert", "note", note.id, "upsert", note);
    return note;
  },
  async listNotes(scope: string): Promise<NoteDraft[]> {
    const db = await getDatabase();
    if (!db) {
      return [...memoryStore.notes.values()]
        .filter((note) => note.patientScope === scope)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    const rows = await db.getAllAsync<Row>(
      "SELECT * FROM notes WHERE patient_scope = ? ORDER BY updated_at DESC;", [scope]);
    return rows.map(toNote);
  },
  async getNote(id: string): Promise<NoteDraft | null> {
    const db = await getDatabase();
    if (!db) return memoryStore.notes.get(id) ?? null;
    const row = await db.getFirstAsync<Row>("SELECT * FROM notes WHERE id = ?;", [id]);
    return row ? toNote(row) : null;
  },
  async updateNoteStatus(
    id: string,
    status: NoteDraft["status"],
    approvedBy?: string,
  ): Promise<void> {
    const db = await getDatabase();
    const updatedAt = nowIso();
    const approvedAt = status === "approved" ? updatedAt : undefined;
    if (db) {
      await db.runAsync(
        `UPDATE notes SET status = ?, updated_at = ?,
           approved_by = COALESCE(?, approved_by), approved_at = COALESCE(?, approved_at)
         WHERE id = ?;`,
        [status, updatedAt, n(approvedBy), n(approvedAt), id],
      );
    } else {
      const note = memoryStore.notes.get(id);
      if (note) {
        memoryStore.notes.set(id, {
          ...note,
          status,
          updatedAt,
          approvedBy: approvedBy ?? note.approvedBy,
          approvedAt: approvedAt ?? note.approvedAt,
        });
      }
    }
    await mutated(db, "note.status", "note", id, "upsert", { id, status, approvedBy });
  },

  /* ---------------- conversations ---------------- */
  async createConversation(scope: string, title: string): Promise<Conversation> {
    const conversation: Conversation = {
      id: newId(),
      patientScope: scope,
      title,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    const db = await getDatabase();
    if (db) {
      await db.runAsync(
        "INSERT INTO conversations (id, patient_scope, title, created_at, updated_at) VALUES (?,?,?,?,?);",
        [conversation.id, scope, title, conversation.createdAt, conversation.updatedAt],
      );
    } else {
      memoryStore.conversations.set(conversation.id, { ...conversation });
    }
    await mutated(db, "conversation.create", "conversation", conversation.id, "upsert", conversation);
    return conversation;
  },
  async listConversations(scope: string): Promise<Conversation[]> {
    const db = await getDatabase();
    if (!db) {
      return [...memoryStore.conversations.values()]
        .filter((c) => c.patientScope === scope)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    const rows = await db.getAllAsync<Row>(
      "SELECT * FROM conversations WHERE patient_scope = ? ORDER BY updated_at DESC;", [scope]);
    return rows.map(toConversation);
  },
  async addMessage(m: Message): Promise<Message> {
    const db = await getDatabase();
    // Resolve the owning scope from the conversation: a message can never be
    // attached to a conversation outside its patient scope.
    let scope: string | null = null;
    if (db) {
      const row = await db.getFirstAsync<Row>(
        "SELECT patient_scope FROM conversations WHERE id = ?;", [m.conversationId]);
      scope = row ? str(row, "patient_scope") : null;
    } else {
      scope = memoryStore.conversations.get(m.conversationId)?.patientScope ?? null;
    }
    if (!scope) throw new Error("Conversation not found for message.");
    if (db) {
      await db.withTransactionAsync(async () => {
        await db.runAsync(
          `INSERT INTO messages (id, conversation_id, patient_scope, role, body, ai_output_json, source_ids_json, created_at)
           VALUES (?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET body=excluded.body, ai_output_json=excluded.ai_output_json,
             source_ids_json=excluded.source_ids_json;`,
          [m.id, m.conversationId, scope, m.role, m.body, n(m.aiOutputJson),
           JSON.stringify(m.sourceIds), m.createdAt],
        );
        await db.runAsync(
          "UPDATE conversations SET updated_at = ? WHERE id = ?;", [m.createdAt, m.conversationId]);
        if (isFts5Available()) {
          await db.runAsync("DELETE FROM messages_fts WHERE message_id = ?;", [m.id]);
          await db.runAsync(
            "INSERT INTO messages_fts (body, message_id, conversation_id, patient_scope) VALUES (?,?,?,?);",
            [m.body, m.id, m.conversationId, scope],
          );
        }
      });
    } else {
      memoryStore.messages.set(m.id, { ...m });
      const conv = memoryStore.conversations.get(m.conversationId);
      if (conv) memoryStore.conversations.set(conv.id, { ...conv, updatedAt: m.createdAt });
    }
    await mutated(db, "message.add", "message", m.id, "upsert", m);
    return m;
  },
  async listMessages(convId: string): Promise<Message[]> {
    const db = await getDatabase();
    if (!db) {
      return [...memoryStore.messages.values()]
        .filter((m) => m.conversationId === convId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    }
    const rows = await db.getAllAsync<Row>(
      "SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC;",
      [convId]);
    return rows.map(toMessage);
  },
  async deleteConversation(id: string): Promise<void> {
    const db = await getDatabase();
    if (db) {
      await db.withTransactionAsync(async () => {
        if (isFts5Available()) {
          await db.runAsync("DELETE FROM messages_fts WHERE conversation_id = ?;", [id]);
        }
        await db.runAsync("DELETE FROM conversations WHERE id = ?;", [id]); // messages cascade
      });
    } else {
      memoryStore.conversations.delete(id);
      for (const [messageId, message] of memoryStore.messages) {
        if (message.conversationId === id) memoryStore.messages.delete(messageId);
      }
    }
    await mutated(db, "conversation.delete", "conversation", id, "delete", { id });
  },

  /* ---------------- references ---------------- */
  async upsertReferencePack(pack: ReferencePack, chunks: ReferenceChunk[]): Promise<void> {
    const db = await getDatabase();
    if (db) {
      await db.withTransactionAsync(async () => {
        await db.runAsync(
          `INSERT INTO reference_packs (id, name, version, jurisdiction, language, reviewed_at, expires_at, license)
           VALUES (?,?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET name=excluded.name, version=excluded.version,
             jurisdiction=excluded.jurisdiction, language=excluded.language,
             reviewed_at=excluded.reviewed_at, expires_at=excluded.expires_at, license=excluded.license;`,
          [pack.id, pack.name, pack.version, n(pack.jurisdiction), pack.language,
           n(pack.reviewedAt), n(pack.expiresAt), pack.license],
        );
        await db.runAsync("DELETE FROM reference_chunks WHERE pack_id = ?;", [pack.id]);
        if (isFts5Available()) {
          await db.runAsync("DELETE FROM reference_chunks_fts WHERE pack_id = ?;", [pack.id]);
        }
        for (const chunk of chunks) {
          await db.runAsync(
            "INSERT INTO reference_chunks (id, pack_id, title, body, source_label) VALUES (?,?,?,?,?);",
            [chunk.id, pack.id, chunk.title, chunk.body, chunk.sourceLabel],
          );
          if (isFts5Available()) {
            await db.runAsync(
              "INSERT INTO reference_chunks_fts (title, body, source_label, chunk_id, pack_id) VALUES (?,?,?,?,?);",
              [chunk.title, chunk.body, chunk.sourceLabel, chunk.id, pack.id],
            );
          }
        }
      });
    } else {
      memoryStore.referencePacks.set(pack.id, { ...pack });
      for (const [chunkId, chunk] of memoryStore.referenceChunks) {
        if (chunk.packId === pack.id) memoryStore.referenceChunks.delete(chunkId);
      }
      for (const chunk of chunks) {
        memoryStore.referenceChunks.set(chunk.id, { ...chunk, packId: pack.id });
      }
    }
    await writeAudit(db, "reference_pack.upsert", "reference_pack", pack.id);
  },
  async listReferencePacks(): Promise<ReferencePack[]> {
    const db = await getDatabase();
    if (!db) return [...memoryStore.referencePacks.values()];
    const rows = await db.getAllAsync<Row>("SELECT * FROM reference_packs ORDER BY name;");
    return rows.map(toReferencePack);
  },
  async searchReferences(query: string, limit = 8): Promise<ReferenceChunk[]> {
    const db = await getDatabase();
    const cappedLimit = Math.max(1, Math.min(limit, 50));
    if (!db) {
      const terms = query.toLowerCase().split(/\s+/).filter((t) => t.length >= 2);
      if (terms.length === 0) return [];
      return [...memoryStore.referenceChunks.values()]
        .map((chunk) => {
          const haystack = `${chunk.title} ${chunk.body}`.toLowerCase();
          const score = terms.reduce((acc, t) => acc + (haystack.includes(t) ? 1 : 0), 0);
          return { chunk, score };
        })
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, cappedLimit)
        .map((x) => x.chunk);
    }
    const match = ftsQuery(query);
    if (isFts5Available() && match) {
      try {
        const rows = await db.getAllAsync<Row>(
          `SELECT c.* FROM reference_chunks_fts f
           JOIN reference_chunks c ON c.id = f.chunk_id
           WHERE reference_chunks_fts MATCH ?
           ORDER BY rank LIMIT ?;`,
          [match, cappedLimit]);
        if (rows.length > 0) return rows.map(toReferenceChunk);
      } catch {
        /* fall through to LIKE */
      }
    }
    const pattern = likePattern(query.trim());
    const rows = await db.getAllAsync<Row>(
      `SELECT * FROM reference_chunks
       WHERE title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\' LIMIT ?;`,
      [pattern, pattern, cappedLimit]);
    return rows.map(toReferenceChunk);
  },

  /* ---------------- consent / audit ---------------- */
  async recordConsent(e: ConsentEvent): Promise<void> {
    const db = await getDatabase();
    if (db) {
      await db.runAsync(
        `INSERT INTO consent_events (id, patient_scope, kind, granted, detail, created_at)
         VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING;`,
        [e.id, e.patientScope, e.kind, e.granted ? 1 : 0, n(e.detail), e.createdAt],
      );
    } else {
      memoryStore.consentEvents.set(e.id, { ...e });
    }
    await mutated(db, "consent.record", "consent_event", e.id, "upsert", e);
  },
  async listConsent(scope: string): Promise<ConsentEvent[]> {
    const db = await getDatabase();
    if (!db) {
      return [...memoryStore.consentEvents.values()]
        .filter((e) => e.patientScope === scope)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    const rows = await db.getAllAsync<Row>(
      "SELECT * FROM consent_events WHERE patient_scope = ? ORDER BY created_at DESC;", [scope]);
    return rows.map(toConsent);
  },
  async recordAudit(e: AuditEvent): Promise<void> {
    const db = await getDatabase();
    if (db) {
      await db.runAsync(
        `INSERT INTO audit_events (id, actor_role, action, entity, entity_id, created_at)
         VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING;`,
        [e.id, e.actorRole, e.action, n(e.entity), n(e.entityId), e.createdAt],
      );
    } else {
      memoryStore.auditEvents.set(e.id, { ...e });
    }
  },
  async listAudit(limit = 100): Promise<AuditEvent[]> {
    const db = await getDatabase();
    const cappedLimit = Math.max(1, Math.min(limit, 1000));
    if (!db) {
      return [...memoryStore.auditEvents.values()]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, cappedLimit);
    }
    const rows = await db.getAllAsync<Row>(
      "SELECT * FROM audit_events ORDER BY created_at DESC, rowid DESC LIMIT ?;", [cappedLimit]);
    return rows.map(toAudit);
  },

  /* ---------------- model installations ---------------- */
  async upsertModelInstallation(m: ModelInstallation): Promise<void> {
    const db = await getDatabase();
    if (db) {
      await db.runAsync(
        `INSERT INTO model_installations (model_id, revision, bytes, sha256, installed_at, state)
         VALUES (?,?,?,?,?,?)
         ON CONFLICT(model_id) DO UPDATE SET revision=excluded.revision, bytes=excluded.bytes,
           sha256=excluded.sha256, installed_at=excluded.installed_at, state=excluded.state;`,
        [m.modelId, m.revision, m.bytes, m.sha256, m.installedAt, m.state],
      );
    } else {
      memoryStore.modelInstallations.set(m.modelId, { ...m });
    }
    await writeAudit(db, "model_installation.upsert", "model_installation", m.modelId);
  },
  async listModelInstallations(): Promise<ModelInstallation[]> {
    const db = await getDatabase();
    if (!db) return [...memoryStore.modelInstallations.values()];
    const rows = await db.getAllAsync<Row>(
      "SELECT * FROM model_installations ORDER BY installed_at DESC;");
    return rows.map(toModelInstallation);
  },
  async deleteModelInstallation(modelId: string): Promise<void> {
    const db = await getDatabase();
    if (db) await db.runAsync("DELETE FROM model_installations WHERE model_id = ?;", [modelId]);
    else memoryStore.modelInstallations.delete(modelId);
    await writeAudit(db, "model_installation.delete", "model_installation", modelId);
  },

  /* ---------------- sync outbox ---------------- */
  async enqueueOutbox(item: SyncOutboxItem): Promise<void> {
    const db = await getDatabase();
    if (db) {
      await db.runAsync(
        `INSERT INTO sync_outbox (id, entity, entity_id, operation, payload_json, attempts, created_at, last_error)
         VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING;`,
        [item.id, item.entity, item.entityId, item.operation, item.payloadJson,
         item.attempts, item.createdAt, n(item.lastError)],
      );
    } else {
      memoryStore.syncOutbox.set(item.id, { ...item });
    }
  },
  async listOutbox(): Promise<SyncOutboxItem[]> {
    const db = await getDatabase();
    if (!db) {
      return [...memoryStore.syncOutbox.values()].sort((a, b) =>
        a.createdAt.localeCompare(b.createdAt));
    }
    const rows = await db.getAllAsync<Row>(
      "SELECT * FROM sync_outbox ORDER BY created_at ASC, rowid ASC;");
    return rows.map(toOutbox);
  },
  async removeOutbox(id: string): Promise<void> {
    const db = await getDatabase();
    if (db) await db.runAsync("DELETE FROM sync_outbox WHERE id = ?;", [id]);
    else memoryStore.syncOutbox.delete(id);
  },
  async markOutboxAttempt(id: string, error: string): Promise<void> {
    const db = await getDatabase();
    // Error text is truncated and must never contain PHI (callers pass codes).
    const safeError = error.slice(0, 200);
    if (db) {
      await db.runAsync(
        "UPDATE sync_outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?;",
        [safeError, id]);
    } else {
      const item = memoryStore.syncOutbox.get(id);
      if (item) {
        memoryStore.syncOutbox.set(id, {
          ...item,
          attempts: item.attempts + 1,
          lastError: safeError,
        });
      }
    }
  },

  /* ---------------- unified search (scope-isolated) ---------------- */
  async searchAll(
    scope: string,
    query: string,
  ): Promise<{
    documents: DocumentRecord[];
    observations: Observation[];
    messages: Message[];
    references: ReferenceChunk[];
  }> {
    const db = await getDatabase();
    const trimmed = query.trim();
    if (!trimmed) return { documents: [], observations: [], messages: [], references: [] };
    const references = await repositories.searchReferences(trimmed, 8);

    if (!db) {
      const q = trimmed.toLowerCase();
      return {
        documents: [...memoryStore.documents.values()].filter(
          (d) => d.patientScope === scope && d.title.toLowerCase().includes(q)),
        observations: [...memoryStore.observations.values()].filter(
          (o) => o.patientScope === scope && o.name.toLowerCase().includes(q)),
        messages: [...memoryStore.messages.values()].filter((m) => {
          const conv = memoryStore.conversations.get(m.conversationId);
          return conv?.patientScope === scope && m.body.toLowerCase().includes(q);
        }),
        references,
      };
    }

    const pattern = likePattern(trimmed);
    const match = ftsQuery(trimmed);
    let documents: DocumentRecord[] = [];
    let messages: Message[] = [];
    if (isFts5Available() && match) {
      try {
        const docRows = await db.getAllAsync<Row>(
          `SELECT d.* FROM documents_fts f JOIN documents d ON d.id = f.document_id
           WHERE documents_fts MATCH ? AND f.patient_scope = ? ORDER BY rank LIMIT 20;`,
          [match, scope]);
        documents = docRows.map(toDocument);
        const msgRows = await db.getAllAsync<Row>(
          `SELECT m.* FROM messages_fts f JOIN messages m ON m.id = f.message_id
           WHERE messages_fts MATCH ? AND f.patient_scope = ? ORDER BY rank LIMIT 20;`,
          [match, scope]);
        messages = msgRows.map(toMessage);
      } catch {
        documents = [];
        messages = [];
      }
    }
    if (documents.length === 0) {
      const rows = await db.getAllAsync<Row>(
        `SELECT * FROM documents WHERE patient_scope = ? AND title LIKE ? ESCAPE '\\'
         ORDER BY imported_at DESC LIMIT 20;`,
        [scope, pattern]);
      documents = rows.map(toDocument);
    }
    if (messages.length === 0) {
      const rows = await db.getAllAsync<Row>(
        `SELECT * FROM messages WHERE patient_scope = ? AND body LIKE ? ESCAPE '\\'
         ORDER BY created_at DESC LIMIT 20;`,
        [scope, pattern]);
      messages = rows.map(toMessage);
    }
    const obsRows = await db.getAllAsync<Row>(
      `SELECT * FROM observations WHERE patient_scope = ? AND name LIKE ? ESCAPE '\\'
       ORDER BY observed_at DESC LIMIT 20;`,
      [scope, pattern]);
    return { documents, observations: obsRows.map(toObservation), messages, references };
  },
};

/* ------------------------------------------------------------------ */
/* Synthetic demo seed. Clearly labeled, fixed ids, idempotent.        */
/* Contains NO real patient data and NO licensed reference text.       */
/* ------------------------------------------------------------------ */

export const DEMO_IDS = {
  profile: "00000000-0000-4000-8000-000000000001",
  patientScope: "00000000-0000-4000-8000-000000000002",
  document: "00000000-0000-4000-8000-000000000003",
  documentPage: "00000000-0000-4000-8000-000000000004",
  medication: "00000000-0000-4000-8000-000000000005",
  encounter: "00000000-0000-4000-8000-000000000006",
  referencePack: "synthetic-demo-pack",
} as const;


/* ------------------------------------------------------------------ */
/* NON-PRODUCTION fallback write guard.                                */
/*                                                                     */
/* Real records may only be written when the native vault is present   */
/* AND the SQLCipher database is open with cipher_version proven       */
/* (getDatabaseStatus().canStoreRealRecords). Otherwise only synthetic */
/* demo data is accepted: writes inside withSyntheticDemoData(),       */
/* records explicitly labeled synthetic, or demo-scope/demo-id rows.   */
/* Deletes (erasure) and model-installation metadata are not gated.    */
/* ------------------------------------------------------------------ */

const GUARDED_WRITE_METHODS = new Set([
  "upsertProfile",
  "createPatientScope",
  "archivePatientScope",
  "insertDocument",
  "updateDocumentState",
  "insertObservations",
  "confirmObservation",
  "rejectObservation",
  "upsertMedication",
  "upsertEncounter",
  "upsertNote",
  "updateNoteStatus",
  "createConversation",
  "addMessage",
  "upsertReferencePack",
  "recordConsent",
  "recordAudit",
  "enqueueOutbox",
]);

const DEMO_ID_VALUES = new Set<string>(Object.values(DEMO_IDS));

function isDemoId(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (DEMO_ID_VALUES.has(value) ||
      value.startsWith("00000000-0000-4000-8000-0000000001"))
  );
}

/**
 * Synthetic only via explicit labeling or demo identity fields. Record
 * body/title text is deliberately not scanned, so real content cannot
 * spoof its way into the fallback.
 */
function looksSynthetic(value: unknown, depth = 0): boolean {
  if (depth > 3 || value === null || value === undefined) return false;
  if (typeof value === "string") return isDemoId(value);
  if (Array.isArray(value)) return value.some((v) => looksSynthetic(v, depth + 1));
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return (
      record.synthetic === true ||
      isDemoId(record.id) ||
      isDemoId(record.patientScope) ||
      isDemoId(record.packId) ||
      isDemoId(record.ownerProfileId) ||
      isDemoId(record.documentId) ||
      isDemoId(record.conversationId)
    );
  }
  return false;
}

async function assertWriteAllowed(method: string, args: unknown[]): Promise<void> {
  if (isSyntheticDemoContext() || args.some((a) => looksSynthetic(a))) return;
  // Opening the database runs the biometric gate + SQLCipher proof; only a
  // proven encrypted database may accept real records.
  await getDatabase();
  const status = getDatabaseStatus();
  if (status.canStoreRealRecords) return;
  if (status.vault.mode === "native") {
    // The native encrypted vault IS present; report the real reason the
    // encrypted database could not open instead of claiming a non-production
    // fallback build.
    throw new VaultUnavailableError(
      status.errorCode ?? "unknown",
      describeNativeUnavailable(method, status.errorCode, status.message),
    );
  }
  throw new NonProductionFallbackError(
    `NON-PRODUCTION fallback: refusing to store a real record via ${method} because the encrypted native vault database is unavailable in this build. Only synthetic demo data is allowed here.`,
  );
}

/** Honest, user-actionable message for a native vault that failed to open. */
function describeNativeUnavailable(
  method: string,
  errorCode: string | null,
  fallbackMessage: string,
): string {
  const prefix = `Cannot save records (${method}): `;
  switch (errorCode) {
    case "biometric_not_enrolled":
      return (
        prefix +
        "biometric unlock is required for this vault, but biometrics are not enrolled on this device. Enroll Face ID/Touch ID in device Settings, or wipe local data to start fresh."
      );
    case "biometric_denied":
    case "cancelled":
      return prefix + "vault unlock was cancelled. Unlock Medora to save records.";
    case "biometric_unavailable":
      return prefix + "biometric unlock is unavailable on this device. Unlock Medora to save records.";
    case "biometric_lockout":
      return prefix + "biometric authentication is locked out. Unlock your device passcode and try again.";
    case "enrollment_changed":
      return prefix + "biometric enrollment changed, so the vault key was invalidated. Wipe local data to start fresh.";
    case "sqlcipher_unavailable":
      return prefix + "the encrypted SQLCipher database engine is unavailable in this build.";
    case "unsupported":
      return prefix + "the encrypted local database engine is unavailable in this build.";
    default:
      return prefix + fallbackMessage + (errorCode ? ` (code: ${errorCode})` : "");
  }
}

export const repositories: typeof rawRepositories = new Proxy(rawRepositories, {
  get(target, prop, receiver) {
    const value = Reflect.get(target, prop, receiver);
    if (typeof prop !== "string" || typeof value !== "function") return value;
    if (!GUARDED_WRITE_METHODS.has(prop)) return value.bind(target);
    return async (...args: unknown[]) => {
      await assertWriteAllowed(prop, args);
      return (value as (...a: unknown[]) => unknown).apply(target, args);
    };
  },
});

export async function seedDemoData(): Promise<void> {
  return withSyntheticDemoData(seedDemoDataInner);
}

async function seedDemoDataInner(): Promise<void> {
  const existing = await repositories.getPatientScope(DEMO_IDS.patientScope);
  if (existing) return; // idempotent

  await repositories.upsertProfile({
    id: DEMO_IDS.profile,
    role: "patient",
    displayName: "Synthetic Demo User",
    locale: "en",
    createdAt: "2026-01-01T09:00:00.000Z",
  });
  await repositories.createPatientScope({
    id: DEMO_IDS.patientScope,
    ownerProfileId: DEMO_IDS.profile,
    displayName: "Synthetic Demo Patient",
    dateOfBirth: "1980-01-01",
    notes: "Synthetic demo data only. Not a real person.",
    createdAt: "2026-01-01T09:00:00.000Z",
    synthetic: true,
  });

  const scope = DEMO_IDS.patientScope;
  const labText = [
    "Synthetic Demo Laboratory — SYNTHETIC REPORT, NOT A REAL RESULT",
    "HbA1c 7.8 % 4.0-5.6",
    "Fasting Glucose 142 mg/dL 70-99",
    "Hemoglobin 13.9 g/dL 12.0-15.5",
    "Creatinine 0.9 mg/dL 0.5-1.1",
    "LDL Cholesterol 168 mg/dL 0-99",
  ].join("\n");

  await repositories.insertDocument(
    {
      id: DEMO_IDS.document,
      patientScope: scope,
      kind: "lab_report",
      title: "Synthetic Demo Lab Report",
      mimeType: "text/plain",
      pageCount: 1,
      vaultPath: "memory-vault://synthetic-demo/lab-report.txt",
      sha256: sha256HexSync(labText),
      importedAt: "2026-01-02T09:00:00.000Z",
      extractionState: "confirmed",
    },
    [
      {
        id: DEMO_IDS.documentPage,
        documentId: DEMO_IDS.document,
        pageIndex: 0,
        ocrText: labText,
      },
    ],
  );

  const observation = (
    suffix: string,
    name: string,
    value: number,
    unit: string,
    referenceLow: number,
    referenceHigh: number,
  ): Observation => ({
    id: `00000000-0000-4000-8000-0000000001${suffix}`,
    patientScope: scope,
    documentId: DEMO_IDS.document,
    name,
    value,
    unit,
    referenceLow,
    referenceHigh,
    observedAt: "2026-01-02T09:00:00.000Z",
    provenance: "ocr_confirmed",
    validationState: "confirmed",
    sourceSpan: { page: 0, x: 0, y: 0, width: 0, height: 0, text: `${name} ${value} ${unit}` },
  });

  await repositories.insertObservations([
    observation("01", "HbA1c", 7.8, "%", 4.0, 5.6), // flagged above printed range
    observation("02", "Fasting Glucose", 142, "mg/dL", 70, 99), // flagged above
    observation("03", "Hemoglobin", 13.9, "g/dL", 12.0, 15.5), // within
    observation("04", "Creatinine", 0.9, "mg/dL", 0.5, 1.1), // within
    observation("05", "LDL Cholesterol", 168, "mg/dL", 0, 99), // flagged above
  ]);

  await repositories.upsertMedication({
    id: DEMO_IDS.medication,
    patientScope: scope,
    name: "Metformin (synthetic demo)",
    strength: "500 mg",
    form: "tablet",
    scheduleText: "Synthetic demo schedule text entered by the demo user.",
    startedAt: "2026-01-01T09:00:00.000Z",
    provenance: "manual",
  });

  await repositories.upsertEncounter({
    id: DEMO_IDS.encounter,
    patientScope: scope,
    title: "Synthetic demo clinic visit",
    kind: "clinic_visit",
    startsAt: "2026-02-01T10:00:00.000Z",
    location: "Synthetic Demo Clinic",
    clinicianName: "Dr. Synthetic Demo",
    status: "scheduled",
    createdAt: "2026-01-01T09:00:00.000Z",
  });

  await repositories.upsertReferencePack(
    {
      id: DEMO_IDS.referencePack,
      name: "Synthetic Demo Reference Pack",
      version: "0.0.1-demo",
      language: "en",
      license: "synthetic-demo",
    },
    [
      {
        id: "synthetic-demo-hba1c",
        packId: DEMO_IDS.referencePack,
        title: "HbA1c (synthetic demo excerpt)",
        body: "SYNTHETIC DEMO TEXT, not medical guidance: HbA1c is a lab test that reflects average blood glucose over roughly three months. Discuss any result with a qualified clinician.",
        sourceLabel: "Synthetic Demo Reference Pack",
      },
      {
        id: "synthetic-demo-metformin",
        packId: DEMO_IDS.referencePack,
        title: "Metformin (synthetic demo excerpt)",
        body: "SYNTHETIC DEMO TEXT, not medical guidance: Metformin is a medicine commonly prescribed for type 2 diabetes. Never start, stop, or change a dose without a qualified clinician.",
        sourceLabel: "Synthetic Demo Reference Pack",
      },
      {
        id: "synthetic-demo-ldl",
        packId: DEMO_IDS.referencePack,
        title: "LDL cholesterol (synthetic demo excerpt)",
        body: "SYNTHETIC DEMO TEXT, not medical guidance: LDL cholesterol is one part of a lipid panel. Interpretation depends on overall risk and must be done by a qualified clinician.",
        sourceLabel: "Synthetic Demo Reference Pack",
      },
    ],
  );
}
