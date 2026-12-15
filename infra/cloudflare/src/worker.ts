/**
 * Medora AI signed model-download Worker (PRD_v2.md sections 2, 4, 6).
 *
 * Serves immutable model chunks and the signed manifest from the PRIVATE R2
 * bucket `medora-models` to clients presenting a short-lived HMAC token
 * issued by the API (see src/token.ts and README.md). The bucket itself is
 * never public; this Worker is the only read path.
 *
 * Routes:
 *   GET  /health
 *   GET  /v1/models/:modelId/:revision/manifest
 *   GET  /v1/models/:modelId/:revision/chunks/:index     (Range supported)
 *   HEAD same as GET without a body
 *
 * R2 keys (no PHI, no user identifiers, ever):
 *   models/<modelId>/<revision>/manifest.json
 *   models/<modelId>/<revision>/chunks/<index zero-padded to 6>.bin
 *
 * Security properties:
 *   - Token only via `Authorization: Bearer <token>` (or
 *     `X-Medora-Download-Token`); query-string tokens are rejected by
 *     omission so secrets never land in URLs/logs/caches.
 *   - Expired, tampered, or wrong-scope tokens are rejected with structured,
 *     PHI-free errors. Signature comparison is constant-time (token.ts).
 *   - Chunk responses are immutable-cacheable by the client
 *     (`private, max-age=31536000, immutable`): a revision's chunk bytes
 *     never change, but `private` keeps shared/CDN caches from serving an
 *     authorized response to unauthenticated clients. Enabling shared CDN
 *     caching is a deliberate, documented decision — see README.md.
 *   - Manifest and error responses are `no-store`: authorization state and
 *     revocation must never be served stale from a cache.
 *   - No request logging of headers, tokens, or subject ids here; platform
 *     observability must stay PHI-free (PRD section 8).
 */

import {
  assertTokenScope,
  MODEL_ID_PATTERN,
  REVISION_PATTERN,
  TokenError,
  verifyDownloadToken,
} from "./token.ts";

/** Minimal structural subset of the R2 bucket binding this Worker uses. */
export interface R2ObjectLike {
  size: number;
  httpEtag: string;
  body: ReadableStream | null;
  range?: { offset: number; length?: number };
}

export interface R2BucketLike {
  head(key: string): Promise<R2ObjectLike | null>;
  get(
    key: string,
    options?: { range?: { offset: number; length?: number } | { suffix: number } },
  ): Promise<R2ObjectLike | null>;
}

export interface Env {
  MODELS: R2BucketLike;
  /** Wrangler secret: `wrangler secret put DOWNLOAD_TOKEN_SECRET`. */
  DOWNLOAD_TOKEN_SECRET: string;
  /** Optional var; seconds of clock skew tolerated on tokens. Default 60. */
  TOKEN_CLOCK_SKEW_SECONDS?: string;
}

const CHUNK_CACHE_CONTROL = "private, max-age=31536000, immutable";
const NO_STORE = "no-store";

function requestId(): string {
  return crypto.randomUUID();
}

function jsonResponse(status: number, body: unknown, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": NO_STORE,
      ...extraHeaders,
    },
  });
}

function errorResponse(status: number, code: string, message: string, rid: string): Response {
  return jsonResponse(status, { error: { code, message, requestId: rid } }, { "x-request-id": rid });
}

export function chunkKey(modelId: string, revision: string, index: number): string {
  return `models/${modelId}/${revision}/chunks/${String(index).padStart(6, "0")}.bin`;
}

export function manifestKey(modelId: string, revision: string): string {
  return `models/${modelId}/${revision}/manifest.json`;
}

function extractToken(request: Request): string | null {
  const authorization = request.headers.get("authorization");
  if (authorization) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match) return match[1].trim();
  }
  const headerToken = request.headers.get("x-medora-download-token");
  return headerToken?.trim() ? headerToken.trim() : null;
}

type ParsedRange = { offset: number; length: number } | { suffix: number } | "invalid" | "unsatisfiable";

/** Parse a single HTTP byte range against a known object size. */
export function parseRange(header: string, size: number): ParsedRange {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return "invalid";
  if (size === 0) return "unsatisfiable";
  if (match[1] === "") {
    // Suffix range: last N bytes.
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return "invalid";
    return { suffix: Math.min(suffix, size) };
  }
  const start = Number(match[1]);
  if (!Number.isSafeInteger(start)) return "invalid";
  if (start >= size) return "unsatisfiable";
  if (match[2] === "") return { offset: start, length: size - start };
  const end = Number(match[2]);
  if (!Number.isSafeInteger(end) || end < start) return "invalid";
  const clampedEnd = Math.min(end, size - 1);
  return { offset: start, length: clampedEnd - start + 1 };
}

async function authorize(
  request: Request,
  env: Env,
  scope: { modelId: string; revision: string; chunkIndex?: number; manifest?: boolean },
  rid: string,
): Promise<Response | null> {
  const token = extractToken(request);
  if (!token) {
    return errorResponse(401, "token_missing", "A download authorization token is required.", rid);
  }
  if (!env.DOWNLOAD_TOKEN_SECRET) {
    // Misconfiguration, not a client error. Fail closed, reveal nothing.
    return errorResponse(500, "server_misconfigured", "Download authorization is not configured.", rid);
  }
  const skew = Number(env.TOKEN_CLOCK_SKEW_SECONDS ?? "60");
  try {
    const payload = await verifyDownloadToken(token, env.DOWNLOAD_TOKEN_SECRET, {
      clockSkewSeconds: Number.isFinite(skew) && skew >= 0 ? skew : 60,
    });
    assertTokenScope(payload, scope);
    return null;
  } catch (error) {
    if (error instanceof TokenError) {
      const status = error.code === "token_scope_mismatch" ? 403 : 401;
      return errorResponse(status, error.code, error.message, rid);
    }
    return errorResponse(500, "authorization_failed", "Download authorization could not be verified.", rid);
  }
}

