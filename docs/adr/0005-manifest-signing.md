# ADR-0005: Signed model/reference manifests with embedded release key

- **Status:** Proposed — key custody procedure to be approved before first release
- **Date:** 2026-12-15 (per PRD v2.0)
- **Deciders:** Backend, mobile engineering, privacy/security, clinical safety

## Context

Model weights (4.69 GB) and reference packs are distributed from Cloudflare R2 as
immutable 128–256 MiB chunks. A compromised bucket, CDN path, or manifest endpoint
must not be able to substitute weights, downgrade safety policy, or revive a revoked
model. The manifest schema (`packages/contracts` `ModelManifestSchema`) carries
model ID, revision, runtime minimum, download bytes, whole-file SHA-256, per-chunk
hashes/URLs, license notice, policy version, supported features, `signedAt`,
`signature`, and `revoked`.

## Decision

- **Embed the release public key in the app**; verify the signed manifest and every
  chunk/whole-file hash before install or update. Any mismatch →
  `integrity_failure`, refuse install, keep the existing approved model usable.
- Manifests are immutable per revision; updates are new signed revisions. Rollback
  only to a still-approved (non-revoked) version. Revocation is a signed state
  enforced when connectivity returns, with a defined offline risk policy
  ([revocation runbook](../runbooks/revocation.md)).
- Signing keys live in an approved secret manager/HSM-backed process — never in Git,
  never in the app binary (public key only), never a secret Hugging Face token in the
  binary. Key rotation requires an app release carrying the new public key (with
  overlap window) and is rehearsed before it is needed.
- Reference packs use the same pattern: clinical owner, jurisdiction, language,
  version, publication/review/expiry dates, rights, signed update.
- Publish per release: SBOM, model hash, app git revision, native build versions,
  evaluation report ([model-release runbook](../runbooks/model-release.md)).

## Consequences

- Positive: distribution integrity does not depend on R2/CDN trust; revocation and
  policy-version pinning are enforceable; audit trail ties behavior to exact artifacts.
- Negative: key loss/compromise is a release-blocking incident; offline devices learn
  of revocation only on reconnect (accepted, documented risk); chunked verification
  adds download-manager complexity (verified-offset writes, fsync, atomic rename).
- Open items for approval: signature algorithm/library choice, key ceremony/custody,
  rotation overlap, manifest expiry/staleness policy for offline use.

Refs: PRD §§4–6, 8; [HAI-DEF checklist](../compliance/hai-def-license-checklist.md).
