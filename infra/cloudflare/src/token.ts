/**
 * Short-lived HMAC authorization tokens for model chunk downloads.
 *
 * The API (apps/api, after authenticating the user and checking entitlement)
 * ISSUES tokens; the Cloudflare Worker (src/worker.ts) only VERIFIES them.
 * The shared secret lives in the API's secret manager and in a Wrangler
 * secret (`wrangler secret put DOWNLOAD_TOKEN_SECRET`) — never in Git, never
 * in the app binary, never in a URL (tokens travel in the Authorization
 * header so they stay out of URLs, logs, and caches; PRD_v2.md sections 2, 4).
 *
 * Token format (compact, versioned, no JWT library needed):
 *
 *   v1.<base64url(payload-json)>.<base64url(hmac-sha256)>
 *
 * The HMAC is computed over the ASCII string `v1.<base64url(payload-json)>`
 * with the UTF-8 bytes of the secret as the key. A Python issuer must match
 * exactly; see README.md "Token issuance flow" for the reference snippet.
 *
 * Payload claims (no PHI, no user identifiers beyond an opaque subject):
 *   purpose   always "model-download"
 *   modelId   e.g. "medgemma-2-e4b-it"   (manifest pattern)
 *   revision  immutable weights revision (manifest pattern)
 *   chunks    "all" or an explicit list of chunk indexes this token may fetch
 *   manifest  true if the token may also fetch the signed manifest document
 *   iat, exp  issued-at / expiry, seconds since epoch (keep lifetime short,
 *             e.g. 15 minutes; a fresh token is issued per download session)
 *   sub       optional opaque subject id for audit correlation (not PHI)
 *   jti       optional unique token id for audit/revocation lists
 *
 * This module uses only WebCrypto so it runs unchanged in Workers, Node 22+,
 * and browsers. Signing is provided for tests and as the reference
 * implementation; production issuance belongs in the API, not the Worker.
 */

export interface DownloadTokenPayload {
  purpose: "model-download";
  modelId: string;
  revision: string;
  chunks: "all" | number[];
  manifest?: boolean;
  iat: number;
  exp: number;
  sub?: string;
  jti?: string;
}

export type TokenErrorCode =
  | "token_malformed"
  | "token_signature_invalid"
  | "token_expired"
  | "token_not_yet_valid"
  | "token_scope_mismatch";

export class TokenError extends Error {
  readonly code: TokenErrorCode;
  constructor(code: TokenErrorCode, message: string) {
    super(message);
    this.name = "TokenError";
    this.code = code;
  }
}

// Same patterns as model-registry/manifests/model-manifest.schema.json.
export const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/;
export const REVISION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

const TOKEN_VERSION = "v1";
const MAX_TOKEN_LENGTH = 4096;
const MAX_CHUNK_INDEX = 100_000;

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function base64UrlDecode(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) {
    throw new TokenError("token_malformed", "Token segment is not base64url.");
  }
  const padded = text.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new TokenError("token_malformed", "Token segment is not valid base64url.");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Constant-time byte comparison. Length is not secret (HMAC-SHA256 output is
 * always 32 bytes), so an early length exit leaks nothing useful; the byte
 * loop itself never short-circuits.
 */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return new Uint8Array(signature);
}

