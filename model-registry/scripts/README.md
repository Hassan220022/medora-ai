# Registry Scripts

## validate-manifest.mjs

Dependency-free Node (>= 18) validator for model manifests and reference
packs. It enforces the rules of `../manifests/model-manifest.schema.json`
(and `../manifests/reference-pack.schema.json`) that JSON Schema alone
cannot express:

- required fields, no unexpected fields (`additionalProperties: false`)
- chunk byte sum equals `downloadBytes` exactly
- chunk indexes contiguous from 0, in file order
- 64-hex SHA-256 patterns (whole file and per chunk)
- chunk size band: error above 256 MiB, warning for non-final chunks
  below 128 MiB (512 MB CDN cacheable-object limit; see `../README.md`)
- HTTPS chunk URLs; credential-looking query parameters flagged
- `runtimeMinVersion` is semver and at/above the LiteRT-LM 0.20.1 floor
- `supportedFeatures` subset of `text|vision|audio|tool_calling`, no dupes
- `signedAt` is RFC 3339; `revoked` boolean when present
- reference packs (auto-detected by `packId`): clinical owner present,
  review/expiry ordering, expiry warning, redistribution warning, unique
  `chunkId`s, source spans present
- **placeholder detection**: all-zero hashes, `example.invalid` (or other
  example) hosts, and `PLACEHOLDER` strings are reported as placeholder
  findings — warnings by default, **errors under `--strict`**

### Usage

```bash
# Checked-in examples: pass with placeholder findings, exit 0
node model-registry/scripts/validate-manifest.mjs \
  model-registry/manifests/medgemma-2-e4b-it.example.json \
  model-registry/reference-packs/example-pack.example.json

# Real release manifest/pack: placeholders fail, exit 1
node model-registry/scripts/validate-manifest.mjs --strict <manifest.json>

node model-registry/scripts/validate-manifest.mjs --help
```

Exit codes: `0` valid (warnings/placeholders allowed unless `--strict`),
`1` validation failed, `2` usage / IO / JSON parse error.

### Limits

Passing this script does **not** verify the signature, check hashes
against real weights, confirm the exact byte count was measured, or grant
license/redistribution approval. Those are release-runbook steps in
`../README.md` and gates in `../licenses/HAI-DEF-NOTICE.md`. CI should run
both this validator (`--strict` for anything publishable) and JSON Schema
validation against the schemas in `../manifests/`.
