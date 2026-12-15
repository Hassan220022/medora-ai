import { z } from "zod";
import { ModelManifestSchema, ProfessionalStatusSchema } from "@medora/contracts";

/** Admin domain types. Minimal metadata only — no patient records / PHI ever. */
export const VerificationStatusSchema = ProfessionalStatusSchema.shape.status;
export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;

export const VerificationRequestSchema = z.object({
  id: z.string(), subjectId: z.string(), displayName: z.string(),
  profession: z.string(), jurisdiction: z.string(),
  registerName: z.string().optional(), registerNumberMasked: z.string().optional(),
  status: VerificationStatusSchema,
  submittedAt: z.string(), reviewedAt: z.string().optional(),
  reviewedBy: z.string().optional(), expiresAt: z.string().optional(),
  decisionReason: z.string().optional(),
  documents: z.array(z.object({
    id: z.string(), kind: z.string(), fileName: z.string(),
    sha256: z.string(), uploadedAt: z.string(), sizeBytes: z.number().int().nonnegative(),
  })).default([]),
});
export type VerificationRequest = z.infer<typeof VerificationRequestSchema>;

export const ModelReleaseSchema = z.object({
  id: z.string(), modelId: z.string(), revision: z.string(),
  status: z.enum(["draft", "staged", "released", "revoked", "superseded"]),
  rolloutPercent: z.number().min(0).max(100),
  policyVersion: z.string(), runtimeMinVersion: z.string(),
  downloadBytes: z.number().int().positive(), sha256: z.string(),
  createdAt: z.string(), releasedAt: z.string().optional(),
  revokedAt: z.string().optional(), revocationReason: z.string().optional(),
  manifest: ModelManifestSchema.optional(),
});
export type ModelRelease = z.infer<typeof ModelReleaseSchema>;

export const ReferencePackSchema = z.object({
  id: z.string(), name: z.string(), version: z.string(),
  jurisdiction: z.string(), language: z.string(),
  status: z.enum(["draft", "published", "expired", "revoked"]),
  publishedAt: z.string().optional(), reviewDueAt: z.string().optional(),
  expiresAt: z.string().optional(), chunkCount: z.number().int().nonnegative(),
  sha256: z.string(), owner: z.string(),
});
export type ReferencePack = z.infer<typeof ReferencePackSchema>;

export const OrganizationSchema = z.object({
  id: z.string(), name: z.string(), jurisdiction: z.string(),
  status: z.enum(["active", "suspended", "closed"]),
  memberCount: z.number().int().nonnegative(),
  entitlements: z.array(z.object({
    id: z.string(), plan: z.string(),
    status: z.enum(["active", "trial", "expired", "revoked"]),
    seats: z.number().int().nonnegative(), expiresAt: z.string().optional(),
  })).default([]),
  createdAt: z.string(),
});
export type Organization = z.infer<typeof OrganizationSchema>;

export const AuditEventSchema = z.object({
  id: z.string(), occurredAt: z.string(), actorId: z.string(),
  actorRole: z.string(), action: z.string(), entityType: z.string(),
  entityId: z.string(), outcome: z.enum(["success", "denied", "failure"]),
  reason: z.string().optional(), requestId: z.string().optional(),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;

export const DeletionRequestSchema = z.object({
  id: z.string(), subjectId: z.string(),
  scope: z.enum(["account", "connected_data", "verification_documents"]),
  status: z.enum(["pending", "in_progress", "completed", "rejected", "legal_hold"]),
  requestedAt: z.string(), dueAt: z.string().optional(),
  completedAt: z.string().optional(), handledBy: z.string().optional(),
  note: z.string().optional(),
});
export type DeletionRequest = z.infer<typeof DeletionRequestSchema>;

export const DashboardSummarySchema = z.object({
  pendingVerifications: z.number().int().nonnegative(),
  verifiedProfessionals: z.number().int().nonnegative(),
  pendingDeletions: z.number().int().nonnegative(),
  activeOrganizations: z.number().int().nonnegative(),
  modelReleases: z.array(ModelReleaseSchema).default([]),
  recentAudit: z.array(AuditEventSchema).default([]),
});
export type DashboardSummary = z.infer<typeof DashboardSummarySchema>;

export type DataSource = "api" | "synthetic-demo";
export interface Sourced<T> { data: T; source: DataSource }

export const DecisionInputSchema = z.object({
  action: z.enum(["approve", "reject", "expire", "revoke"]),
  reason: z.string().trim().min(3, "A reason of at least 3 characters is required").max(1000),
  expiresAt: z.string().optional(),
});
export type DecisionInput = z.infer<typeof DecisionInputSchema>;

export const RolloutInputSchema = z.object({
  rolloutPercent: z.coerce.number().int().min(0).max(100),
  reason: z.string().trim().min(3).max(1000),
});
export const RevokeInputSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  confirmRevision: z.string().trim().min(1),
});
export const DeletionActionInputSchema = z.object({
  action: z.enum(["start", "complete", "reject", "legal_hold"]),
  note: z.string().trim().min(3).max(1000),
});