function assertValidPayloadShape(value: unknown): asserts value is DownloadTokenPayload {
  const malformed = (why: string): never => {
    throw new TokenError("token_malformed", `Token payload is malformed: ${why}.`);
  };
  if (typeof value !== "object" || value === null) malformed("not an object");
  const p = value as Record<string, unknown>;
  if (p.purpose !== "model-download") malformed("purpose");
  if (typeof p.modelId !== "string" || !MODEL_ID_PATTERN.test(p.modelId)) malformed("modelId");
  if (typeof p.revision !== "string" || !REVISION_PATTERN.test(p.revision)) malformed("revision");
  if (p.chunks !== "all") {
    if (!Array.isArray(p.chunks) || p.chunks.length === 0) malformed("chunks");
    for (const index of p.chunks as unknown[]) {
      if (!Number.isInteger(index) || (index as number) < 0 || (index as number) > MAX_CHUNK_INDEX) {
        malformed("chunk index");
      }
    }
  }
  if (p.manifest !== undefined && typeof p.manifest !== "boolean") malformed("manifest");
  if (!Number.isFinite(p.iat) || !Number.isFinite(p.exp)) malformed("iat/exp");
  if ((p.exp as number) <= (p.iat as number)) malformed("exp must be after iat");
  if (p.sub !== undefined && typeof p.sub !== "string") malformed("sub");
  if (p.jti !== undefined && typeof p.jti !== "string") malformed("jti");
}

/** Sign a token. Reference/test implementation; the API issues in production. */
export async function signDownloadToken(payload: DownloadTokenPayload, secret: string): Promise<string> {
  assertValidPayloadShape(payload);
  if (!secret) throw new Error("signDownloadToken requires a non-empty secret.");
  const payloadSegment = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const signingInput = `${TOKEN_VERSION}.${payloadSegment}`;
  const signature = await hmacSha256(secret, signingInput);
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

export interface VerifyOptions {
  /** Seconds since epoch; injectable for tests. Defaults to now. */
  nowSeconds?: number;
  /** Allowed clock skew for iat/exp, seconds. Defaults to 60. */
  clockSkewSeconds?: number;
}

/**
 * Verify signature and validity window. Scope (model/revision/chunk) is
 * checked separately by assertTokenScope so the Worker can map failures to
 * distinct, non-PHI error codes.
 */
export async function verifyDownloadToken(
  token: string,
  secret: string,
  options: VerifyOptions = {},
): Promise<DownloadTokenPayload> {
  if (!secret) throw new Error("verifyDownloadToken requires a non-empty secret.");
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    throw new TokenError("token_malformed", "Token is missing or too long.");
  }
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) {
    throw new TokenError("token_malformed", "Token format is not v1.<payload>.<signature>.");
  }
  const [, payloadSegment, signatureSegment] = parts;

  // Verify the signature before trusting (or even parsing) the payload.
  const expected = await hmacSha256(secret, `${TOKEN_VERSION}.${payloadSegment}`);
  const presented = base64UrlDecode(signatureSegment);
  if (!constantTimeEqual(expected, presented)) {
    throw new TokenError("token_signature_invalid", "Token signature does not verify.");
  }

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadSegment)));
  } catch (error) {
    if (error instanceof TokenError) throw error;
    throw new TokenError("token_malformed", "Token payload is not valid JSON.");
  }
  assertValidPayloadShape(payload);

  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  const skew = options.clockSkewSeconds ?? 60;
  if (payload.iat > now + skew) {
    throw new TokenError("token_not_yet_valid", "Token is not valid yet.");
  }
  if (now > payload.exp + skew) {
    throw new TokenError("token_expired", "Token has expired; request a fresh download authorization.");
  }
  return payload;
}

/** Check that a verified token covers exactly this model/revision/chunk. */
export function assertTokenScope(
  payload: DownloadTokenPayload,
  expected: { modelId: string; revision: string; chunkIndex?: number; manifest?: boolean },
): void {
  const mismatch = (why: string): never => {
    throw new TokenError("token_scope_mismatch", `Token does not authorize this request: ${why}.`);
  };
  if (payload.modelId !== expected.modelId) mismatch("modelId");
  if (payload.revision !== expected.revision) mismatch("revision");
  if (expected.manifest === true && payload.manifest !== true && payload.chunks !== "all") {
    mismatch("manifest not in scope");
  }
  if (expected.chunkIndex !== undefined) {
    if (payload.chunks !== "all" && !payload.chunks.includes(expected.chunkIndex)) {
      mismatch("chunk index not in scope");
    }
  }
}
