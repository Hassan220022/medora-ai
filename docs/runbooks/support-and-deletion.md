# Runbook: support & deletion

> Owners: support lead, privacy (deletion verification), clinical owner (safety
> reports). Channels/addresses: [TO PUBLISH — do not invent]. Related:
> [privacy policy draft](../privacy/privacy-policy-draft.md),
> [incident response](incident-response.md).

## Support principles

- Never ask users to send medical records, exports, passphrases, or vault files by
  email/chat. Ask for: app/model/policy versions, device model/OS, steps, error code
  (typed codes, e.g. `low_storage`, `integrity_failure`) — no PHI.
- Safety reports (wrong medical content, emergency concern) → clinical-owner triage
  same day; advise urgent care where appropriate; log as incident if S2+.
- Be honest about limits: unsupported device, no cloud fallback, local-only data
  unrecoverable without export, offline revocation delay.

## Common cases

| Case | Response path |
|---|---|
| Model download fails / storage | Check free space (model ~4.69 GB; update needs ~10 GB + overhead), Wi-Fi preference, resume behavior, typed error code |
| Device unsupported for AI | Explain gating, confirm non-AI features work, no compatibility promises |
| OCR value wrong | Show confirmation/edit flow; explain explanation uses confirmed values only; log template issue synthetically |
| Locked out / lost device | Local data unrecoverable without export; account recovery via OIDC provider flow; revoke sessions if compromise suspected |
| Clinician verification pending/rejected | Status + reason category from admin queue; appeal path [TO DEFINE]; no PHI in ticket |

## Deletion procedures

1. **Local data (in-app):** Settings → Delete local data; explicit confirmation
   naming what is removed (vault, files, conversations); model removal offered
   separately; verify vault files gone in QA test. Uninstall behavior per OS.
2. **Account deletion (in-app + `DELETE /account`):** authenticate, confirm,
   delete/anonymize account + verification metadata per retention schedule [periods
   TO CONFIRM with counsel], revoke tokens, record deletion request/audit event
   without PHI, confirm completion to the user with what was and was not deleted
   (exports and clinician-held copies are outside our control).
3. **Support-assisted deletion:** verify identity proportionately, never via PHI
   questions; complete within [TO CONFIRM — legal deadline per launch country];
   escalate to privacy lead if legal hold/conflict.
4. **Verification:** periodic audit that deletion jobs ran (counts, not content);
   test deletion on staging with synthetic accounts each release.

## Records

Ticket categories, deletion counts, and safety-report counts feed the safety case
review. Retention of support messages: [TO CONFIRM with counsel].
