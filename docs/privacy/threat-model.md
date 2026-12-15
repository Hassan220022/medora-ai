# Threat model

> Status: **proposed design** (PRD §§4–6, 8). Review with privacy/security and the
> clinical owner before beta; update on every architecture change (especially any P1
> sync/sharing). Companion: [safety case](../clinical-safety/safety-case.md),
> [data flow](../architecture/data-flow.md).

## Assets

| Asset | Where (P0) | Harm if compromised |
|---|---|---|
| Patient records, documents, observations, notes, conversations (PHI) | SQLCipher vault + encrypted file vault on device | Privacy breach, stigma, fraud, unsafe reliance on altered values |
| Vault keys / wrapped key material | Keychain / Android Keystore | Full local-record disclosure |
| Model weights + signed manifests | R2 chunks; private app storage; embedded release public key | Tampered/unsafe model behavior, license breach |
| Reference packs | Signed downloads, on device | Wrong medication/education content with false authority |
| Account + professional verification metadata | API + Neon (proposed), OIDC provider TBD | Impersonation of clinician, unauthorized role elevation |
| Audit events | Local + server (connected actions) | Repudiation, undetected misuse |
| Signing keys (manifest, app, store) | Approved secret manager | Malicious model/app distribution |

## Actors

Curious/coercive person with device access; thief with lost/stolen device; malicious
document author (prompt injection, adversarial images); another patient/clinician on a
shared device; compromised network/CDN/bucket; malicious or compromised insider/admin;
supply-chain attacker (dependency, native package, model artifact); the model itself
as an untrusted generator (hallucination, fabricated citations, cross-patient leakage
via context).

## PHI surfaces (check every release)

Vault DB/files, temp previews/exports, thumbnails/caches, logs, crash reports,
analytics, URLs/query strings, push payloads, share sheets, backups (iCloud/Google),
model bucket keys/metadata, support tickets, screenshots/screen recording, clipboard,
notifications, admin console (must show minimal metadata only), evaluation fixtures
(synthetic only).

## STRIDE-ish analysis

| Threat | Example | Mitigations (PRD-mapped) | Verification |
|---|---|---|---|
| **Spoofing** | Forged JWT; fake clinician | OIDC auth-code + PKCE, issuer/audience/expiry validation, refresh rotation, MFA for professionals/admins, authoritative register/manual verification, scoped status + expiry | Forged-JWT and role-escalation tests (PRD §8 security row) |
| **Tampering** | Substituted model chunks; edited lab value; altered reference pack | Signed manifests + chunk/whole-file SHA-256 ([ADR-0005](../adr/0005-manifest-signing.md)); provenance + source spans; deterministic range flags; confirmed-value gate | Hash-failure, interrupted-download, and integrity tests |
| **Repudiation** | Clinician denies approving a draft | Note status machine (`ai_draft → clinician_edited → approved → exported`), `approvedBy/approvedAt`, audit events | Audit review in admin; export shows approval state |
| **Information disclosure** | Cross-patient context leakage; PHI in logs/crash/backups; public bucket object | Per-patient session scope, context release on patient change/logout; no PHI in logs/URLs/crash/caches; backup exclusion; private bucket, short-lived authorized retrieval, no sensitive keys | Cross-patient red-team set; network capture = zero health payloads in local mode; backup/restore inspection |
| **Denial of service** | Huge PDF, decompression bomb, thermal/memory exhaustion | Size/page/pixel caps, page-by-page processing, bounded context/output/tool calls, cancellation, thermal/memory warnings, typed errors | Stress runs, low-storage, 20-turn session, thermal load (PRD §8) |
| **Elevation of privilege** | Guest enables doctor features; patient ID swapping | Capability checks in services/backend (`packages/medical-policy`), server checks org/grants/action/scope per request, Neon RLS + least-privilege role | Patient-ID-swap, stale-consent, and authorization tests |
| **Prompt injection** (AI-specific) | Document text instructs model to exfiltrate or diagnose | Documents treated as data; allowlisted read-only tools scoped to current patient; no arbitrary code/SQL/network tools; Zod validation → abstention; citation-to-span verification | Injection/adversarial-image red-team corpus; fabricated-citation tests |
| **Unsafe output** (AI-specific) | Diagnosis, dosing advice, false reassurance | Intended-use exclusions, deterministic red flags independent of model, unsafe-request routing, buffered high-risk output, no invented ranges/scores | Clinical evaluation gates ([safety case](../clinical-safety/safety-case.md)) |

## Scenario notes

- **Device loss:** vault encryption + key-store wrapping + biometric unlock; remote
  wipe is the OS/account owner's control, not the app's. Local-only data is
  unrecoverable without export — say so in onboarding. Revoke account sessions/
  professional status server-side; offline device cannot be erased instantly.
- **Shared device / family use:** separate guest/clinician vaults; family profiles are
  P1. Until then, warn that anyone who can unlock the vault can read its records;
  auto-lock/background timeout required. [Timeout value: TO CONFIRM in build.]
- **Backup:** model + keys + medical files excluded from device backups
  ([ADR-0003](../adr/0003-sqlcipher-vault.md)); encrypted export is the explicit
  recovery path ([backup-restore](../runbooks/backup-restore.md)). Server metadata
  backups: synthetic data in non-prod, no prod snapshots in development.
- **Logs/observability:** privacy-safe only; structured errors and request IDs without
  PHI; no prompt/report payloads in crash service; support must never ask users to
  paste records into email/chat ([support runbook](../runbooks/support-and-deletion.md)).
- **Supply chain:** pinned versions/lockfiles, dependency + license inventory, secret
  scan, SBOM per release; no weights/keys/certs/real fixtures in Git.
- **Residual risks (accepted only explicitly):** unlocked compromised endpoint;
  offline revocation delay; OCR/model errors despite confirmation and validation;
  Arabic performance until gated evaluation passes; vendor/plan eligibility for
  regulated data unverified until contracts are checked.

## Open items

OIDC provider, Neon region/DPA, signing-key custody, auto-lock timeout, crash/analytics
vendor (if any) with PHI-scrubbing proof, penetration-test scope. Track in the
[decisions log](../cost/cost-model.md#prd-9-decisions-log).
