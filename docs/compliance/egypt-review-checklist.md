# Egypt review checklist — for qualified counsel

> ## NOT LEGAL ADVICE
> This is an issue-spotting checklist for Egyptian counsel / regulatory advisors,
> based on the proposed P0 design in [PRD_v2.md](../PRD_v2.md). It does not state
> Egyptian law, and no item here is a conclusion. Launch country itself is still an
> open decision ([decisions log](../cost/cost-model.md#prd-9-decisions-log)); if Egypt
> is a launch market, counsel must confirm current law, regulators, and licensing
> before any public release or real patient data.

## A. Data protection (Egypt PDPL and related rules — counsel to confirm current text)

- [ ] Controller/processor roles for: local-only patient data, account/verification
      metadata on Neon/API, R2 model distribution, OIDC provider, crash/support tools
- [ ] Lawful basis + consent requirements for health data; consent records
      (`consent_events`/`consent_grants`) sufficiency; withdrawal mechanics
- [ ] Cross-border transfer: hosting regions for Neon/R2/API/OIDC, transfer
      conditions/approvals, data-residency expectations for health data
- [ ] Data-subject rights: access, correction, deletion, objection — deadlines,
      identity verification, Arabic-language notices
- [ ] Breach notification duties/timelines; DPO/registration/licensing duties for
      health-data processing; record-keeping
- [ ] Children's data / age threshold; family/shared-device implications
- [ ] Marketing rules: no health-data advertising (product rule) vs local advertising law

## B. Medical practice / health regulation

- [ ] Intended-use classification: medical device / SaMD / health-information service
      under Egyptian rules; registration or approval pathway, if any
- [ ] Whether patient-facing report explanation and clinician documentation drafts
      constitute practicing medicine / telemedicine; clinician licensing verification
      source (authoritative register) and re-verification cadence
- [ ] Emergency guidance: correct local emergency numbers, Arabic wording, liability
      for red-flag false negatives/positives
- [ ] Medication information: approved reference sources, Arabic drug information
      rules, pharmacy/prescribing boundaries
- [ ] Record-keeping: clinician note approval/export, retention, medico-legal status
      of AI drafts; patient consent for clinician workspace records
- [ ] Advertising/claims: permitted health claims in Arabic/English store listings

## C. Consumer, e-commerce, and platform

- [ ] Consumer-protection disclosures, pricing/subscription rules if paid features launch
- [ ] Arabic language requirements for terms/privacy/consent; enforceability of English-only terms
- [ ] Electronic signature/approval validity for clinician sign-off, if relied upon
- [ ] Tax/invoicing and entity requirements for operating/selling in Egypt [entity TO CONFIRM]

## D. Questions for counsel (bring answers back into docs)

1. Is the P0 local-only architecture outside any health-data hosting approval, and
   what changes if P1 sync/sharing is added?
2. What exactly may the app claim in Egypt (intended use, store metadata, onboarding)?
3. Which regulator(s) must be notified/approve before beta with real users, even free?
4. Required Arabic notices/consents and emergency wording?
5. Retention periods for account, verification, audit, support, and deletion records?
6. Cross-border transfer mechanism for each vendor/region in the final stack?
7. Incident/breach notification clocks and templates?
8. Clinician verification evidence standard and liability allocation in clinician terms?

## E. Evidence to prepare for counsel

PRD, [safety case](../clinical-safety/safety-case.md),
[threat model](../privacy/threat-model.md), data-flow diagram, vendor list with
regions/plans, draft privacy/terms, evaluation plan, HAI-DEF summary
([checklist](hai-def-license-checklist.md)). Record counsel's conclusions as dated
decisions; update drafts and this checklist — do not treat unchecked boxes as approval.
