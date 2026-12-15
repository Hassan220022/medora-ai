# Privacy Policy — Medora AI (working name)

> ## ⚠️ DRAFT — PENDING LEGAL REVIEW. DO NOT PUBLISH.
> This draft describes the **proposed P0 design** in [PRD_v2.md](../PRD_v2.md). It is
> not legal advice, has not been reviewed by counsel, and must not be linked from the
> app or store listings until qualified legal/regulatory review (including Egypt —
> see [egypt-review-checklist.md](../compliance/egypt-review-checklist.md)), the launch
> country, entity details, and contact addresses are finalized. Bracketed items are
> open decisions, not facts.

**Draft version:** 0.1 · **Last updated:** [TO CONFIRM] · **Controller:** [legal entity, address — TO CONFIRM]

## 1. What Medora AI is

An offline-first app that helps adult patients understand existing medical reports in
plain language, organize documents, and prepare for clinician visits, and helps
verified clinicians summarize sources and draft documentation for their own review.
It does not diagnose, prescribe, or replace a qualified clinician, and it is not an
emergency service. See [terms draft](terms-draft.md).

## 2. Local-first design (P0)

- **Guest/local mode needs no account.** Your records, documents, confirmed lab
  values, notes, and conversations are stored **only on your device** in an encrypted
  vault (SQLCipher + encrypted files, keys in the device key store).
- **AI runs on your device.** Prompts and report content are not sent to a server for
  inference, and there is no silent cloud fallback
  ([ADR-0004](../adr/0004-no-cloud-fallback.md)).
- Because local data stays on your device, **we cannot recover it** if the device is
  lost or the vault key is lost, unless you made an encrypted export. The app will
  tell you this before you rely on local-only storage.

## 3. What leaves your device, and only with your action

| Action you choose | What is sent | To whom |
|---|---|---|
| Download the AI model / reference packs | Download request (no health data; no sensitive data in URLs/keys) | Cloudflare R2 distribution |
| Create/sign in to an account (clinician/admin; optional patient features if offered) | Account identifiers from the identity provider, professional verification metadata | [OIDC provider TO CONFIRM], our API + Neon PostgreSQL [region TO CONFIRM] |
| Export/share a summary or document | Exactly the file you reviewed and approved | The destination you pick in the share sheet |
| Contact support | What you write; do not send medical records unless we provide a secure channel and ask | [support address TO CONFIRM] |

Network features are **opt-in**. Core local features work in airplane mode after the
model/reference assets are installed. If a future version offers sync or sharing,
this policy, consent flow, and store privacy labels will be updated **before** it is
enabled for you.

## 4. What we never do

- No advertising based on health data; no sale of health data. [Counsel to confirm
  wording for launch jurisdictions.]
- No PHI in logs, crash reports, analytics, URLs, or push notification content.
- No uploading your records to the model-download storage.
- No using your local records to train models. [Counsel/product to confirm any future
  evaluation use is separately consented and de-identified.]

## 5. Permissions

Camera/photo/document access is used only to import documents you select; microphone
only for voice features you start; notifications (if offered) carry generic text
only. Exact permission strings are listed in the
[App Store pack](../compliance/app-store-pack.md) and
[Google Play pack](../compliance/google-play-pack.md) and must match the shipped app.

## 6. Export and deletion

- **Export:** you can export your local records/summaries in the app and review the
  file before sharing. Exports you send elsewhere are outside our control.
- **Delete local data:** in-app delete removes the vault and files from the device
  [exact behavior/confirmation steps TO CONFIRM in build]; uninstalling also removes
  app data subject to OS behavior. Model files can be removed separately.
- **Delete account:** if you have an account, in-app account deletion (and
  `DELETE /account`) removes account/verification metadata per the retention schedule
  below, subject to legal holds. Account deletion does not delete data already
  exported or held by your clinician. See
  [support-and-deletion runbook](../runbooks/support-and-deletion.md).

## 7. Retention [ALL PERIODS TO CONFIRM WITH COUNSEL]

Account/verification metadata: [period]. Audit events: [period]. Support messages:
[period]. Backups of server metadata: [period]. Local data: until you delete it.

## 8. Security

Encryption at rest on device, TLS in transit for connected features, least-privilege
server access, signed model/reference downloads. No system is perfectly secure;
encryption does not protect an unlocked, compromised device. See the
[threat model](threat-model.md) (internal).

## 9. Children, emergencies, and limits

Intended for adults [age threshold TO CONFIRM]. Not for emergencies — contact local
emergency services. Medication information comes from vetted references and is
educational only.

## 10. Your rights and contact

Depending on your country you may have rights of access, correction, deletion,
restriction, and complaint to a regulator. Contact: [privacy contact TO CONFIRM].
Egypt-specific rights/notices: [TO BE COMPLETED after Egypt review]. Changes to this
policy will be versioned and, for material changes, notified in-app before they apply
to connected features.
