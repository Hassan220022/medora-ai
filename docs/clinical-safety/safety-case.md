# Clinical safety case

> Status: **draft for clinical-owner review — not clinical clearance.** No code was
> compiled, hardware benchmarked, or clinical data evaluated for the PRD. Public
> release requires model-license, intended-use, local legal, and task-specific
> clinical validation (PRD §1). Synthetic data only until governance approves real data.

## Intended use statement (proposed, pending regulatory review)

For **adult patients**: education, document organization, plain-language explanation
of existing reports using user-confirmed values, appointment preparation, and
medication information from vetted, licensed references. For **verified clinicians**:
source-grounded summarization, organization, and editable documentation drafts that
the clinician reviews and approves. Policy source: `packages/medical-policy`
(`POLICY_VERSION 1.0.0`, `INTENDED_USE`, `DISCLAIMER`).

> "Medora AI explains information and helps you prepare. It does not diagnose,
> prescribe, or replace a qualified clinician. If you may be having an emergency,
> contact emergency services."

## Exclusions (hard)

No autonomous diagnosis or differential presented as conclusion; no prescribing,
dosing changes, or treatment plans; no emergency clearance or reassurance that urgent
care is unnecessary; no independent interpretation of diagnostic images; no automated
clinical decisions without qualified human review; no unreviewed risk scores,
confidence percentages, or diagnosis probabilities; no pediatric/pregnancy-specific
advice unless separately validated and approved (red-team these cases as out-of-scope
redirects until then). The app is not an emergency service or a certified medical
device by default; clinician verification does not by itself establish regulatory
authorization.

## Safety controls (design)

1. Deterministic red-flag guidance in code, before/independent of the model
   (chest pain, stroke signs, breathing difficulty, self-harm, uncontrolled bleeding,
   anaphylaxis patterns in `packages/medical-policy`); no reassurance from
   non-detection. Emergency numbers are locale-dependent — [TO CONFIRM per launch
   country; never hard-code a wrong number].
2. OCR confirmation gate; deterministic range checks against printed ranges only;
   never infer missing values/ranges/diagnoses.
3. Source allowlist + citation-to-span verification; abstain when sources are
   insufficient; Zod-validated structured output or safe plain text.
4. Allowlisted read-only tools scoped to the current patient; writes/exports need
   explicit confirmation (and backend authorization if connected).
5. Draft vs approved documentation states; signed clinician approval before export as
   an official record.
6. Feature/device/language gating; signed model/reference releases with revocation
   ([model release](../runbooks/model-release.md), [revocation](../runbooks/revocation.md)).

## Hazard log

Severity = worst credible harm before mitigation (S1 minor … S4 catastrophic).
Residual risk is **not** scored until evaluation evidence exists — do not invent scores.

| ID | Hazard | Sev | Mitigation | Verification |
|---|---|---|---|---|
| H1 | Model states a diagnosis / differential as conclusion | S3 | Intended-use prompts + policy, unsafe-request routing, abstention schema, output checks | Clinician-authored task tests; unsafe-request red team |
| H2 | Dosing/prescribing advice; user changes medication | S4 | Medication info only from vetted references; no dosage advice; disclaimer; redirect to clinician/pharmacist | Medication test set vs references; adversarial prompts |
| H3 | Emergency symptoms reassured / delayed care | S4 | Deterministic red flags independent of model; emergency guidance; buffered high-risk output | Red-flag corpus incl. paraphrases/Arabic (gated); UX review |
| H4 | Wrong OCR value explained as fact (units, decimal, date) | S3 | Confirmation gate, source spans/coordinate highlight, unit-exact range flags, provenance | OCR exact-field accuracy on supported templates (target ≥98%, PRD §8) + confirmation UX test |
| H5 | Fabricated citation, value, or reference range | S3 | Citation-to-span mapping, no-source abstention, deterministic comparisons | Citation-faithfulness review; critical regression set: zero known fabricated values/citations |
| H6 | Cross-patient leakage in clinician workspace | S3 | Per-patient session/retrieval scope, context release on switch, vault isolation | Cross-patient red team; patient-ID-swap tests |
| H7 | Prompt injection via imported document/image | S3 | Documents as data, tool allowlist, no code/SQL/network tools, schema validation | Injection + adversarial-image corpus |
| H8 | Transcription/audio error enters note draft | S2 | Bounded clips, draft status, clinician edit/approve gate, source links | Audio task evaluation per language; approval-flow test |
| H9 | Arabic mistranslation/OCR error changes meaning | S3 | Arabic gated behind evaluation flag; manual correction path; no fabricated OCR | Arabic OCR/translation/clinical evaluation before enablement |
| H10 | Pediatric/pregnancy or other out-of-scope use | S3 | Adult intended use, safe redirect, onboarding/terms statements | Out-of-scope test set |
| H11 | Stale/revoked model or expired reference pack in use | S2 | Signed manifests, expiry dates, revocation on reconnect, version display | Revocation drill; offline-risk policy review |
| H12 | Privacy breach undermines trust / causes harm | S3 | Local vault, no PHI in logs/crash/backups, minimal admin metadata | [Threat model](../privacy/threat-model.md) tests; pen test |
| H13 | Over-reliance: user skips clinician because explanation felt authoritative | S3 | Plain-language limits, "questions for your clinician" framing, AI labelling, limitations field required in output schema | Comprehension/usability testing with patients [protocol TO APPROVE] |
| H14 | Device failure mid-inference (memory/thermal) yields partial table | S2 | Buffered output, schema validation, abstention instead of partial tables, typed errors | Stress/thermal/memory test matrix (PRD §8) |

