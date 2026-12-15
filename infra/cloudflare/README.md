# Cloudflare: model distribution (R2 + signed-download Worker)

Implements the model-distribution slice of `docs/PRD_v2.md` sections 2, 4, 6
and 9: approved model weights and reference packs are distributed from
Cloudflare R2; patient records never touch this bucket. D1 remains a
documented alternative database only (PRD section 2) — nothing here uses D1.

## Layout

```
infra/cloudflare/
  wrangler.toml        Worker config template (placeholders, no secrets)
  src/worker.ts        Signed-download Worker (health, manifest, chunks)
  src/token.ts         HMAC token sign/verify helpers (WebCrypto)
  tests/worker.test.ts Node test-runner unit tests (in-memory R2 stand-in)
  package.json         Standalone package (outside the pnpm workspace)
  tsconfig.json        Strict TS, noEmit typecheck
```

## R2 bucket: `medora-models` (private)

- **Private, always.** No public access, no `r2.dev` subdomain, no presigned
  public URLs. The Worker binding `MODELS` is the only read path, and every
  read requires a short-lived token (below). Uploads happen from the release
  pipeline / operator tooling with scoped R2 API credentials held in the
  secret manager — never from the app, never with credentials in Git.
- **Separate from health data.** If connected records are ever approved
  (PRD section 6), they get a different bucket, different credentials, and a
  separate governance review. This bucket holds model/reference artifacts
  only.
- **No PHI anywhere:** not in objects, keys, metadata, URLs, or logs. Keys
  contain only model id, revision, and chunk index.

### Key layout

```
models/<modelId>/<revision>/manifest.json
models/<modelId>/<revision>/chunks/000000.bin
models/<modelId>/<revision>/chunks/000001.bin
...
```

`modelId` matches `^[a-z0-9][a-z0-9._-]*$` and `revision` matches
`^[A-Za-z0-9][A-Za-z0-9._-]*$` (same patterns as
`model-registry/manifests/model-manifest.schema.json`). A revision is
immutable: new weights are always a new revision, never an overwrite. Old
revisions stay until rollback policy says they can be deleted; a revoked
revision is blocked by the signed manifest (`revoked: true`) and by the API
refusing to issue tokens for it.

### Chunking

- Split the weights file into **immutable 128–256 MiB chunks** (final tail
  chunk may be smaller). R2 standard plans have a **512 MB CDN cacheable
  object limit** (PRD section 4), so a whole ~4.69 GB object must never be
  assumed cacheable — chunks keep every object comfortably under the limit
  and make resume/restart per-chunk verifiable.
- The **signed manifest** (schema in `model-registry/`) records model id,
  revision, runtime minimum, exact whole-file byte count, whole-file
  SHA-256, per-chunk byte counts and SHA-256 hashes, license notice, policy
  version, and signed timestamp. The app embeds the release public key,
  verifies the manifest signature and every chunk hash, writes by verified
  offset to a staging file, fsyncs, and atomically renames (PRD section 4).
  The manifest served by this Worker is that signed document; the Worker
  does not sign or alter it.
- Chunk URLs in the manifest point at this Worker's routes
  (`/v1/models/<modelId>/<revision>/chunks/<index>`). No long-lived secrets
  or tokens in URLs — authorization is a per-session header token.

## Token issuance flow

1. The app authenticates to the API (OIDC, PRD section 6) and requests a
   download session for a specific `modelId` + `revision`.
2. The API checks entitlement/revocation and issues a **short-lived token**
   (suggested lifetime 15 minutes; re-issue on resume rather than extending).
3. The app sends the token as `Authorization: Bearer <token>` to the Worker
   for the manifest and each chunk. The Worker verifies signature, expiry,
   and scope (model, revision, chunk index / manifest) before touching R2.

Token format: `v1.<base64url(payload-json)>.<base64url(hmac-sha256)>`, HMAC
over the ASCII `v1.<base64url(payload-json)>`, key = UTF-8 bytes of the
shared secret. Claims: `purpose: "model-download"`, `modelId`, `revision`,
`chunks` (`"all"` or an index list), `manifest` (bool), `iat`, `exp`,
optional opaque `sub`/`jti` for audit (never PHI). `src/token.ts` is the
reference implementation; a Python issuer in `apps/api` must match byte for
byte:

```python
import base64, hashlib, hmac, json, time

def b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()

def issue(secret: str, model_id: str, revision: str) -> str:
    now = int(time.time())
    payload = {
        "purpose": "model-download",
        "modelId": model_id,
        "revision": revision,
        "chunks": "all",
        "manifest": True,
        "iat": now,
        "exp": now + 900,  # 15 minutes
    }
    segment = b64url(json.dumps(payload, separators=(",", ":")).encode())
    signing_input = f"v1.{segment}"
    signature = hmac.new(secret.encode(), signing_input.encode(), hashlib.sha256).digest()
    return f"{signing_input}.{b64url(signature)}"
```

Secret handling:

- Worker side: `wrangler secret put DOWNLOAD_TOKEN_SECRET` (per
  environment). API side: the same value in the API's secret manager.
