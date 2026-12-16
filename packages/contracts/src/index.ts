import { z } from "zod";

/* ---------- Roles, capabilities, engine ---------- */
export const RoleSchema = z.enum(["guest", "patient", "clinician", "admin"]);
export type Role = z.infer<typeof RoleSchema>;

export const EngineStateSchema = z.enum([
  "unsupported", "absent", "downloading", "verifying", "ready",
  "loading", "running", "suspended", "error",
]);
export type EngineState = z.infer<typeof EngineStateSchema>;

export const EngineErrorCodeSchema = z.enum([
  "unsupported_device", "low_storage", "memory_pressure", "thermal_limit",
  "integrity_failure", "offline_asset_unavailable", "cancelled",
  "invalid_input", "runtime_failure", "license_not_accepted",
]);
export type EngineErrorCode = z.infer<typeof EngineErrorCodeSchema>;

export const DeviceCapabilitiesSchema = z.object({
  platform: z.enum(["ios", "android", "web", "unknown"]),
  osVersion: z.string(),
  totalRamBytes: z.number().int().nonnegative(),
  availableRamBytes: z.number().int().nonnegative().optional(),
  freeStorageBytes: z.number().int().nonnegative(),
  gpuSupported: z.boolean(),
  tpuSupported: z.boolean().default(false),
  thermalState: z.enum(["nominal", "fair", "serious", "critical", "unknown"]).default("unknown"),
  certifiedProfile: z.enum(["certified", "experimental", "unsupported"]),
  features: z.object({
    text: z.boolean(), vision: z.boolean(), audio: z.boolean(), toolCalling: z.boolean(),
  }),
});
export type DeviceCapabilities = z.infer<typeof DeviceCapabilitiesSchema>;

export const InstalledModelSchema = z.object({
  modelId: z.string(), revision: z.string(), bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i), installedAt: z.string().datetime(),
  runtimeMinVersion: z.string(), policyVersion: z.string(),
});
export type InstalledModel = z.infer<typeof InstalledModelSchema>;

export const EngineConfigSchema = z.object({
  modelId: z.string(),
  backend: z.enum(["cpu", "gpu", "tpu"]).default("gpu"),
  contextTokens: z.union([z.literal(4096), z.literal(8192)]).default(8192),
  maxOutputTokens: z.number().int().min(64).max(4096).default(1024),
  temperature: z.number().min(0).max(1).default(0.2),
  thinkingEnabled: z.boolean().default(false),
});
export type EngineConfig = z.infer<typeof EngineConfigSchema>;

export const InferenceRequestSchema = z.object({
  requestId: z.string().uuid(),
  sessionId: z.string(),
  patientScope: z.string(),
  policyId: z.string(),
  systemPrompt: z.string().max(12000),
  userPrompt: z.string().max(24000),
  imagePaths: z.array(z.string()).max(4).default([]),
  audioPath: z.string().optional(),
  toolNames: z.array(z.string()).max(8).default([]),
});
export type InferenceRequest = z.infer<typeof InferenceRequestSchema>;

/** Application contract implemented by the native Expo module (not a vendor API). */
export interface MedicalEngine {
  probe(): Promise<DeviceCapabilities>;
  install(modelId: string): Promise<InstalledModel>;
  load(config: EngineConfig): Promise<void>;
  createSession(patientScope: string, policyId: string): Promise<string>;
  generate(request: InferenceRequest): Promise<{ requestId: string }>;
  cancel(requestId: string): Promise<void>;
  closeSession(sessionId: string): Promise<void>;
  unload(): Promise<void>;
  remove(modelId: string): Promise<void>;
}

export type EngineEvent =
  | { type: "downloadProgress"; modelId: string; receivedBytes: number; totalBytes: number }
  | { type: "engineState"; state: EngineState }
  | { type: "tokenBatch"; requestId: string; text: string }
  | { type: "inferenceComplete"; requestId: string; finishReason: "stop" | "length" | "cancelled" }
  | { type: "inferenceError"; requestId: string; code: EngineErrorCode; message: string }
  | { type: "thermalWarning"; state: string }
  | { type: "memoryWarning" };