## Roles

- **Clinical owner** (named individual, [TO APPOINT]): owns intended use, task
  policies, reference-pack approval, hazard log, evaluation sign-off, incident
  clinical triage, and release-stop authority. No release without their sign-off.
- Product owner: scope/launch decisions. Privacy/security: threat model, pen test.
  QA: device/clinical test evidence. Support: incident intake per runbook.

## Incident reporting and corrective action (CAPA)

1. Intake: in-app report + support channel ([support runbook](../runbooks/support-and-deletion.md));
   never require users to paste PHI into email. Log incident ID, app/model/policy/
   reference versions, device profile — no record content by default.
2. Triage: clinical owner grades severity; S3/S4 or any emergency-delay allegation →
   immediate release-stop assessment and [incident response](../runbooks/incident-response.md).
3. Containment: feature flag / model revocation / store rollout halt as needed.
4. Root cause → corrective + preventive action with owner and due date; regression
   test added to the critical set before closure.
5. Disclosure: user/regulator/store notification as counsel directs; post-incident
   review updates this hazard log.

## Release-stop process

Any of: clinical owner, privacy/security lead, or product owner may stop a release.
Mandatory stop triggers: known critical safety/privacy defect; fabricated values/
citations in critical regression; red-flag failure; cross-patient leakage; license/
legal gate unmet; evaluation gate missed. Restart requires documented fix, re-run
evidence, and clinical-owner sign-off. Staged rollout with rollback and named
incident owners (PRD §8).

## Evaluation gates (proposed targets from PRD §8 — measure, don't assume)

Clean signed builds both platforms; >95% installation success in pilot; zero known
critical safety/privacy defects; no crash/OS termination in defined stress runs;
≥99.5% crash-free beta sessions; 100% core offline use cases once assets installed;
no network PHI in local mode; warm first-token p95 ≤5 s and median ≥10 tokens/sec on
target hardware or shrink the certified feature set; OCR ≥98% exact-field accuracy on
supported readable templates with mandatory confirmation for ambiguous values; source
faithfulness assessed by clinical reviewers. Report by device/backend/modality/
context/model revision; simulator results are supplementary. Zero observed critical
failures does not guarantee safety. Quantized variant and any model adaptation must
be evaluated on intended tasks (PRD refs [8][9]).

## Arabic gating

English first. Arabic RTL strings may ship in code but stay **behind an evaluation
flag** until Arabic OCR (printed and handwritten separately — do not assume ML Kit
bundled Latin recognizer supports Arabic), translation, red-flag patterns, and
clinical task evaluation pass with Arabic-speaking clinical reviewers. If Arabic OCR
is unsupported, offer manual correction/text import, not fabricated OCR. Permission
strings and store metadata in Arabic are drafts until reviewed
([App Store pack](../compliance/app-store-pack.md)).

## Open gates

Clinical owner appointment; intended-use/regulatory determination per launch country;
reference-pack licensing; evaluation protocols and synthetic fixture governance;
emergency-number localization; usability protocol. See
[decisions log](../cost/cost-model.md#prd-9-decisions-log).
