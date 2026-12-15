# HAI-DEF license checklist (MedGemma)

> Status: **gate — weights must not be redistributed until every applicable item is
> confirmed against the actual license text by a qualified reviewer.** This checklist
> summarizes questions, not license terms. Sources (PRD §10 refs [8][9]):
> model card https://developers.google.com/health-ai-developer-foundations/medgemma/model-card ·
> terms https://developers.google.com/health-ai-developer-foundations/terms ·
> prohibited use https://developers.google.com/health-ai-developer-foundations/prohibited-use-policy ·
> mobile spec https://developers.google.com/edge/litert-lm/models/medgemma-2

## Redistribution

- [ ] Confirm HAI-DEF permits redistributing the exact LiteRT-LM E4B checkpoint
      (4.69 GB) via our R2 distribution, in launch countries, commercially or otherwise
- [ ] Confirm whether gating (account, license acceptance click-through, geo limits)
      is required before download; implement `license_not_accepted` flow if so
      (contract error code exists)
- [ ] Confirm rules for quantized/converted variants, chunking, caching (R2/CDN),
      and modified/adapted weights — each evaluated separately if allowed
- [ ] No secret Hugging Face token in binary; download authorization does not leak credentials

## Notices and attribution

- [ ] Exact license notice text in manifest (`licenseNotice`), in-app About/Licenses,
      and store listings as required; model card limitations surfaced to users/clinicians
- [ ] Third-party licenses inventoried (LiteRT-LM, Expo/RN, OCR, reference packs,
      fonts/icons) in SBOM + in-app notices
- [ ] Trademark use: no implied Google endorsement; "Medora AI" brand clearance separate

## Prohibited use / user restrictions

- [ ] Map prohibited-use policy to product controls: intended-use exclusions,
      unsafe-request routing, terms acceptable-use clause, clinician/patient gating
- [ ] Confirm downstream user restrictions we must pass through, and enforcement
      (revocation, account action) if users misuse the model/features
- [ ] Confirm evaluation/reporting duties, if any (safety incidents, usage reporting)

## Gated weights handling

- [ ] Weights never in Git; staging/prod buckets access-controlled; signed manifests
      ([ADR-0005](../adr/0005-manifest-signing.md)); chunk URLs carry no PHI/secrets
- [ ] Internal/dev access limited to authorized team; synthetic data only in evaluation
- [ ] Revocation plan if license terms change or permission is withdrawn
      ([revocation runbook](../runbooks/revocation.md))

## Sign-off record

Reviewer, date, license version/URL accessed, artifact revision covered, conditions.
Until signed: prototype with synthetic data and locally obtained weights only as the
license allows; no public download, no store submission claiming the model.