/* ---------- Local clinical data ---------- */
export const ObservationSchema = z.object({
  id: z.string().uuid(),
  patientScope: z.string(),
  documentId: z.string().uuid().optional(),
  name: z.string().min(1),
  value: z.number(),
  unit: z.string().min(1),
  referenceLow: z.number().optional(),
  referenceHigh: z.number().optional(),
  observedAt: z.string().datetime().optional(),
  provenance: z.enum(["ocr_confirmed", "manual", "clinician", "imported"]),
  validationState: z.enum(["unconfirmed", "confirmed", "rejected"]),
  sourceSpan: z.object({
    page: z.number().int().nonnegative(),
    x: z.number(), y: z.number(), width: z.number(), height: z.number(),
    text: z.string(),
  }).optional(),
});
export type Observation = z.infer<typeof ObservationSchema>;

export const RangeFlagSchema = z.enum(["below", "within", "above", "unknown"]);
export type RangeFlag = z.infer<typeof RangeFlagSchema>;

/** Deterministic range check. Never infer a missing range. Units must match exactly. */
export function flagObservation(
  obs: Pick<Observation, "value" | "unit" | "referenceLow" | "referenceHigh">,
  expectedUnit?: string,
): RangeFlag {
  if (expectedUnit && obs.unit.trim().toLowerCase() !== expectedUnit.trim().toLowerCase()) return "unknown";
  if (obs.referenceLow === undefined && obs.referenceHigh === undefined) return "unknown";
  if (obs.referenceLow !== undefined && obs.value < obs.referenceLow) return "below";
  if (obs.referenceHigh !== undefined && obs.value > obs.referenceHigh) return "above";
  return "within";
}

export const DocumentRecordSchema = z.object({
  id: z.string().uuid(), patientScope: z.string(),
  kind: z.enum(["lab_report", "medical_letter", "prescription", "imaging_report", "other"]),
  title: z.string(), mimeType: z.string(), pageCount: z.number().int().positive(),
  vaultPath: z.string(), sha256: z.string(),
  importedAt: z.string().datetime(),
  extractionState: z.enum(["pending", "extracted", "confirmed", "failed"]),
});
export type DocumentRecord = z.infer<typeof DocumentRecordSchema>;

export const MedicationRecordSchema = z.object({
  id: z.string().uuid(), patientScope: z.string(), name: z.string().min(1),
  strength: z.string().optional(), form: z.string().optional(),
  scheduleText: z.string().optional(), // user-entered text; never AI-prescribed
  startedAt: z.string().datetime().optional(), stoppedAt: z.string().datetime().optional(),
  provenance: z.enum(["manual", "clinician", "imported"]),
});
export type MedicationRecord = z.infer<typeof MedicationRecordSchema>;

export const NoteDraftSchema = z.object({
  id: z.string().uuid(), patientScope: z.string(),
  kind: z.enum(["soap", "visit_summary", "report", "visit_questions"]),
  body: z.string(), status: z.enum(["ai_draft", "clinician_edited", "approved", "exported"]),
  sourceIds: z.array(z.string()), modelRevision: z.string().optional(),
  policyVersion: z.string(), createdAt: z.string().datetime(), updatedAt: z.string().datetime(),
  approvedBy: z.string().optional(), approvedAt: z.string().datetime().optional(),
});
export type NoteDraft = z.infer<typeof NoteDraftSchema>;

