import { randomUUID } from "node:crypto";
import { z } from "zod";
import { isDemoDataEnabled } from "../auth/gate";
import { demoAudit, demoDashboard, demoDeletions, demoModels, demoOrganizations, demoReferences, demoVerifications } from "../demo-data";
import {
  AuditEventSchema, DashboardSummarySchema, DeletionRequestSchema, ModelReleaseSchema,
  OrganizationSchema, ReferencePackSchema, VerificationRequestSchema,
  type AuditEvent, type DashboardSummary, type DeletionRequest, type ModelRelease,
  type Organization, type ReferencePack, type Sourced, type VerificationRequest,
} from "../types";

/**
 * Typed client for backend API v1 (Team C). Server-side only: call from
 * Server Components / Server Actions / Route Handlers. The admin access token
 * never reaches the browser. Mutations carry an Idempotency-Key.
 * Admin endpoints assumed (extend in TEAM_REPORT if Team C names differ):
 *   GET  /admin/dashboard            GET /admin/verifications[/{id}]
 *   POST /admin/verifications/{id}/decision
 *   GET  /admin/models[/{id}]        POST /admin/models/{id}/rollout|revoke
 *   GET  /admin/references           GET /admin/organizations
 *   GET  /admin/audit                GET /admin/deletion-requests
 *   POST /admin/deletion-requests/{id}/action
 */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public requestId?: string) {
    super(message); this.name = "ApiError";
  }
}
const ErrorBody = z.object({
  error: z.object({ code: z.string().default("api_error"), message: z.string().default("Request failed"), requestId: z.string().optional() }).optional(),
  detail: z.string().optional(),
}).passthrough();

async function apiFetch<T>(path: string, schema: z.ZodType<T>, init: RequestInit & { accessToken?: string } = {}): Promise<T> {
  const base = process.env.MEDORA_API_BASE_URL;
  if (!base) throw new ApiError(503, "api_not_configured", "MEDORA_API_BASE_URL is not configured.");
  const { accessToken, ...rest } = init;
  const method = (rest.method ?? "GET").toUpperCase();
  let res: Response;
  try {
    res = await fetch(new URL(path, base.endsWith("/") ? base : base + "/"), {
      ...rest, cache: "no-store",
      headers: {
        "Content-Type": "application/json", Accept: "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(method !== "GET" ? { "Idempotency-Key": randomUUID() } : {}),
        ...(rest.headers ?? {}),
      },
    });
  } catch { throw new ApiError(503, "api_unreachable", "Backend API is unreachable."); }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const parsed = ErrorBody.safeParse(body);
    throw new ApiError(res.status,
      parsed.success ? parsed.data.error?.code ?? "api_error" : "api_error",
      parsed.success ? parsed.data.error?.message ?? parsed.data.detail ?? `Request failed (${res.status})` : `Request failed (${res.status})`,
      parsed.success ? parsed.data.error?.requestId : undefined);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiError(502, "invalid_api_response", "Backend returned data that failed schema validation.");
  return parsed.data;
}

/** Demo fallback: only in non-production when demo data is enabled. */
async function withDemo<T>(fn: () => Promise<T>, demo: () => T): Promise<Sourced<T>> {
  if (!process.env.MEDORA_API_BASE_URL && isDemoDataEnabled())
    return { data: demo(), source: "synthetic-demo" };
  try { return { data: await fn(), source: "api" }; }
  catch (e) {
    if (isDemoDataEnabled() && e instanceof ApiError && e.status >= 502)
      return { data: demo(), source: "synthetic-demo" };
    throw e;
  }
}
const list = <T>(s: z.ZodType<T>) => z.union([z.array(s), z.object({ items: z.array(s) }).transform(o => o.items)]);

// Mutable in-memory demo store so demo mutations are visible during a dev session.
const store = {
  verifications: structuredClone(demoVerifications), models: structuredClone(demoModels),
  deletions: structuredClone(demoDeletions), audit: structuredClone(demoAudit),
};
function demoAuditEntry(action: string, entityType: string, entityId: string, reason?: string) {
  store.audit.unshift({ id: `aud_synth_${randomUUID().slice(0, 8)}`, occurredAt: new Date().toISOString(),
    actorId: "admin_synth", actorRole: "admin", action, entityType, entityId, outcome: "success", reason });
}

