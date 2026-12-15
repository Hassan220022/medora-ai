# Google Play submission pack

> Status: **preparation draft** — re-check current Play health-app requirements at
> submission (PRD ref [14]:
> https://support.google.com/googleplay/android-developer/answer/14738291).
> Runbook: [store-submission.md](../runbooks/store-submission.md).

## Health apps declaration

- [ ] Declare health features accurately for the shipped scope: medical-information/
      documentation, on-device AI explanation of existing reports, clinician drafts
- [ ] Confirm whether any feature triggers medical-device documentation duties in
      target countries; prepare regulatory evidence or intended-use rationale with
      counsel ([Egypt checklist](egypt-review-checklist.md) if Egypt is in scope)
- [ ] Privacy policy URL live (final counsel-approved version, not the draft);
      in-app account deletion + web deletion path if Play requires it at submission

## Data Safety table (draft — must match shipped build exactly)

| Data | Collected / shared (P0 draft) | Purpose | Optional? |
|---|---|---|---|
| Health info (records/documents) | Not collected — local only | — | — |
| Personal info (email, user ID) | Collected only with account; not shared for ads | Account, professional verification | Yes (guest mode) |
| App activity / diagnostics | [TO CONFIRM — default none; scrub PHI if enabled] | Stability | [confirm] |
| Files/photos/audio | Processed on device; not collected | Import/OCR/voice features | Yes, per permission |

Encryption in transit for connected features; deletion mechanism declared; no data
sold; no health-data advertising. Update before submission if sync/analytics ship.

## Technical requirements checklist

- [ ] Target API level + 64-bit/ABI requirements current at submission [verify, don't rely on this doc]
- [ ] Android 13+ proposed floor vs runtime/store minimums — stricter wins; device
      allowlist/gating tested on Pixel, Samsung flagship, alternative chipset,
      midrange, tablet (PRD §8)
- [ ] Large-download behavior: consented ~4.69 GB chunked download, WorkManager/
      foreground-transfer compliance, Wi-Fi preference, resume/cancel, storage checks
- [ ] Backup/data-extraction rules exclude keys + medical files; verify on device
- [ ] Permissions minimal and justified (camera, photos, microphone, notifications P1)

## Test account + reviewer access

Guest flow without account; verified clinician test account; synthetic demo data;
instructions for offline (airplane-mode) testing, model-download consent, OCR
confirmation, and account deletion path. Credentials via Play Console only, never Git.

## Medical-device documentation

[TO DETERMINE with counsel per target country.] If the app is not a medical device
in a market, keep the intended-use rationale on file; if it is, do not launch there
until registration/approval evidence exists. Store claims, screenshots, and
descriptions must match the approved intended use — no diagnosis/prescribing claims.
