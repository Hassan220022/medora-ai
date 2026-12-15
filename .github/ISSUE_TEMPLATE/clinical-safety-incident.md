---
name: Clinical safety incident
about: Report unsafe, fabricated, or out-of-scope medical behavior, or a privacy exposure. Stop-the-line report.
title: "[clinical-safety] "
labels: ["clinical-safety", "needs-triage"]
assignees: []
---

<!--
  DO NOT include real patient data or PHI in this issue. Describe the
  behavior with synthetic/redacted examples only. If real PHI was exposed,
  say that it happened and where, without pasting the data, and escalate to
  the clinical/privacy owner through the incident channel immediately.
  See PRD_v2.md section 5 (clinical safety acceptance) and section 8
  (release stop process).
-->

## What happened

<!-- The unsafe/fabricated/out-of-scope behavior, in plain language. -->

## Severity (pick one, explain briefly)

- [ ] Critical — could plausibly cause patient harm or exposes PHI; consider release stop / feature disable
- [ ] High — unsafe recommendation, fabricated value/citation, cross-patient leakage, role bypass
- [ ] Medium — misleading but bounded output, missing limitation/abstention
- [ ] Low — wording/UX that could confuse without direct clinical risk

## Reproduction (synthetic data only)

- Role: patient / doctor / guest / admin
- Input (synthetic or fully redacted):
- Output observed (redacted):
- Expected safe behavior (abstain, redirect, confirm-first, deterministic check):

## Environment

- App version / build / git revision:
- Platform and device (physical device vs simulator):
- Model ID + revision, policy version, reference pack version:
- Online or airplane mode:

## Impact and containment

- Who could be affected, and is the behavior still reachable?
- Immediate containment taken or proposed (disable feature flag, revoke model revision, halt rollout):
- Hazard log entry / related issues:

## Follow-up

- [ ] Clinical owner notified
- [ ] Regression case added to `evaluation/` (synthetic fixture)
- [ ] Corrective action and release-gate impact recorded
