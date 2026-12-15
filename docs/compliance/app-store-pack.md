# App Store submission pack (Apple)

> Status: **preparation draft** — re-check current App Store Review Guidelines at
> submission (PRD ref [13]: https://developer.apple.com/app-store/review/guidelines/).
> Nothing here guarantees approval. Runbook: [store-submission.md](../runbooks/store-submission.md).

## Medical review evidence to prepare

- Intended-use statement + exclusions ([safety case](../clinical-safety/safety-case.md)),
  in-app disclaimer placement screenshots (synthetic data only)
- Explanation of on-device inference (MedGemma 2 E4B via LiteRT-LM), no cloud
  fallback, OCR confirmation gate, deterministic red flags, abstention behavior
- Clinical evaluation summary for the submitted model/policy/reference versions
  [TO PRODUCE — do not submit claims without evidence]
- HAI-DEF license compliance summary ([checklist](hai-def-license-checklist.md))
- Professional verification flow description; statement that verification ≠ regulatory authorization

## Privacy labels (draft — must match shipped build exactly)

| Data type | Collected? (P0 draft) | Linked to identity | Tracking | Notes |
|---|---|---|---|---|
| Health & fitness (records, documents) | No — local only, not transmitted | — | No | Re-verify: no analytics/crash PHI, no sync in P0 |
| Contact info (account email via OIDC) | Only if account created | Yes | No | Guest mode collects none |
| Identifiers (user ID) | Only if account created | Yes | No | OIDC subject |
| Diagnostics (crash) | [TO CONFIRM vendor/settings] | [confirm] | No | Must scrub PHI; or declare none if disabled |
| Usage data | [TO CONFIRM — default: none] | — | No | No health-data ads, no tracking |

If any row changes (sync, analytics, support SDK), update labels, privacy policy, and
this pack **before** submission. Account deletion must be available in-app.

## Permission strings (EN final-review draft; AR draft — gated)

Arabic strings are **drafts pending native/clinical review and the Arabic evaluation
gate**; do not ship Arabic UI on the strength of these strings alone.

| Permission | English (draft) | Arabic (draft, gated) |
|---|---|---|
| Camera | "Scan a medical report so Medora can extract values for you to confirm. Images stay on your device." | «امسح تقريرًا طبيًا ليستخرج ميدورا القيم لتأكيدها بنفسك. تبقى الصور على جهازك.» |
| Photo library | "Choose a report image to import. It is stored only in Medora's encrypted vault on your device." | «اختر صورة تقرير لاستيرادها. تُحفظ فقط في خزنة ميدورا المشفرة على جهازك.» |
| Microphone | "Record a voice note or question. Audio is processed on your device." | «سجّل ملاحظة صوتية أو سؤالًا. تتم معالجة الصوت على جهازك.» |
| Face ID | "Unlock your encrypted Medora vault." | «افتح خزنة ميدورا المشفرة.» |
| Notifications (P1) | "Generic reminders only — never medical details." | «تذكيرات عامة فقط — دون أي تفاصيل طبية أبدًا.» |

## Model size consent

Before download: model name/revision, exact size (~4.69 GB), storage required
(including update headroom), Wi-Fi recommendation, license notice, "works offline
after download; app remains usable without it on unsupported/low-storage devices,"
cancel/resume behavior. Screenshot this flow for review.

## Demo accounts (per role) + review notes draft

Provide: guest flow (no account), patient account [if offered], verified clinician
demo, admin access only if Apple requires it [decide — prefer reviewer-safe scope].
Demo data synthetic only; credentials via App Store Connect review fields, never in Git.

Review notes draft: "Medora AI runs its medical-information model entirely on
device; no health data is sent to servers in this version. Use guest mode for
patient features, or the clinician demo account for the doctor workspace. The
optional ~4.69 GB model download is consented in-app; core records features work
without it. To test offline behavior, enable Airplane Mode after setup. The app
explains existing reports after user confirmation of extracted values; it does not
diagnose or prescribe. Account deletion: Settings → Account → Delete account
[confirm exact path in build]."
