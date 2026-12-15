/**
 * Unit tests for the signed-download Worker and token helpers.
 *
 * Run (Node >= 22.18, type stripping; repo Node is >= 22.13, CI uses 22):
 *   node --experimental-strip-types --test infra/cloudflare/tests/*.test.ts
 * or from this directory: pnpm test
 *
 * No network, no real bucket, no real secret: an in-memory R2 stand-in and a
 * throwaway test secret. Synthetic bytes only.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { assertTokenScope, signDownloadToken, TokenError, verifyDownloadToken } from "../src/token.ts";
import { chunkKey, handleRequest, manifestKey, parseRange, type Env, type R2BucketLike } from "../src/worker.ts";

const SECRET = "test-only-secret-not-a-real-credential";
const NOW = 1_800_000_000;

function makeEnv(objects: Map<string, Uint8Array>): Env {
  const bucket: R2BucketLike = {
    async head(key) {
      const bytes = objects.get(key);
      if (!bytes) return null;
      return { size: bytes.length, httpEtag: `"etag-${key.length}-${bytes.length}"`, body: null };
    },
    async get(key, options) {
      const bytes = objects.get(key);
      if (!bytes) return null;
      let slice = bytes;
      if (options?.range) {
        if ("suffix" in options.range) slice = bytes.slice(bytes.length - options.range.suffix);
        else slice = bytes.slice(options.range.offset, options.range.offset + (options.range.length ?? bytes.length));
      }
      return {
        size: bytes.length,
        httpEtag: `"etag-${key.length}-${bytes.length}"`,
        body: new Blob([slice as BlobPart]).stream(),
      };
    },
  };
  return { MODELS: bucket, DOWNLOAD_TOKEN_SECRET: SECRET };
}

async function token(overrides: Record<string, unknown> = {}): Promise<string> {
  return signDownloadToken(
    {
      purpose: "model-download",
      modelId: "medgemma-2-e4b-it",
      revision: "rev-2026-12-15",
      chunks: [0, 1],
      manifest: true,
      iat: Math.floor(Date.now() / 1000) - 10,
      exp: Math.floor(Date.now() / 1000) + 900,
      ...overrides,
    } as never,
    SECRET,
  );
}

function chunkRequest(index: number, auth?: string, headers: Record<string, string> = {}): Request {
  return new Request(`https://downloads.example.invalid/v1/models/medgemma-2-e4b-it/rev-2026-12-15/chunks/${index}`, {
    headers: { ...(auth ? { authorization: `Bearer ${auth}` } : {}), ...headers },
  });
}

const objects = new Map<string, Uint8Array>([
  [chunkKey("medgemma-2-e4b-it", "rev-2026-12-15", 0), new TextEncoder().encode("0123456789")],
  [manifestKey("medgemma-2-e4b-it", "rev-2026-12-15"), new TextEncoder().encode('{"modelId":"medgemma-2-e4b-it"}')],
]);

test("health endpoint is public and no-store", async () => {
  const res = await handleRequest(new Request("https://downloads.example.invalid/health"), makeEnv(objects));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), { status: "ok", service: "medora-model-download" });
});

test("valid token serves a chunk with immutable private caching", async () => {
  const res = await handleRequest(chunkRequest(0, await token()), makeEnv(objects));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "private, max-age=31536000, immutable");
  assert.equal(res.headers.get("content-length"), "10");
  assert.equal(await res.text(), "0123456789");
});

test("range request returns 206 with content-range", async () => {
  const res = await handleRequest(chunkRequest(0, await token(), { range: "bytes=2-5" }), makeEnv(objects));
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("content-range"), "bytes 2-5/10");
  assert.equal(await res.text(), "2345");
});

test("suffix and open-ended ranges parse; bad ranges are rejected", () => {
  assert.deepEqual(parseRange("bytes=-3", 10), { suffix: 3 });
  assert.deepEqual(parseRange("bytes=8-", 10), { offset: 8, length: 2 });
  assert.deepEqual(parseRange("bytes=8-99", 10), { offset: 8, length: 2 });
  assert.equal(parseRange("bytes=10-11", 10), "unsatisfiable");
  assert.equal(parseRange("bytes=5-2", 10), "invalid");
  assert.equal(parseRange("items=0-1", 10), "invalid");
  assert.equal(parseRange("bytes=0-1,3-4", 10), "invalid"); // single range only
});

test("unsatisfiable range returns 416 with content-range */size", async () => {
  const res = await handleRequest(chunkRequest(0, await token(), { range: "bytes=99-100" }), makeEnv(objects));
  assert.equal(res.status, 416);
  assert.equal(res.headers.get("content-range"), "bytes */10");
  assert.equal(res.headers.get("cache-control"), "no-store");
});

