# Runbook: incident response

> Owners: incident commander (rotating, [TO NAME]), clinical owner (clinical
> severity), privacy/security (breach assessment), product (comms). This runbook does
> not replace legal advice; notification duties are counsel's call per jurisdiction.

## Severity

| Sev | Examples | Response |
|---|---|---|
| S4 | Emergency-delay allegation, dosing advice in wild, PHI breach, signing-key compromise | Immediate commander + clinical owner; release-stop; consider revocation/rollout halt |
| S3 | Fabricated citations at scale, cross-patient leakage, auth bypass | Same-day triage; feature/model containment |
| S2 | OCR regression, download integrity failures, crash spike | Next-business-day fix path; staged-rollout pause if spreading |
| S1 | Cosmetic, single-device quirk | Normal backlog with incident note |

## Steps

1. **Detect/intake:** in-app reports, support, crash/observability (privacy-safe, no
   PHI), store reviews, security reports ([security contact TO PUBLISH]).
2. **Declare + log:** incident ID, timeline, versions (app/model/policy/reference),
   device profiles, scope. No PHI in the incident log; reference records by ID only.
3. **Contain:** halt staged rollout, feature-flag off, publish revocation
   ([revocation.md](revocation.md)), rotate keys/secrets if compromise is suspected,
   deny compromised accounts. Preserve evidence before wiping anything.
4. **Assess:** clinical harm review by clinical owner; privacy breach assessment
   (what data, whose, where it went — remember P0 records are local; verify before
   claiming "no server PHI" in any specific incident).
5. **Communicate:** internal updates on a fixed cadence; user/regulator/store
   notification as counsel directs and law requires; support macro with honest
   limits (e.g. offline devices, exported files).
6. **Fix + verify:** root cause, corrective/preventive action (CAPA) with owner/due
   date, regression test in the critical set, staged re-release with clinical sign-off.
7. **Post-incident review:** within [TO CONFIRM] business days; update hazard log,
   threat model, and this runbook.

## Hard rules

- Never ask users to email/chat medical records for debugging; use synthetic repro.
- Never weaken signature/hash verification, red flags, or confirmation gates as a
  "temporary fix."
- Pushed ≠ deployed ≠ verified: state exactly what shipped, where, and what was checked.
