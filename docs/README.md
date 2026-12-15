# Medora AI — Documentation

> **Status: proposed, not implemented / not clinically cleared.** Source of truth is
> [PRD_v2.md](PRD_v2.md) (v2.0, 15 Dec 2026). Nothing here is legal, regulatory, or
> clinical advice, and no document here authorizes public release, real patient data,
> or model-weight redistribution. Synthetic data only until governance approves otherwise.

Medora AI is a working name for an offline-first medical-information and documentation
platform (MedGemma 2 E4B via LiteRT-LM on device). It explains existing reports,
organizes documents, prepares visits, and drafts clinician-reviewed notes. It does
**not** diagnose, prescribe, change doses, clear emergencies, or independently
interpret diagnostic images. See the intended-use statement in
[clinical-safety/safety-case.md](clinical-safety/safety-case.md).

## How to read this set

| Audience | Start here |
|---|---|
| Product / engineering | [architecture/overview.md](architecture/overview.md), [architecture/data-flow.md](architecture/data-flow.md), [adr/](adr/) |
| Clinical safety | [clinical-safety/safety-case.md](clinical-safety/safety-case.md) |
| Privacy / security | [privacy/threat-model.md](privacy/threat-model.md), [privacy/privacy-policy-draft.md](privacy/privacy-policy-draft.md) |
| Operations | [runbooks/](runbooks/) |
| Legal / regulatory review | [compliance/egypt-review-checklist.md](compliance/egypt-review-checklist.md), [compliance/hai-def-license-checklist.md](compliance/hai-def-license-checklist.md) |
| Store submission | [compliance/app-store-pack.md](compliance/app-store-pack.md), [compliance/google-play-pack.md](compliance/google-play-pack.md), [runbooks/store-submission.md](runbooks/store-submission.md) |
| Budget / decisions | [cost/cost-model.md](cost/cost-model.md) (includes the PRD §9 decisions log) |

## Index

### Architecture
- [Overview](architecture/overview.md) — system diagram, component responsibilities, offline-first, P0 data residency
- [Data flow](architecture/data-flow.md) — import → OCR confirmation → explanation; model download; what never leaves the device

### Architecture decision records (all **Proposed** unless stated)
- [ADR-0001 Neon vs D1](adr/0001-neon-vs-d1.md)
- [ADR-0002 Expo native bridge](adr/0002-expo-native-bridge.md)
- [ADR-0003 SQLCipher vault](adr/0003-sqlcipher-vault.md)
- [ADR-0004 No cloud inference fallback](adr/0004-no-cloud-fallback.md)
- [ADR-0005 Manifest signing](adr/0005-manifest-signing.md)
- [ADR-0006 Supabase excluded](adr/0006-supabase-excluded.md)

### Privacy
- [Privacy policy — DRAFT](privacy/privacy-policy-draft.md) · [Terms — DRAFT](privacy/terms-draft.md) · [Threat model](privacy/threat-model.md)

### Clinical safety
- [Safety case](clinical-safety/safety-case.md) — intended use, exclusions, hazard log, incident/CAPA, release-stop, evaluation gates

### Runbooks
- [Model release](runbooks/model-release.md) · [Revocation](runbooks/revocation.md) · [Incident response](runbooks/incident-response.md)
- [Backup & restore](runbooks/backup-restore.md) · [Store submission](runbooks/store-submission.md) · [Support & deletion](runbooks/support-and-deletion.md)

### Compliance (review aids, not advice)
- [Egypt review checklist](compliance/egypt-review-checklist.md) · [App Store pack](compliance/app-store-pack.md)
- [Google Play pack](compliance/google-play-pack.md) · [HAI-DEF license checklist](compliance/hai-def-license-checklist.md)

### Cost
- [Cost model](cost/cost-model.md) — formulas and PRD §9 decisions log; prices marked TO CONFIRM, none invented

## Standing rules reflected everywhere

1. Offline-first; **no silent cloud inference fallback** ([ADR-0004](adr/0004-no-cloud-fallback.md)); no Ollama/Python/external model API on the phone.
2. OCR values require user confirmation before explanation; deterministic range checks only.
3. No PHI in logs, URLs, crash reports, public caches, the model bucket, or generic persisted caches.
4. SQLCipher local vault; keys in the platform key store; records never in SecureStore ([ADR-0003](adr/0003-sqlcipher-vault.md)).
5. Role authorization enforced in services/backend, not only hidden tabs.
6. Structured AI output validated (Zod, `packages/contracts`); invalid output → abstention / safe plain text.
7. English first; Arabic RTL strings exist but are gated behind evaluation ([safety case](clinical-safety/safety-case.md#arabic-gating)).
8. Supabase excluded; Neon PostgreSQL proposed, D1 alternative only ([ADR-0001](adr/0001-neon-vs-d1.md), [ADR-0006](adr/0006-supabase-excluded.md)).
9. No weights, records, keys, certs, or real patient fixtures in Git.
10. Pushed ≠ deployed ≠ verified. Simulator/web checks never prove real-device MedGemma performance.

## Human gates that remain open

Clinical owner sign-off, intended-use/regulatory review, Egypt legal review, HAI-DEF
redistribution confirmation, OIDC provider choice, Neon-vs-D1 final decision, launch
country, brand, supported-device list, Arabic scope, and store review. Tracked in the
[decisions log](cost/cost-model.md#prd-9-decisions-log). `docs/TEAM_REPORT.md` is
written by the coordinator, not this partition.
