# medora-secure-vault

Encrypted local file vault for Medora AI (PRD §5). Offline only; no network,
no cloud fallback, no PHI in logs/errors/file names.

## What it provides

- **Per-vault keys**: guest and clinician (and each clinician patient scope, if
  the app chooses) get separate vaults. Each vault owns two independent random
  256-bit keys generated on device: a *file key* for AES-GCM containers and a
  *database key* for SQLCipher. Keys are wrapped by the platform key store and
  never stored raw; file keys never cross the JS bridge.
- **File encryption**: AES-256-GCM, chunked streaming (1 MiB chunks), unique
  nonces, AAD binding vault + chunk position + final flag. See format below.
- **Biometric unlock**: iOS LocalAuthentication + Secure Enclave/Keychain
  access control (`.biometryCurrentSet`); Android BiometricPrompt with a
  CryptoObject bound to a Keystore key (`AUTH_BIOMETRIC_STRONG`,
  invalidated on enrollment change, StrongBox when available).
- **Backup exclusion**: iOS `isExcludedFromBackup` + Data Protection
  `complete`; Android vault directory under `noBackupFilesDir`.
- **Secure delete**: overwrite (zeros, then random) + rename + unlink.

## Container format (MDVAULT1)

Byte-exact spec lives in `src/format.ts` (pure TS, unit-tested); Swift and
Kotlin mirror it. Summary: 64-byte header (magic `MDVAULT1`, version,
chunkSize, random 12-byte baseNonce, plaintextLength, chunkCount,
SHA-256(vaultId) prefix as vault binding, reserved zeros), then per chunk:
u32 BE ciphertext length, ciphertext, 16-byte GCM tag. Chunk nonce =
baseNonce with last 8 bytes XOR chunkIndex (u64 BE). Chunk AAD =
header ‖ UTF-8(vaultId) ‖ chunkIndex u64 BE ‖ finalFlag. Empty files are one
zero-length final chunk so authentication still runs. Decryption streams to a
temp file and renames only after the final tag verifies; partial plaintext
never lands at the destination.

## Key lifecycle & loss behaviour (read before enabling biometric binding)

1. `ensureVault(vaultId, { requireBiometric })` creates wrapped keys. On
   Android with biometrics required this prompts once (the wrapping key is
   per-use authenticated, including for the initial wrap).
2. `unlockVault` prompts and unwraps into native memory only.
   `lockVault` zeroises. Process death also locks. Crypto calls on a locked
   biometric vault fail with `vault_locked` — prompts never appear
   mid-operation.
3. **Enrollment change = key loss.** Adding/removing a face or fingerprint
   invalidates the wrapping key by design. `unlockVault` then returns
   `enrollment_changed` and `getKeyState` reports `invalidated`. There is no
   recovery path in this module: the app must warn the user before enabling
   biometric binding and offer an explicit encrypted export/recovery flow
   (PRD §5) if recovery is a product requirement. Do not add a silent
   passcode fallback — that would defeat the binding.
4. `destroyVault` deletes wrapped keys + wrapping key. Containers become
   permanently unreadable (crypto-shredding). Delete container files first for
   full erasure.
5. Uninstall removes sandbox files and Keychain/Keystore entries
   (ThisDeviceOnly / app-scoped aliases); reinstall starts with no vault.
6. `revealDatabaseKeyForSqlCipher` is the single raw-key bridge crossing,
   biometric-gated, because expo-sqlite needs the key for `PRAGMA key`.
   Callers must not log, persist, or retain it.

## App integration requirements (outside this module)

- Android manifest/config plugin: `android:allowBackup="false"` or
  `dataExtractionRules` + `fullBackupContent` excluding `medora-vaults/` and
  `medora-vault-keys/` (defence in depth on top of `noBackupFilesDir`), and
  `android:usesCleartextTraffic="false"`.
- iOS: no extra entitlement; Face ID usage description
  (`NSFaceIDUsageDescription`) must be set by the app config.
- Store containers only under `getVaultDirectory(vaultId)`; name files by
  opaque document UUID, never by title/patient.
- Plaintext previews from `decryptFile` are backup-excluded and
  protection-complete, but the app must `secureDelete` them after use and
  never hand them to share sheets/caches without explicit user confirmation.
- Records never go in SecureStore; SQLCipher DB files should also live in the
  vault directory.

## Threat notes

- Protects against: device backup extraction, other apps, offline filesystem
  reads, container tampering/splicing/reordering/truncation, cross-vault
  confusion, biometric enrollment substitution.
- Does not protect against: a compromised unlocked device, malicious app
  code, shoulder-surfed biometrics, or JS-layer retention of the SQLCipher
  key. Encryption at rest is not endpoint security (PRD §5).
- Secure delete on flash/APFS/FBE is best-effort; crypto-shredding via
  `destroyVault` is the erasure guarantee.
- Error messages are fixed strings with typed codes; paths and contents are
  never included, so errors are safe to log.

## Verification limits

No Xcode/Android SDK in the authoring environment: Swift/Kotlin are
compilable-in-principle against documented Expo Modules, CryptoKit, Security,
LocalAuthentication, JCA, Android Keystore and BiometricPrompt APIs, with
vendor error types isolated in `vaultError(...)` adapters. TS format logic is
unit-tested (`node --test src/__tests__/*.test.ts`). Required before release:
real-device tests for SE availability, enrollment-change invalidation,
lockout, backup exclusion (iCloud/Google backup restore), and
encrypt/decrypt round-trips at 0 B / 1 MiB±1 / multi-chunk sizes on both
platforms, plus cross-platform container compatibility vectors.
