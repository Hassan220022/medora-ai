import type { AiOutput, DeviceCapabilities, DocumentRecord, EngineState, MedicationRecord, NoteDraft, Observation, ProfessionalStatus, Role } from "@medora/contracts";

export type { AiOutput, DeviceCapabilities, DocumentRecord, EngineState, MedicationRecord, NoteDraft, Observation, ProfessionalStatus, Role };

export interface Profile { id: string; role: Role; displayName: string; locale: "en" | "ar"; createdAt: string; }
export interface PatientScope { id: string; ownerProfileId: string; displayName: string; dateOfBirth?: string; notes?: string; createdAt: string; archivedAt?: string; synthetic?: boolean; }
export interface DocumentPage { id: string; documentId: string; pageIndex: number; vaultPath?: string; ocrText?: string; width?: number; height?: number; }
export interface Encounter { id: string; patientScope: string; title: string; kind: string; startsAt?: string; location?: string; clinicianName?: string; status: "scheduled" | "completed" | "cancelled"; createdAt: string; }
export interface Conversation { id: string; patientScope: string; title: string; createdAt: string; updatedAt: string; }
export interface Message { id: string; conversationId: string; role: "user" | "assistant" | "system"; body: string; aiOutputJson?: string; sourceIds: string[]; createdAt: string; }
export interface ReferencePack { id: string; name: string; version: string; jurisdiction?: string; language: string; reviewedAt?: string; expiresAt?: string; license: string; }
export interface ReferenceChunk { id: string; packId: string; title: string; body: string; sourceLabel: string; }
export interface ConsentEvent { id: string; patientScope: string; kind: string; granted: boolean; detail?: string; createdAt: string; }
export interface AuditEvent { id: string; actorRole: Role; action: string; entity?: string; entityId?: string; createdAt: string; }
export interface ModelInstallation { modelId: string; revision: string; bytes: number; sha256: string; installedAt: string; state: EngineState; }
export interface SyncOutboxItem { id: string; entity: string; entityId: string; operation: "upsert" | "delete"; payloadJson: string; attempts: number; createdAt: string; lastError?: string; }

export type AiResult =
  | { status: "ok"; output: AiOutput }
  | { status: "red_flag"; guidance: string; flagId?: string }
  | { status: "engine_unavailable"; message: string }
  | { status: "abstention"; output: AiOutput };

export interface ExtractedCandidate {
  tempId: string; name: string; value: number; unit: string;
  referenceLow?: number; referenceHigh?: number; page: number; sourceText: string; confidence?: number;
}
export interface ImportResult { document: DocumentRecord; pages: DocumentPage[]; candidates: ExtractedCandidate[]; ocrAvailable: boolean; }