export const adminApi = {
  dashboard: (t?: string) => withDemo<DashboardSummary>(
    () => apiFetch("admin/dashboard", DashboardSummarySchema, { accessToken: t }),
    () => ({ ...demoDashboard(), pendingVerifications: store.verifications.filter(v => v.status === "pending").length,
      pendingDeletions: store.deletions.filter(d => d.status === "pending").length,
      modelReleases: store.models, recentAudit: store.audit.slice(0, 5) })),
  listVerifications: (t?: string) => withDemo<VerificationRequest[]>(
    () => apiFetch("admin/verifications", list(VerificationRequestSchema), { accessToken: t }),
    () => structuredClone(store.verifications)),
  getVerification: (id: string, t?: string) => withDemo<VerificationRequest | null>(
    () => apiFetch(`admin/verifications/${encodeURIComponent(id)}`, VerificationRequestSchema, { accessToken: t }),
    () => structuredClone(store.verifications.find(v => v.id === id) ?? null)),
  decideVerification: (id: string, input: { action: string; reason: string; expiresAt?: string }, t?: string) =>
    withDemo<VerificationRequest>(
      () => apiFetch(`admin/verifications/${encodeURIComponent(id)}/decision`, VerificationRequestSchema,
        { method: "POST", body: JSON.stringify(input), accessToken: t }),
      () => {
        const v = store.verifications.find(x => x.id === id);
        if (!v) throw new ApiError(404, "not_found", "Verification request not found.");
        v.status = input.action === "approve" ? "verified" : input.action === "reject" ? "rejected"
          : input.action === "expire" ? "expired" : "revoked";
        v.decisionReason = input.reason; v.reviewedAt = new Date().toISOString(); v.reviewedBy = "admin_synth";
        if (input.expiresAt) v.expiresAt = input.expiresAt;
        demoAuditEntry(`verification.${input.action}`, "verification", id, input.reason);
        return structuredClone(v);
      }),
  listModels: (t?: string) => withDemo<ModelRelease[]>(
    () => apiFetch("admin/models", list(ModelReleaseSchema), { accessToken: t }),
    () => structuredClone(store.models)),
  getModel: (id: string, t?: string) => withDemo<ModelRelease | null>(
    () => apiFetch(`admin/models/${encodeURIComponent(id)}`, ModelReleaseSchema, { accessToken: t }),
    () => structuredClone(store.models.find(m => m.id === id) ?? null)),
  updateRollout: (id: string, input: { rolloutPercent: number; reason: string }, t?: string) =>
    withDemo<ModelRelease>(
      () => apiFetch(`admin/models/${encodeURIComponent(id)}/rollout`, ModelReleaseSchema,
        { method: "POST", body: JSON.stringify(input), accessToken: t }),
      () => { const m = store.models.find(x => x.id === id);
        if (!m) throw new ApiError(404, "not_found", "Model release not found.");
        if (m.status === "revoked" || m.status === "superseded") throw new ApiError(409, "terminal_release", "A revoked or superseded release cannot be rolled out.");
        m.rolloutPercent = input.rolloutPercent;
        m.status = input.rolloutPercent >= 100 ? "released" : "staged";
        demoAuditEntry("model.rollout_updated", "model_release", id, input.reason);
        return structuredClone(m); }),
  revokeModel: (id: string, input: { reason: string }, t?: string) =>
    withDemo<ModelRelease>(
      () => apiFetch(`admin/models/${encodeURIComponent(id)}/revoke`, ModelReleaseSchema,
        { method: "POST", body: JSON.stringify(input), accessToken: t }),
      () => { const m = store.models.find(x => x.id === id);
        if (!m) throw new ApiError(404, "not_found", "Model release not found.");
        m.status = "revoked"; m.rolloutPercent = 0; m.revokedAt = new Date().toISOString();
        m.revocationReason = input.reason; if (m.manifest) m.manifest.revoked = true;
        demoAuditEntry("model.revoked", "model_release", id, input.reason);
        return structuredClone(m); }),
  listReferences: (t?: string) => withDemo<ReferencePack[]>(
    () => apiFetch("admin/references", list(ReferencePackSchema), { accessToken: t }),
    () => structuredClone(demoReferences)),
  listOrganizations: (t?: string) => withDemo<Organization[]>(
    () => apiFetch("admin/organizations", list(OrganizationSchema), { accessToken: t }),
    () => structuredClone(demoOrganizations)),
  listAudit: (q: { search?: string; action?: string; outcome?: string; page?: number; pageSize?: number } = {}, t?: string) => {
    const params = new URLSearchParams();
    if (q.search) params.set("search", q.search);
    if (q.action) params.set("action", q.action);
    if (q.outcome) params.set("outcome", q.outcome);
    params.set("page", String(q.page ?? 1)); params.set("pageSize", String(q.pageSize ?? 25));
    return withDemo<{ items: AuditEvent[]; total: number; page: number; pageSize: number }>(
      () => apiFetch(`admin/audit?${params}`, z.object({
        items: z.array(AuditEventSchema), total: z.number(), page: z.number(), pageSize: z.number(),
      }), { accessToken: t }),
      () => {
        let items = store.audit;
        if (q.search) { const s = q.search.toLowerCase();
          items = items.filter(a => [a.id, a.actorId, a.action, a.entityId, a.reason ?? ""].join(" ").toLowerCase().includes(s)); }
        if (q.action) items = items.filter(a => a.action === q.action);
        if (q.outcome) items = items.filter(a => a.outcome === q.outcome);
        const page = q.page ?? 1, pageSize = q.pageSize ?? 25;
        return { items: structuredClone(items.slice((page - 1) * pageSize, page * pageSize)),
          total: items.length, page, pageSize };
      });
  },
  listDeletions: (t?: string) => withDemo<DeletionRequest[]>(
    () => apiFetch("admin/deletion-requests", list(DeletionRequestSchema), { accessToken: t }),
    () => structuredClone(store.deletions)),
  getDeletion: (id: string, t?: string) => withDemo<DeletionRequest | null>(
    () => apiFetch(`admin/deletion-requests/${encodeURIComponent(id)}`, DeletionRequestSchema, { accessToken: t }),
    () => structuredClone(store.deletions.find(d => d.id === id) ?? null)),
  actOnDeletion: (id: string, input: { action: string; note: string }, t?: string) =>
    withDemo<DeletionRequest>(
      () => apiFetch(`admin/deletion-requests/${encodeURIComponent(id)}/action`, DeletionRequestSchema,
        { method: "POST", body: JSON.stringify(input), accessToken: t }),
      () => { const d = store.deletions.find(x => x.id === id);
        if (!d) throw new ApiError(404, "not_found", "Deletion request not found.");
        d.status = input.action === "start" ? "in_progress" : input.action === "complete" ? "completed"
          : input.action === "reject" ? "rejected" : "legal_hold";
        d.note = input.note; d.handledBy = "admin_synth";
        if (d.status === "completed") d.completedAt = new Date().toISOString();
        demoAuditEntry(`deletion.${input.action}`, "deletion_request", id, input.note);
        return structuredClone(d); }),
};
