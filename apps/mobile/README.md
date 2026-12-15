# Medora AI — Mobile (`@medora/mobile`)

Expo SDK 58 / React Native 0.88 / React 19.3 app for Medora AI.
Source of truth: `../../docs/PRD_v2.md`. Rules: `../../AGENTS.md`.
Internal service contracts: `src/shared/INTERFACES.md`.

**Offline-first, local by default.** Patient records live in an encrypted
SQLCipher vault on the device. There is no silent cloud inference fallback,
no autonomous diagnosis/prescribing, and OCR values require user
confirmation before any explanation. English first; Arabic strings ship
gated behind a clinical-language evaluation flag (see i18n below).

## Setup

Requirements: Node ≥ 22.13, pnpm 10 (workspace root has the single
lockfile), Xcode + a physical iPhone for iOS native work, Android
Studio/SDK + a physical Android device for Android native work.

```sh
# from the repo root
pnpm install

# Pin Expo-matched dependency versions for SDK 58.
# package.json carries plausible SDK-58-compatible ~ ranges written before
# install; this command is the source of truth for exact patches:
cd apps/mobile
npx expo install --fix
npx expo-doctor
```

### Development build required — Expo Go will not work

This app uses native modules (SQLCipher via `expo-sqlite`
`useSQLCipher: true`, the MedGemma native bridge in `modules/`, secure
vault, document processing). **Expo Go cannot run it.** Build a custom
development client:

```sh
npx expo prebuild            # generates ios/ + android/ (gitignored, CNG)
npx expo run:ios --device    # physical device; simulator proves nothing
npx expo run:android --device
pnpm start                   # expo start --dev-client
```

Or via EAS (profiles in `eas.json`): `eas build --profile development`.
Variants use distinct bundle IDs — `win.dingly.medora.dev` /
`.preview` / `win.dingly.medora` (production) — selected by `APP_VARIANT`.

Web (`pnpm web`) is a preview surface only: no SQLCipher vault, no native
engine, memory-only auth tokens. Never present web/simulator behavior as
real-device MedGemma performance or clinical validation.

## Configuration (public env only — never secrets)

| Variable | Purpose |
| --- | --- |
| `EXPO_PUBLIC_API_URL` | Optional backend base URL. Unset = local-only guest mode; API calls fail closed with `ApiError` code `offline`. |
| `EXPO_PUBLIC_OIDC_ISSUER` | OIDC issuer for PKCE sign-in. Unset = guest mode. |
| `EXPO_PUBLIC_OIDC_CLIENT_ID` | OIDC public client ID (no client secret on mobile). |
| `EXPO_PUBLIC_OIDC_REDIRECT_URI` | Optional; defaults to `<scheme>://auth/callback`. |
| `EXPO_PUBLIC_OIDC_SCOPES` | Optional; defaults to `openid profile email offline_access`. |
| `APP_VARIANT` | `development` \| `preview` \| `production` (set by EAS profiles). |
| `EAS_PROJECT_ID` | EAS project ID after `eas init` (placeholder until then). |

## Architecture

```
app/                  Expo Router routes (onboarding | patient | doctor | shared)
src/ui, src/theme     Design system components + theme (Manrope, tokens)
src/features          Screen feature logic/hooks
src/state/store.ts    zustand app state; persists ONLY non-PHI prefs
                      (small JSON in SecureStore; memory-only on web)
src/i18n/             i18next + react-i18next; en + ar core resources
src/api/              Optional backend client, OIDC PKCE auth, outbox sync
src/db/               SQLCipher database + repositories (encrypted vault)
src/security/         Vault keys (platform key store), file vault, SHA-256
src/ai/               Native engine bridge client, AI service (red-flag
                      first, role gate, Zod-validated output, abstention),
                      document pipeline, retrieval
modules/              Native Expo modules (MedGemma/LiteRT-LM, vault, OCR)
plugins/              Native config plugins (backup exclusion, etc.)
../../packages/       @medora/contracts | medical-policy | prompts |
                      design-system (shared, do not fork locally)
```

Key behaviors in this partition (`src/state`, `src/i18n`, `src/api`,
config, tests):

- **State**: role/profile/patient-scope/engine/lock state is memory-only.
  Only locale, theme, onboarded, localOnly, demoMode, arabicEnabled are
  persisted. Records never go in SecureStore.
- **i18n**: `initI18n()`, `setLocale()`, `ARABIC_EVALUATION_GATE = false`.
  While gated, `setLocale("ar")` warns and no-ops; Arabic + RTL enable
  only after clinical language/OCR evaluation passes (RTL also needs an
  app restart — `I18nManager.forceRTL` applies on reload).
- **API client**: PRD API v1 endpoints, request IDs, idempotency keys on
  mutations, timeouts, `ApiError` codes
  `offline | unauthorized | server | validation`, Zod validation of
  model-manifest / professional-status / consent / sync responses.
  No PHI in URLs or logs (the client logs nothing).
- **Auth**: authorization-code + PKCE via issuer discovery, tokens in
  SecureStore, refresh-token rotation, best-effort revocation on sign-out.
  Unconfigured = honest guest mode; no fake session.
- **Sync**: outbox flush with consent re-check, local-only guard (P0
  default never uploads), exponential backoff helper, conflicts stay
  queued for explicit resolution (no last-write-wins).

## Tests

```sh
pnpm test        # jest + jest-expo, pure-logic unit tests in src/__tests__
pnpm typecheck   # tsc --noEmit (strict)
pnpm lint        # expo lint (needs ESLint config from repo tooling)
```

Tests cover deterministic range flags, structured-AI-output validation,
red-flag/unsafe-request/role policy, lab-text parsing + magic-byte MIME
detection, SHA-256 vectors, store setters + prefs persistence, the Arabic
gate, and API/auth/sync offline guards. Expo native modules are mocked in
`src/__tests__/setup.ts`.

## Honest verification status

- Written against `INTERFACES.md` + PRD §§2/3/6/7/8. **Dependencies were
  not installed in the authoring environment**, so tests/typecheck have
  not been executed yet; run `pnpm install`, `npx expo install --fix`,
  `pnpm test`, and `pnpm typecheck` and fix any version drift first.
- No device, simulator, or store build has been run for this partition.
  SQLCipher linkage, biometric unlock, backup exclusion, model download,
  and on-device inference performance are **unverified** until checked on
  physical iOS + Android devices (PRD §8 device matrix).
- Known placeholders: EAS project ID + submit credentials in `eas.json`,
  app icon/splash assets (not yet added; `app.config.ts` omits them so
  prebuild does not break), OIDC provider selection, API base URL.
- Backup exclusion: Android `allowBackup: false` is set; iOS/Android
  vault-directory backup exclusion still needs the Team B config plugin
  in `plugins/` plus a real backup/restore test before any store build.
