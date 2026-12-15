# HAI-DEF Notice — MedGemma License Gates (Summary)

> **This is an internal gate summary, not the license.** It does not
> reproduce the license text and is not legal advice. The governing
> documents are Google's Health AI Developer Foundations (HAI-DEF) terms
> and prohibited use policy, linked from `docs/PRD_v2.md` section 10:
>
> - Terms: https://developers.google.com/health-ai-developer-foundations/terms
> - Prohibited use policy: https://developers.google.com/health-ai-developer-foundations/prohibited-use-policy
> - Model card: https://developers.google.com/health-ai-developer-foundations/medgemma/model-card
>
> Read the current versions at release time; terms can change, and this
> summary must be re-checked against them before any distribution decision.

## Status

**Redistribution is NOT approved for Medora AI as of this writing.** No
weights have been downloaded, hosted, or shipped, and no access token has
been used. Every manifest in this registry is a placeholder example. The
gates below must all clear before a real manifest is signed or any weights
are placed in the R2 model bucket.

## Gates

1. **Accept the terms.** The responsible legal entity must review and
   accept the current HAI-DEF terms for the exact model variant being
   used (MedGemma 2 E4B `.litertlm`), including any model-specific
   conditions, and record who accepted, when, and which version.
2. **Prohibited use policy.** The product's intended use, marketing
   claims, and user-facing behavior must comply with the prohibited use
   policy. Medora's own exclusions (no autonomous diagnosis, prescribing,
   dosing changes, emergency clearance, or diagnostic-image
   interpretation — PRD section 1) must be checked against the policy, not
   assumed to satisfy it. Any use the policy prohibits is out of scope
   regardless of technical feasibility.
3. **Redistribution verification.** Verify explicitly, in writing, that
   the terms permit the planned distribution model: hosting the weights
   (chunked) in our R2 bucket and delivering them to end-user devices as
   part of the app, in the launch jurisdictions, commercially or
   otherwise as planned. If redistribution is not permitted, the fallback
   is a distribution model the terms do permit (for example, each user
   obtaining the model under their own acceptance) or not shipping the
   model — never hosting first and checking later. This decision also
   determines whether chunk objects may be public/CDN-cacheable or must
   stay behind authorized download (see `../README.md`, cache rules).
4. **Notices and attribution.** Ship every notice, attribution, and
   license copy the terms require, in the places they require (app legal
   screens, `licenseNotice` in the manifest, `licenses/<modelId>/<revision>/`
   objects in R2, store listings). Keep the notices versioned with the
   model revision they belong to.
5. **User restrictions.** Flow down any use restrictions the terms impose
   on downstream users into the app's terms/acceptable-use text and, where
   required, into in-app acceptance before download. The download consent
   screen is the natural enforcement point; record acceptance with the
   model installation metadata (no PHI).
6. **No token in the binary.** No Hugging Face or other access token,
   API key, or credential may be embedded in the app binary, the manifest,
   chunk URLs, or Git. Model access during development uses individually
   issued credentials in the secret manager only; end users never receive
   a shared secret.
7. **No implied endorsement / trademark care.** Do not present Google or
   MedGemma branding in a way that implies endorsement, certification, or
   regulatory clearance. Store listings and marketing need the same legal
   pass as the app.
8. **Legal and regulatory review prerequisite.** Qualified legal review of
   the license position, intended use, and launch-jurisdiction medical /
   data-protection requirements (starting with Egypt; FDA/HIPAA/EU rules
   only where relevant) is a prerequisite to public release (PRD
   sections 1 and 8). Clinician verification of users does not by itself
   establish regulatory authorization, and neither does license
   acceptance.
9. **Change monitoring.** Assign an owner to watch for HAI-DEF terms or
   policy changes and model-card updates. A terms change that withdraws
   or narrows redistribution triggers the revocation runbook in
   `../README.md`.

## What clears the gate

A recorded decision containing: the terms/policy versions reviewed, the
redistribution model approved (hosted vs user-obtained vs not shipped),
required notices and user restrictions as implemented, launch
jurisdictions covered, reviewer names (legal + product + clinical), and
date. Until that record exists, the registry stays placeholder-only and
`validate-manifest.mjs --strict` must keep failing on the example manifest.
