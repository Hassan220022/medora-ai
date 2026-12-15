# ADR-0003: SQLCipher local vault with platform-wrapped keys

- **Status:** Proposed — linkage and upgrade paths must be build-tested
- **Date:** 2026-12-15 (per PRD v2.0)
- **Deciders:** Mobile engineering, privacy/security

## Context

P0 patient records live only on the device, so local encryption is the primary
confidentiality control. `expo-sqlite` supports SQLCipher via
`['expo-sqlite', { useSQLCipher: true }]`; on builds using precompiled modules the
flag must be verified to take effect (rebuild from source when required). SecureStore
is for small secrets, not records. Encryption at rest does not replace endpoint
security.

## Decision

- **SQLCipher per user/vault** (separate guest and clinician vaults), random 256-bit
  keys held/wrapped by the platform key store (iOS Keychain / Android Keystore),
  biometric unlock via `expo-local-authentication`. Records never in SecureStore.
- **Encrypted file vault** for documents/pages: authenticated encryption (AES-GCM via
  native crypto, unique nonces, vetted streaming/chunk format). No unencrypted
  thumbnails/caches; clean temporary previews and exports.
- **Backup exclusion:** iOS backup exclusion + Data Protection; Android
  backup/data-extraction rules exclude keys and medical files. Model weights also
  excluded from backups.
- **Lifecycle tested:** key loss, biometric enrollment changes, uninstall/reinstall,
  deletion, migration transaction + integrity check before upgrade, all upgrade paths.
- Explicit encrypted export/recovery option; communicate plainly that local-only data
  cannot be recovered if the device is lost without an export
  ([backup-restore runbook](../runbooks/backup-restore.md)).

## Consequences

- Positive: records are encrypted at rest with per-vault isolation supporting
  per-patient authorization/retrieval scope; FTS5 lexical retrieval can run inside the
  vault when build-tested.
- Negative: key management is unforgiving — lost key = lost data by design; SQLCipher
  linkage must be proven (not standard unencrypted SQLite) on every build profile;
  performance/migration testing on real devices is mandatory.
- Drizzle ORM (Expo SQLite adapter) or explicit SQL repositories — either is
  acceptable if migrations and integrity checks are transactional and tested.
- Revisit trigger: SQLCipher build/linkage failure, FTS5 incompatibility, or a future
  approved sync design (which would need its own ADR; sync is P1).

Refs: PRD §§3, 5, 7, 10 [4][16]; [threat model](../privacy/threat-model.md).
