import type { AuditEvent, DashboardSummary, DeletionRequest, ModelRelease, Organization, ReferencePack, VerificationRequest } from "./types";

/**
 * SYNTHETIC DEMO DATA ONLY. Invented names/ids/hashes for local development.
 * Never presented as real data; every page that uses it shows a synthetic banner.
 * No patient records or PHI — admin is minimal-metadata by design.
 */
const h = (c: string) => c.repeat(64).slice(0, 64);
export const demoVerifications: VerificationRequest[] = [
  { id: "ver_synth_001", subjectId: "sub_synth_a", displayName: "Synthetic Clinician A", profession: "Physician", jurisdiction: "EG", registerName: "Synthetic Medical Register", registerNumberMasked: "EG-****-1042", status: "pending", submittedAt: "2026-12-10T09:00:00Z", documents: [{ id: "doc_synth_1", kind: "license", fileName: "synthetic-license.pdf", sha256: h("a"), uploadedAt: "2026-12-10T09:00:00Z", sizeBytes: 184320 }] },
  { id: "ver_synth_002", subjectId: "sub_synth_b", displayName: "Synthetic Clinician B", profession: "Pharmacist", jurisdiction: "EG", registerName: "Synthetic Pharmacy Register", registerNumberMasked: "EG-****-7781", status: "pending", submittedAt: "2026-12-12T11:30:00Z", documents: [] },
  { id: "ver_synth_003", subjectId: "sub_synth_c", displayName: "Synthetic Clinician C", profession: "Physician", jurisdiction: "AE", status: "verified", submittedAt: "2026-11-20T08:00:00Z", reviewedAt: "2026-11-22T08:00:00Z", reviewedBy: "admin_synth", expiresAt: "2027-11-22T08:00:00Z", documents: [{ id: "doc_synth_2", kind: "license", fileName: "synthetic-license-c.pdf", sha256: h("b"), uploadedAt: "2026-11-20T08:00:00Z", sizeBytes: 92160 }] },
  { id: "ver_synth_004", subjectId: "sub_synth_d", displayName: "Synthetic Clinician D", profession: "Nurse", jurisdiction: "EG", status: "rejected", submittedAt: "2026-11-01T08:00:00Z", reviewedAt: "2026-11-03T08:00:00Z", reviewedBy: "admin_synth", decisionReason: "Synthetic example: register entry could not be confirmed.", documents: [] },
];
export const demoModels: ModelRelease[] = [
  { id: "rel_synth_1", modelId: "medgemma-2-e4b-it", revision: "synthetic-rev-1", status: "staged", rolloutPercent: 10, policyVersion: "1.1.0", runtimeMinVersion: "0.20.1", downloadBytes: 4690000000, sha256: h("c"), createdAt: "2026-12-08T00:00:00Z",
    manifest: { modelId: "medgemma-2-e4b-it", revision: "synthetic-rev-1", runtimeMinVersion: "0.20.1", downloadBytes: 4690000000, sha256: h("c"), chunks: [0,1,2,3].map(i => ({ index: i, bytes: 1172500000, sha256: h(String(i+1)), url: `https://example.invalid/synthetic/chunk-${i}` })), licenseNotice: "Synthetic demo manifest — not a real model release. HAI-DEF terms apply to real weights.", policyVersion: "1.1.0", supportedFeatures: ["text"], signedAt: "2026-12-08T00:00:00Z", signature: "synthetic-signature-not-valid", signatureAlgorithm: "ed25519", keyId: "synthetic-key-not-valid", hardwareVariants: [{ variantId: "gpu-standard", backend: "gpu", minRamBytes: 12884901888 }], revoked: false } },
  { id: "rel_synth_0", modelId: "medgemma-2-e4b-it", revision: "synthetic-rev-0", status: "superseded", rolloutPercent: 0, policyVersion: "1.1.0", runtimeMinVersion: "0.20.1", downloadBytes: 4690000000, sha256: h("d"), createdAt: "2026-11-01T00:00:00Z", releasedAt: "2026-11-05T00:00:00Z" },
];
export const demoReferences: ReferencePack[] = [
  { id: "ref_synth_1", name: "Synthetic lab education pack", version: "0.1.0-synthetic", jurisdiction: "EG", language: "en", status: "draft", chunkCount: 0, sha256: h("e"), owner: "clinical-safety (synthetic)" },
];
export const demoOrganizations: Organization[] = [
  { id: "org_synth_1", name: "Synthetic Clinic Group", jurisdiction: "EG", status: "active", memberCount: 3, createdAt: "2026-11-15T00:00:00Z", entitlements: [{ id: "ent_synth_1", plan: "professional-synthetic", status: "trial", seats: 5, expiresAt: "2027-01-15T00:00:00Z" }] },
];
export const demoAudit: AuditEvent[] = [
  { id: "aud_synth_1", occurredAt: "2026-12-12T11:31:00Z", actorId: "system", actorRole: "system", action: "verification.submitted", entityType: "verification", entityId: "ver_synth_002", outcome: "success", requestId: "req_synth_1" },
  { id: "aud_synth_2", occurredAt: "2026-11-22T08:00:00Z", actorId: "admin_synth", actorRole: "admin", action: "verification.approved", entityType: "verification", entityId: "ver_synth_003", outcome: "success", reason: "Synthetic example approval.", requestId: "req_synth_2" },
  { id: "aud_synth_3", occurredAt: "2026-12-08T00:05:00Z", actorId: "admin_synth", actorRole: "admin", action: "model.rollout_updated", entityType: "model_release", entityId: "rel_synth_1", outcome: "success", reason: "Synthetic staged rollout to 10%.", requestId: "req_synth_3" },
];
export const demoDeletions: DeletionRequest[] = [
  { id: "del_synth_1", subjectId: "sub_synth_z", scope: "account", status: "pending", requestedAt: "2026-12-11T10:00:00Z", dueAt: "2027-01-10T10:00:00Z" },
];
export function demoDashboard(): DashboardSummary {
  return {
    pendingVerifications: demoVerifications.filter(v => v.status === "pending").length,
    verifiedProfessionals: demoVerifications.filter(v => v.status === "verified").length,
    pendingDeletions: demoDeletions.filter(d => d.status === "pending").length,
    activeOrganizations: demoOrganizations.filter(o => o.status === "active").length,
    modelReleases: demoModels, recentAudit: demoAudit,
  };
}