- Rotate by deploying a new secret to the API and Worker together; tokens
  are short-lived, so rotation invalidates at most one download session.
  (Dual-secret verification windows are a possible future refinement — not
  implemented; do not assume it.)
- The secret never ships in the app binary. There is no secret Hugging Face
  token in the binary either (PRD section 4); redistribution happens only
  after HAI-DEF terms are verified.

## Worker behavior

| Route | Auth | Response |
|---|---|---|
| `GET /health` | none | `200 {"status":"ok",...}`, `no-store` |
| `GET /v1/models/:modelId/:revision/manifest` | token with manifest scope (or `chunks:"all"`) | manifest JSON, `no-store` |
| `GET /v1/models/:modelId/:revision/chunks/:index` | token covering that chunk | chunk bytes, Range supported, `private, max-age=31536000, immutable` |

- **Range support:** single byte ranges (`bytes=start-end`, `start-`,
  `-suffix`) return `206` with `Content-Range`; unsatisfiable ranges return
  `416` with `Content-Range: bytes */<size>`. Multi-range requests are
  rejected (`400`) — clients resume per chunk, not per multi-range.
- **ETag / conditional requests:** `If-None-Match` against the R2 ETag
  returns `304` for full-object requests.
- **Errors** are structured and PHI-free:
  `{"error":{"code":"token_expired","message":"...","requestId":"..."}}`
  with `no-store`. Codes: `token_missing` (401), `token_malformed` (401),
  `token_signature_invalid` (401), `token_expired` (401),
  `token_not_yet_valid` (401), `token_scope_mismatch` (403),
  `object_not_found` (404), `range_invalid` (400),
  `range_not_satisfiable` (416), `path_invalid` (400),
  `method_not_allowed` (405), `route_not_found` (404).
  Signature comparison is constant-time (`constantTimeEqual` in
  `src/token.ts`).
- **HEAD** is supported on manifest/chunk routes for size/ETag probes.

### Cache rules (deliberate decision required)

Chunk responses carry `Cache-Control: private, max-age=31536000, immutable`.
`private` lets the device cache/resume aggressively while preventing shared
caches from serving an authorized response to unauthenticated clients — the
token is an entitlement/abuse control, and a shared cache in front of it
would bypass it.

If launch economics require Cloudflare CDN caching of chunks (each chunk is
128–256 MiB, under the 512 MB cacheable limit), that is a product/security
decision to record explicitly, with a Cache Rule scoped to
`/v1/models/*/chunks/*` and a written acceptance that chunk bytes become
effectively fetchable by anyone who learns a URL (weights confidentiality
then rests on HAI-DEF terms, not access control). Do not enable it by
accident via a generic "cache everything" rule. Manifest and error
responses are `no-store` and must stay uncached regardless, so revocation
and authorization state are never stale.

## DNS and WAF

- Serve the Worker on a dedicated hostname (e.g. `downloads.<domain>`) via a
  Workers custom domain; keep `workers_dev = false` in production so the
  `*.workers.dev` URL is not an alternate entry point.
- WAF/rate limiting: rate-limit the hostname per IP (chunk downloads are
  large but few); enable bot management if available on the plan; block
  non-GET/HEAD methods at the edge as defense in depth (the Worker also
  rejects them). Allowlist nothing by geography without a product decision —
  the app is offline-first and downloads are user-initiated.
- TLS: Cloudflare-managed certificate on the custom domain; HSTS on the
  zone. No PHI in DNS records, hostnames, or paths.
- Observability: Workers logs/metrics on, but never log `Authorization`
  headers, tokens, or subject ids. Alert on 401/403 spikes (token abuse or
  a broken issuer) and 5xx.

## Pricing notes

R2 egress is free subject to Cloudflare's terms; storage and request
charges still apply, and R2 pricing changes were announced for 2027
(PRD section 9). **Confirm current R2/Workers pricing and limits at launch**
before committing budgets — do not quote figures from this README. Budget
drivers: stored revisions × ~4.69 GB, per-download Class B operations
(one per chunk + manifest), and Worker requests.

## Local development and tests

```bash
cd infra/cloudflare
pnpm install --ignore-workspace   # standalone; not part of the root workspace
pnpm run typecheck                # tsc --noEmit (typescript ~5.9.2)
pnpm test                         # node --experimental-strip-types --test tests/*.test.ts
```

Tests use Node's built-in runner with type stripping (Node ≥ 22.18; CI runs
Node 22, local Node 24 also works) against an in-memory R2 stand-in — no
network, bucket, or real secret. They cover token sign/verify, expiry,
tampering, scope mismatches, Range/416 handling, cache headers, and path
validation. They do **not** prove real R2/Workers behavior; verify against a
staging bucket + `wrangler dev`/deployed staging Worker before launch.

Deploy sketch (operator-run, after placeholders are replaced):

```bash
wrangler r2 bucket create medora-models        # once; keep it private
wrangler secret put DOWNLOAD_TOKEN_SECRET      # paste from secret manager
wrangler deploy                                # route/DNS per wrangler.toml
curl -s https://<downloads-host>/health        # expect {"status":"ok",...}
```