async function serveObject(
  request: Request,
  env: Env,
  key: string,
  options: { contentType: string; cacheControl: string },
  rid: string,
): Promise<Response> {
  const head = await env.MODELS.head(key);
  if (!head) {
    return errorResponse(404, "object_not_found", "The requested model object does not exist.", rid);
  }

  const headers = new Headers({
    "content-type": options.contentType,
    "cache-control": options.cacheControl,
    etag: head.httpEtag,
    "accept-ranges": "bytes",
    "x-request-id": rid,
  });

  // Conditional request: chunk bytes for a revision never change, so a
  // matching ETag means the client's copy is current.
  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch && !request.headers.get("range")) {
    const candidates = ifNoneMatch.split(",").map((value) => value.trim().replace(/^W\//, ""));
    if (candidates.includes("*") || candidates.includes(head.httpEtag.replace(/^W\//, ""))) {
      return new Response(null, { status: 304, headers });
    }
  }

  const rangeHeader = request.headers.get("range");
  if (rangeHeader) {
    const range = parseRange(rangeHeader, head.size);
    if (range === "invalid") {
      return errorResponse(400, "range_invalid", "The Range header is not a valid single byte range.", rid);
    }
    if (range === "unsatisfiable") {
      headers.set("content-range", `bytes */${head.size}`);
      headers.set("content-type", "application/json; charset=utf-8");
      headers.set("cache-control", NO_STORE);
      return new Response(
        JSON.stringify({
          error: { code: "range_not_satisfiable", message: "The requested byte range is outside the object.", requestId: rid },
        }),
        { status: 416, headers },
      );
    }
    const start = "suffix" in range ? head.size - range.suffix : range.offset;
    const length = "suffix" in range ? range.suffix : range.length;
    headers.set("content-range", `bytes ${start}-${start + length - 1}/${head.size}`);
    headers.set("content-length", String(length));
    if (request.method === "HEAD") return new Response(null, { status: 206, headers });
    const object = await env.MODELS.get(key, { range });
    if (!object?.body) {
      return errorResponse(404, "object_not_found", "The requested model object does not exist.", rid);
    }
    return new Response(object.body, { status: 206, headers });
  }

  headers.set("content-length", String(head.size));
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  const object = await env.MODELS.get(key);
  if (!object?.body) {
    return errorResponse(404, "object_not_found", "The requested model object does not exist.", rid);
  }
  return new Response(object.body, { status: 200, headers });
}

export async function handleRequest(request: Request, env: Env): Promise<Response> {
  const rid = requestId();
  const url = new URL(request.url);
  const segments = url.pathname.split("/").filter((segment) => segment.length > 0);

  if (segments.length === 1 && segments[0] === "health") {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return errorResponse(405, "method_not_allowed", "Method not allowed.", rid);
    }
    return jsonResponse(200, { status: "ok", service: "medora-model-download" }, { "x-request-id": rid });
  }

  const isManifestRoute =
    segments.length === 5 && segments[0] === "v1" && segments[1] === "models" && segments[4] === "manifest";
  const isChunkRoute =
    segments.length === 6 && segments[0] === "v1" && segments[1] === "models" && segments[4] === "chunks";
  if (!isManifestRoute && !isChunkRoute) {
    return errorResponse(404, "route_not_found", "Route not found.", rid);
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return errorResponse(405, "method_not_allowed", "Method not allowed.", rid);
  }

  let modelId: string;
  let revision: string;
  try {
    modelId = decodeURIComponent(segments[2]);
    revision = decodeURIComponent(segments[3]);
  } catch {
    return errorResponse(400, "path_invalid", "The request path is malformed.", rid);
  }
  // Strict allowlist patterns (manifest schema) also rule out path traversal
  // and any PHI-shaped identifiers in keys/URLs.
  if (!MODEL_ID_PATTERN.test(modelId) || !REVISION_PATTERN.test(revision)) {
    return errorResponse(400, "path_invalid", "modelId or revision is not a valid identifier.", rid);
  }

  if (isManifestRoute) {
    const denied = await authorize(request, env, { modelId, revision, manifest: true }, rid);
    if (denied) return denied;
    return serveObject(request, env, manifestKey(modelId, revision), {
      contentType: "application/json; charset=utf-8",
      cacheControl: NO_STORE,
    }, rid);
  }

  if (!/^\d{1,6}$/.test(segments[5])) {
    return errorResponse(400, "path_invalid", "Chunk index must be a non-negative integer.", rid);
  }
  const chunkIndex = Number(segments[5]);
  const denied = await authorize(request, env, { modelId, revision, chunkIndex }, rid);
  if (denied) return denied;
  return serveObject(request, env, chunkKey(modelId, revision, chunkIndex), {
    contentType: "application/octet-stream",
    cacheControl: CHUNK_CACHE_CONTROL,
  }, rid);
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
};