test("missing token is 401 token_missing", async () => {
  const res = await handleRequest(chunkRequest(0), makeEnv(objects));
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.code, "token_missing");
});

test("tampered signature is rejected", async () => {
  const good = await token();
  const [v, payload, sig] = good.split(".");
  const flipped = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
  const res = await handleRequest(chunkRequest(0, `${v}.${payload}.${flipped}`), makeEnv(objects));
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.code, "token_signature_invalid");
});

test("expired token is rejected", async () => {
  const expired = await token({
    iat: Math.floor(Date.now() / 1000) - 7200,
    exp: Math.floor(Date.now() / 1000) - 3600,
  });
  const res = await handleRequest(chunkRequest(0, expired), makeEnv(objects));
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.code, "token_expired");
});

test("wrong chunk scope is 403; wrong revision is 403", async () => {
  const res = await handleRequest(chunkRequest(7, await token()), makeEnv(objects));
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error.code, "token_scope_mismatch");

  const otherRevision = await token({ revision: "rev-other" });
  const res2 = await handleRequest(chunkRequest(0, otherRevision), makeEnv(objects));
  assert.equal(res2.status, 403);
});

test("manifest requires manifest scope and is no-store", async () => {
  const url = "https://downloads.example.invalid/v1/models/medgemma-2-e4b-it/rev-2026-12-15/manifest";
  const ok = await handleRequest(
    new Request(url, { headers: { authorization: `Bearer ${await token()}` } }),
    makeEnv(objects),
  );
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("cache-control"), "no-store");

  const noManifestScope = await token({ manifest: false });
  const denied = await handleRequest(
    new Request(url, { headers: { authorization: `Bearer ${noManifestScope}` } }),
    makeEnv(objects),
  );
  assert.equal(denied.status, 403);
});

test("unknown chunk is 404 after authorization; traversal-shaped ids are 400", async () => {
  const allChunks = await token({ chunks: "all" });
  const missing = await handleRequest(chunkRequest(42, allChunks), makeEnv(objects));
  assert.equal(missing.status, 404);

  const traversal = new Request("https://downloads.example.invalid/v1/models/..%2Fsecret/rev-1/chunks/0", {
    headers: { authorization: `Bearer ${allChunks}` },
  });
  const res = await handleRequest(traversal, makeEnv(objects));
  assert.equal(res.status, 400);
});

test("token verify/scope helpers: round-trip, skew, malformed", async () => {
  const signed = await signDownloadToken(
    {
      purpose: "model-download",
      modelId: "medgemma-2-e4b-it",
      revision: "rev-1",
      chunks: "all",
      iat: NOW,
      exp: NOW + 900,
    },
    SECRET,
  );
  const payload = await verifyDownloadToken(signed, SECRET, { nowSeconds: NOW + 60 });
  assert.equal(payload.modelId, "medgemma-2-e4b-it");
  assertTokenScope(payload, { modelId: "medgemma-2-e4b-it", revision: "rev-1", chunkIndex: 99 });

  await assert.rejects(
    verifyDownloadToken(signed, "wrong-secret", { nowSeconds: NOW + 60 }),
    (error: unknown) => error instanceof TokenError && error.code === "token_signature_invalid",
  );
  await assert.rejects(
    verifyDownloadToken("not-a-token", SECRET),
    (error: unknown) => error instanceof TokenError && error.code === "token_malformed",
  );
  await assert.rejects(
    verifyDownloadToken(signed, SECRET, { nowSeconds: NOW + 900 + 3600 }),
    (error: unknown) => error instanceof TokenError && error.code === "token_expired",
  );
});
