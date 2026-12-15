import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import * as Network from "expo-network";
import { z } from "zod";

import {
  ConsentGrantSchema,
  ModelManifestSchema,
  ProfessionalStatusSchema,
  SyncChangeSchema,
  type ConsentGrant,
  type ModelManifest,
  type ProfessionalStatus,
  type SyncChange,
} from "@medora/contracts";

import { getAccessToken } from "./auth";

/**
 * Optional backend API client (PRD §6, API v1). The app is local-first:
 * when no API URL is configured (or the device is offline) every call
 * fails closed with ApiError code "offline" and local features keep
 * working. There is no silent cloud inference fallback and no /chat
 * endpoint in this architecture.
 *
 * Privacy: no PHI in URLs (only opaque IDs/cursors in paths), no request
 * or response bodies in logs — this module logs nothing.
 */

export type ApiErrorCode =
  | "offline"
  | "unauthorized"
  | "server"
  | "validation";

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status?: number;
  readonly requestId?: string;

  constructor(
    code: ApiErrorCode,
    message: string,
    options?: { status?: number; requestId?: string },
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = options?.status;
    this.requestId = options?.requestId;
  }
}

export interface ApiRequestOptions {
  /** Caller-supplied idempotency key for safe mutation retries. */
  idempotencyKey?: string;
  timeoutMs?: number;
  /** Skip the Authorization header (public manifest endpoints). */
  anonymous?: boolean;
}

export interface MeResponse {
  id: string;
  role?: string;
  email?: string;
  displayName?: string;
  [key: string]: unknown;
}

export interface ReferencesManifest {
  version?: string;
  packs?: unknown[];
  [key: string]: unknown;
}

export interface SyncChangesResponse {
  changes: SyncChange[];
  nextCursor?: string;
}

export interface SyncBatchResponse {
  accepted?: number;
  conflicts?: unknown[];
  results?: { entityId: string; status: string }[];
  [key: string]: unknown;
}

export interface UploadSession {
  uploadUrl?: string;
  sessionId?: string;
  expiresAt?: string;
  [key: string]: unknown;
}

export interface Appointment {
  id?: string;
  startsAt?: string;
  status?: string;
  [key: string]: unknown;
}

const DEFAULT_TIMEOUT_MS = 15_000;

let baseUrlOverride: string | null = null;

/** Override the API base URL (tests / runtime config). Pass null to reset. */
export function setApiBaseUrl(url: string | null): void {
  baseUrlOverride = url ? url.replace(/\/+$/, "") : null;
}

export function getApiBaseUrl(): string {
  if (baseUrlOverride) return baseUrlOverride;
  const extra = Constants.expoConfig?.extra as
    | { apiUrl?: string }
    | undefined;
  const fromEnv = process.env.EXPO_PUBLIC_API_URL ?? "";
  return (fromEnv || extra?.apiUrl || "").trim().replace(/\/+$/, "");
}

function newId(): string {
  try {
    return Crypto.randomUUID();
  } catch {
    // Fallback only for request/idempotency IDs (not security tokens).
    return `${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 12)}`;
  }
}

async function assertOnline(): Promise<void> {
  try {
    const state = await Network.getNetworkStateAsync();
    if (state.isConnected === false || state.isInternetReachable === false) {
      throw new ApiError("offline", "Device is offline.");
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    // Network state unavailable: let the fetch itself decide.
  }
}

function codeForStatus(status: number): ApiErrorCode {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 400 || status === 409 || status === 422) return "validation";
  return "server";
}

interface RequestSpec {
  method: "GET" | "POST" | "DELETE";
  path: string;
  body?: unknown;
  options?: ApiRequestOptions;
}