/* ---------- Structured AI output (validated before render) ---------- */
const base = {
  summary: z.string().min(1).max(4000),
  sourceIds: z.array(z.string()).max(32),
  limitations: z.array(z.string().max(500)).max(8),
  reviewRequired: z.boolean(),
};
export const AiOutputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("explanation"), ...base,
    items: z.array(z.object({ title: z.string(), body: z.string(), sourceIds: z.array(z.string()) })).max(16) }),
  z.object({ kind: z.literal("lab_table"), ...base,
    items: z.array(z.object({ name: z.string(), value: z.number(), unit: z.string(),
      flag: RangeFlagSchema, plainLanguage: z.string().max(600) })).max(64) }),
  z.object({ kind: z.literal("visit_questions"), ...base,
    items: z.array(z.object({ question: z.string().max(400), why: z.string().max(400) })).max(16) }),
  z.object({ kind: z.literal("note_draft"), ...base,
    items: z.array(z.object({ section: z.string(), body: z.string().max(6000) })).max(12) }),
  z.object({ kind: z.literal("abstention"), ...base, items: z.array(z.never()).max(0),
    reason: z.enum(["insufficient_sources", "out_of_scope", "unsafe_request", "unconfirmed_data", "emergency_redirect"]) }),
]);
export type AiOutput = z.infer<typeof AiOutputSchema>;

/** Parse model JSON; on any failure return a safe abstention — never partial medical tables. */
export function parseAiOutput(raw: string): AiOutput {
  try {
    const parsed = AiOutputSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
  } catch { /* fall through */ }
  return { kind: "abstention", summary: "I could not produce a verified answer from the available sources.",
    sourceIds: [], limitations: ["Structured output failed validation."], reviewRequired: true,
    items: [], reason: "insufficient_sources" };
}

/* ---------- Model manifest / registry ---------- */
export const ModelManifestSchema = z.object({
  modelId: z.string(), revision: z.string(), runtimeMinVersion: z.string(),
  downloadBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/i),
  chunks: z.array(z.object({ index: z.number().int().nonnegative(), bytes: z.number().int().positive(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/i), url: z.string().url() })).min(1),
  licenseNotice: z.string(), policyVersion: z.string(),
  supportedFeatures: z.array(z.enum(["text", "vision", "audio", "tool_calling"])),
  signedAt: z.string().datetime(), signature: z.string(),
  signatureAlgorithm: z.enum(["ed25519"]).default("ed25519"),
  keyId: z.string().min(1).default("embedded-release-v1"), // enables signing-key rotation without an app update
  hardwareVariants: z.array(z.object({
    variantId: z.string(), backend: z.enum(["cpu", "gpu", "tpu"]),
    minRamBytes: z.number().int().positive(),
  })).default([]),
  revoked: z.boolean().default(false),
});
export type ModelManifest = z.infer<typeof ModelManifestSchema>;

/* ---------- Backend API v1 ---------- */
export const ProfessionalStatusSchema = z.object({
  status: z.enum(["not_submitted", "pending", "verified", "rejected", "expired", "revoked"]),
  jurisdiction: z.string().optional(), expiresAt: z.string().datetime().optional(),
  offlineAuthorizationExpiresAt: z.string().datetime().optional(),
});
export type ProfessionalStatus = z.infer<typeof ProfessionalStatusSchema>;

export const ConsentGrantSchema = z.object({
  id: z.string().uuid(), grantorId: z.string(), granteeId: z.string(),
  scope: z.array(z.enum(["read_records", "read_documents", "write_notes", "share_export"])),
  createdAt: z.string().datetime(), expiresAt: z.string().datetime().optional(),
  revokedAt: z.string().datetime().optional(),
});
export type ConsentGrant = z.infer<typeof ConsentGrantSchema>;

export const SyncChangeSchema = z.object({
  entity: z.string(), entityId: z.string().uuid(), version: z.number().int().positive(),
  tombstone: z.boolean().default(false), payload: z.record(z.string(), z.unknown()).optional(),
  updatedAt: z.string().datetime(),
});
export type SyncChange = z.infer<typeof SyncChangeSchema>;
