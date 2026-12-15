# Runbook: model / reference-pack release

> Owners: release manager (execution), clinical owner (approval), privacy/security
> (signing/integrity). No release without clinical + license gates. See
> [ADR-0005](../adr/0005-manifest-signing.md),
> [HAI-DEF checklist](../compliance/hai-def-license-checklist.md),
> [safety case](../clinical-safety/safety-case.md).

## Preconditions

- [ ] HAI-DEF redistribution, notices, prohibited-use confirmed for this exact artifact
- [ ] Evaluation report for this revision/variant on certified devices (not simulator-only)
- [ ] Policy version + supported features (text/vision/audio/tool-calling) certified per device profile
- [ ] Reference packs: clinical owner, jurisdiction, language, review/expiry dates, rights confirmed
- [ ] Rollback target is a still-approved (non-revoked) revision; storage math checked (old+new+temp ≈ 10 GB + overhead)

## Steps

1. **Freeze artifact.** Record model ID, revision, runtime minimum (LiteRT-LM ≥0.20.1
   or validated newer), exact bytes, whole-file SHA-256. No weights in Git.
2. **Chunk.** Split into immutable 128–256 MiB chunks (R2 CDN cacheable limit 512 MB);
   compute per-chunk SHA-256; upload to R2 under revision-scoped keys with no PHI or
   sensitive metadata. Verify uploaded objects by re-download/hash on a clean client.
3. **Manifest.** Build manifest per `ModelManifestSchema` (license notice, policy
   version, features, `signedAt`); sign with the release key via the approved secret
   process; verify signature with the app's embedded public key on iOS + Android builds.
4. **Stage.** Publish manifest to staging API/environment; test fresh install, upgrade
   (with/without adequate storage), interrupted download/resume, hash failure, cancel,
   airplane-mode use after install, model removal independent of records.
5. **Approve.** Clinical owner + product sign the release record (artifact hashes,
   evaluation report, SBOM, app git revision, native build versions).
6. **Roll out staged.** Small cohort → expand on install-success/crash/safety signals;
   keep previous approved revision downloadable for rollback during the window.
7. **Announce internally.** Support macro: size (~4.69 GB), Wi-Fi/storage guidance,
   device gating, "no cloud fallback" explanation.

## Rollback

Republish the previous approved signed manifest as current (new `signedAt`, same
revision/hashes); halt staged rollout; if the bad revision is unsafe, follow
[revocation.md](revocation.md) instead of plain rollback. Never roll back to a
revoked version. Devices that already updated keep working offline until they
reconnect and fetch the corrected manifest — communicate that limit honestly.

## Failure handling

Hash/signature mismatch in the field → treat as integrity incident
([incident-response.md](incident-response.md)); do not "fix" by weakening verification.