async function request<T>(spec: RequestSpec): Promise<T> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    throw new ApiError(
      "offline",
      "No API server is configured; running in local-only mode.",
    );
  }
  await assertOnline();

  const requestId = newId();
  const headers: Record<string, string> = {
    Accept: "application/json",
    "X-Request-Id": requestId,
  };
  if (spec.body !== undefined) headers["Content-Type"] = "application/json";
  if (spec.method !== "GET") {
    headers["Idempotency-Key"] = spec.options?.idempotencyKey ?? newId();
  }
  if (!spec.options?.anonymous) {
    const token = await getAccessToken().catch(() => null);
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    spec.options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  let res: Response;
  try {
    res = await fetch(`${baseUrl}${spec.path}`, {
      method: spec.method,
      headers,
      body: spec.body !== undefined ? JSON.stringify(spec.body) : undefined,
      signal: controller.signal,
    });
  } catch {
    // Network failure / timeout / abort. No URL or body in the message.
    throw new ApiError("offline", "Network request failed.", { requestId });
  } finally {
    clearTimeout(timeout);
  }

  if (res.status === 204) return undefined as T;
  const text = await res.text().catch(() => "");
  let parsed: unknown = undefined;
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      if (res.ok) {
        throw new ApiError("server", "Server returned invalid JSON.", {
          status: res.status,
          requestId,
        });
      }
    }
  }
  if (!res.ok) {
    throw new ApiError(
      codeForStatus(res.status),
      `API request failed with status ${res.status}.`,
      { status: res.status, requestId },
    );
  }
  return parsed as T;
}

/** Unwrap common envelopes ({data}, {manifest}, ...) before validation. */
function unwrap(raw: unknown, keys: string[]): unknown {
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    for (const key of keys) {
      if (key in obj) return obj[key];
    }
  }
  return raw;
}

function validate<T>(schema: z.ZodType<T>, raw: unknown, what: string): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new ApiError(
      "validation",
      `Server response for ${what} failed schema validation.`,
    );
  }
  return result.data;
}

function asArray(raw: unknown, keys: string[]): unknown[] {
  const unwrapped = unwrap(raw, keys);
  return Array.isArray(unwrapped) ? unwrapped : [];
}

