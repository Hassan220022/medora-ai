# Runbook: backup & restore

> Owner: mobile engineering; privacy/security approves export format. P0 truth:
> records are local-only, so **export is the backup** — there is no server copy to
> restore from. Say this in onboarding, settings, and support macros.

## What is backed up where

| Item | Device backup (iCloud/Google) | Encrypted export (user-initiated) | Server |
|---|---|---|---|
| Records/documents/notes | **Excluded** by design | Yes, user-reviewed | No (P0) |
| Vault keys | **Excluded** | Wrapped in export per format spec [TO FINALIZE] | No |
| Model weights (~4.69 GB) | Excluded | No — re-download signed chunks | R2 distribution copy |
| Account/verification metadata | N/A | Account export [TO CONFIRM scope] | Neon backups [retention TO CONFIRM] |

## Export procedure (user-facing behavior to implement/test)

1. Settings → Export; explain what is included, that the file contains health data,
   and that anyone with the file + passphrase can read it.
2. User sets/confirm export passphrase [format: authenticated encryption, vetted
   KDF — parameters TO APPROVE]; app writes export to a user-chosen destination via
   share sheet after explicit confirmation; temporary files cleaned up.
3. Verify export integrity (hash) before reporting success; show date/size/record counts.

## Restore procedure

1. Fresh install → Restore from export; verify format/version, decrypt with
   passphrase, integrity-check, migrate schema transactionally if older.
2. Wrong passphrase/corrupt file → clear error, no partial import, existing vault untouched.
3. Re-download model/reference packs separately (consented, signed); restored records
   work in non-AI mode before the model arrives.
4. Test matrix: same-device, new-device, older-schema export, interrupted restore,
   low storage, biometric enrollment change, uninstall/reinstall.

## Server metadata backup (connected features)

Neon point-in-time/backup settings per actual plan [TO CONFIRM]; separate
dev/staging/prod; synthetic data in non-prod; no prod snapshots in development;
restore drill on staging before launch and periodically. R2 model chunks are
reproducible from the frozen artifact + manifest record — keep the release record
(hashes) backed up independently of the bucket.

## Support guidance

Lost device + no export = local data unrecoverable. Do not promise recovery, do not
ask for passphrases, and do not accept export files over email/chat. See
[support-and-deletion.md](support-and-deletion.md).