export const api = {
  /** GET /models/manifest — validated against the contracts schema. */
  async getModelManifest(
    modelId?: string,
    options?: ApiRequestOptions,
  ): Promise<ModelManifest> {
    const query = modelId ? `?modelId=${encodeURIComponent(modelId)}` : "";
    const raw = await request<unknown>({
      method: "GET",
      path: `/models/manifest${query}`,
      options: { anonymous: true, ...options },
    });
    return validate(
      ModelManifestSchema,
      unwrap(raw, ["manifest", "data"]),
      "model manifest",
    );
  },

  /** GET /references/manifest */
  async getReferencesManifest(
    options?: ApiRequestOptions,
  ): Promise<ReferencesManifest> {
    const raw = await request<unknown>({
      method: "GET",
      path: "/references/manifest",
      options: { anonymous: true, ...options },
    });
    const unwrapped = unwrap(raw, ["manifest", "data"]);
    if (typeof unwrapped !== "object" || unwrapped === null) {
      throw new ApiError(
        "validation",
        "Server response for references manifest failed schema validation.",
      );
    }
    return unwrapped as ReferencesManifest;
  },

  /** GET /me */
  async getMe(options?: ApiRequestOptions): Promise<MeResponse> {
    const raw = await request<unknown>({
      method: "GET",
      path: "/me",
      options,
    });
    const unwrapped = unwrap(raw, ["me", "user", "data"]);
    if (
      typeof unwrapped !== "object" ||
      unwrapped === null ||
      typeof (unwrapped as MeResponse).id !== "string"
    ) {
      throw new ApiError(
        "validation",
        "Server response for profile failed schema validation.",
      );
    }
    return unwrapped as MeResponse;
  },

  /** POST /professionals/verification */
  async submitVerification(
    payload: Record<string, unknown>,
    options?: ApiRequestOptions,
  ): Promise<ProfessionalStatus> {
    const raw = await request<unknown>({
      method: "POST",
      path: "/professionals/verification",
      body: payload,
      options,
    });
    return validate(
      ProfessionalStatusSchema,
      unwrap(raw, ["professionalStatus", "data"]),
      "professional status",
    );
  },

  /** GET /professionals/status */
  async getProfessionalStatus(
    options?: ApiRequestOptions,
  ): Promise<ProfessionalStatus> {
    const raw = await request<unknown>({
      method: "GET",
      path: "/professionals/status",
      options,
    });
    return validate(
      ProfessionalStatusSchema,
      unwrap(raw, ["professionalStatus", "data"]),
      "professional status",
    );
  },

  /** DELETE /account — account deletion (PRD §6); local vault wipe is separate. */
  async deleteAccount(options?: ApiRequestOptions): Promise<void> {
    await request<unknown>({ method: "DELETE", path: "/account", options });
  },

  /** GET /consents (P1) — validated ConsentGrant list. */
  async listConsents(options?: ApiRequestOptions): Promise<ConsentGrant[]> {
    const raw = await request<unknown>({
      method: "GET",
      path: "/consents",
      options,
    });
    return validate(
      z.array(ConsentGrantSchema),
      asArray(raw, ["consents", "items", "data"]),
      "consent grants",
    );
  },

  /** POST /consents (P1) */
  async createConsent(
    payload: Record<string, unknown>,
    options?: ApiRequestOptions,
  ): Promise<ConsentGrant> {
    const raw = await request<unknown>({
      method: "POST",
      path: "/consents",
      body: payload,
      options,
    });
    return validate(
      ConsentGrantSchema,
      unwrap(raw, ["consent", "data"]),
      "consent grant",
    );
  },

  /** POST /consents/{id}/revoke (P1) */
  async revokeConsent(
    consentId: string,
    options?: ApiRequestOptions,
  ): Promise<void> {
    await request<unknown>({
      method: "POST",
      path: `/consents/${encodeURIComponent(consentId)}/revoke`,
      body: {},
      options,
    });
  },

  /** GET /sync/changes?cursor=... (P1) — cursor is opaque, never PHI. */
  async syncChanges(
    cursor?: string,
    options?: ApiRequestOptions,
  ): Promise<SyncChangesResponse> {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    const raw = await request<unknown>({
      method: "GET",
      path: `/sync/changes${query}`,
      options,
    });
    const envelope =
      typeof raw === "object" && raw !== null && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {};
    const changes = validate(
      z.array(SyncChangeSchema),
      asArray(raw, ["changes", "items", "data"]),
      "sync changes",
    );
    const nextCursor =
      typeof envelope.nextCursor === "string"
        ? envelope.nextCursor
        : typeof envelope.cursor === "string"
          ? envelope.cursor
          : undefined;
    return { changes, nextCursor };
  },

  /** POST /sync/batch (P1) — idempotency-keyed; consent re-checked by caller + server. */
  async syncBatch(
    changes: SyncChange[],
    options?: ApiRequestOptions,
  ): Promise<SyncBatchResponse> {
    const raw = await request<unknown>({
      method: "POST",
      path: "/sync/batch",
      body: { changes },
      options,
    });
    const unwrapped = unwrap(raw, ["data"]);
    return (
      typeof unwrapped === "object" && unwrapped !== null
        ? unwrapped
        : {}
    ) as SyncBatchResponse;
  },

  /** POST /documents/upload-session (P1) */
  async createUploadSession(
    payload: Record<string, unknown>,
    options?: ApiRequestOptions,
  ): Promise<UploadSession> {
    const raw = await request<unknown>({
      method: "POST",
      path: "/documents/upload-session",
      body: payload,
      options,
    });
    const unwrapped = unwrap(raw, ["session", "data"]);
    return (
      typeof unwrapped === "object" && unwrapped !== null ? unwrapped : {}
    ) as UploadSession;
  },

  /** GET /appointments (P1) */
  async listAppointments(
    options?: ApiRequestOptions,
  ): Promise<Appointment[]> {
    const raw = await request<unknown>({
      method: "GET",
      path: "/appointments",
      options,
    });
    return asArray(raw, ["appointments", "items", "data"]) as Appointment[];
  },

  /** POST /appointments (P1) */
  async createAppointment(
    payload: Record<string, unknown>,
    options?: ApiRequestOptions,
  ): Promise<Appointment> {
    const raw = await request<unknown>({
      method: "POST",
      path: "/appointments",
      body: payload,
      options,
    });
    const unwrapped = unwrap(raw, ["appointment", "data"]);
    return (
      typeof unwrapped === "object" && unwrapped !== null ? unwrapped : {}
    ) as Appointment;
  },
};

export default api;
