# Medora AI — Mobile Onboarding UI Map

This documents the root shell (`app/_layout.tsx`, `app/index.tsx`) and every screen in `apps/mobile/app/(onboarding)/` so an agent can edit any of them blind: exact routes, layout trees with the real strings from source, components, data/state, actions, and edit anchors. All copy goes through `t("<key>", "<English fallback>")` (react-i18next) — the quoted strings below are the English fallbacks in source; to change copy, edit the fallback **and** the matching key in the locale resources. Every onboarding screen renders inside the shared `Screen` component (`apps/mobile/src/ui/components.tsx`): a scrollable column (`paddingHorizontal: spacing[200]`, `paddingTop: spacing[200]`, `paddingBottom: spacing[600]`, `gap: spacing[200]`) with `title` in `textStyles.heading5` and `subtitle` in `textStyles.body6` / `theme.textMuted`, on `theme.background`. Body text inside cards is almost always `textStyles.body6` + `fontFamily: "Manrope_400Regular"`; card headings use `textStyles.title2`/`title3` + `"Manrope_600SemiBold"`. The medical disclaimer footer is global (root layout, see below) — never re-add a per-page disclaimer.

Canonical flow: `welcome → language → role → privacy → capability → model-download → local-only → sign-in → verification-status` (guest shortcut: `welcome → role`; capability/model skips jump to `local-only`; sign-in skip exits onboarding entirely).

| Page | File | Route | Exits to |
|---|---|---|---|
| Root layout / lock screen | `apps/mobile/app/_layout.tsx` | — (wraps all) | — |
| Entry redirect | `apps/mobile/app/index.tsx` | `/` | `/(onboarding)/welcome`, `/(patient)`, `/(doctor)` |
| Onboarding layout | `apps/mobile/app/(onboarding)/_layout.tsx` | — (wraps group) | — |
| Welcome | `apps/mobile/app/(onboarding)/welcome.tsx` | `/(onboarding)/welcome` | `language`, `role` (guest) |
| Language | `apps/mobile/app/(onboarding)/language.tsx` | `/(onboarding)/language` | `role` |
| Role | `apps/mobile/app/(onboarding)/role.tsx` | `/(onboarding)/role` | `privacy` |
| Privacy | `apps/mobile/app/(onboarding)/privacy.tsx` | `/(onboarding)/privacy` | `capability` |
| Capability | `apps/mobile/app/(onboarding)/capability.tsx` | `/(onboarding)/capability` | `model-download`, `local-only` (skip) |
| Model download | `apps/mobile/app/(onboarding)/model-download.tsx` | `/(onboarding)/model-download` | `local-only` (all exits) |
| Local-only | `apps/mobile/app/(onboarding)/local-only.tsx` | `/(onboarding)/local-only` | `sign-in` |
| Sign-in | `apps/mobile/app/(onboarding)/sign-in.tsx` | `/(onboarding)/sign-in` | `verification-status`, `/(patient)` / `/(doctor)` (skip) |
| Verification status | `apps/mobile/app/(onboarding)/verification-status.tsx` | `/(onboarding)/verification-status` | `/(doctor)` (verified), `/(patient)` |

Shared components referenced below (all from `apps/mobile/src/ui/components.tsx`): `Screen {title?, subtitle?, children, scroll?, headerRight?, style?}`, `Card {children, onPress?, accessibilityLabel?, style?}` (pressable only when `onPress` set), `Button {label, onPress?, variant?: "primary"|"secondary"|"ghost"|"danger", disabled?, loading?, accessibilityLabel?, style?}`, `Badge {label, tone?: "neutral"|"success"|"warning"|"danger"|"accent"}`, `ListRow {title, subtitle?, meta?, onPress?, right?, accessibilityLabel?}` (shows `›` chevron when pressable and no `right`), `TextField {label, value, onChangeText, placeholder?, error?, helper?, multiline?, secureTextEntry?, keyboardType?, autoCapitalize?, editable?, accessibilityLabel?}` (`error` replaces `helper`), `SectionTitle {title, subtitle?, actionLabel?, onAction?}`, `ToggleRow {title, subtitle?, value, onValueChange, disabled?}`, `ProgressBar {value (0–1, clamped), label?}` (appends `— NN%` to label), `Skeleton {height?, width?, label?}`, `Disclaimer {compact?}` (renders `DISCLAIMER` from `@medora/medical-policy`). From `apps/mobile/src/features/common.tsx`: `LoadingRows {rows?}` (stack of `Skeleton height={64}`) and `DemoSeedButton` (dev/demo only). App state is read via `useApp()` (`src/features/hooks.ts`, normalized over `useAppStore`): fields `role, profileId, patientScopeId, locale, arabicEnabled, themePreference, engineState, modelId, onboarded, localOnly, professionalStatus, locked, demoMode, hydrated`, mutated only via `app.set({...})`.

---

### Root layout + lock screen — `apps/mobile/app/_layout.tsx`
- **Route:** none (root) · **Role/gate:** wraps every route; `LockGate` replaces the whole navigator when `app.locked` is true, for any role.
- **Purpose:** Providers (React Query, theme, fonts, i18n), per-role vault selection, biometric lock screen, global disclaimer footer.
- **Layout tree:**
  ```
  QueryClientProvider (retry: 1, staleTime: 30_000, refetchOnWindowFocus: false)
  └─ ThemeProvider
     ├─ [not ready] View (padding spacing[300], centered, a11y "Loading Medora")
     │   ├─ Skeleton height=36 width="60%"
     │   ├─ Skeleton height=20
     │   └─ Skeleton height=20 width="80%"
     └─ [ready] LockGate
         ├─ [locked] View (padding spacing[300], centered, gap spacing[200])
         │   ├─ Text header "Medora is locked" (heading5)
         │   ├─ Text body3 muted — one of:
         │   │   · demo fallback: "{vaultStatus.label}. {vaultStatus.message}"
         │   │   · no biometrics: "Biometrics are not available on this device. Unlock with your device passcode to open your local vault."
         │   │   · default: "Unlock with biometrics or your device passcode to open your local vault. Records never leave this device in local-only mode."
         │   ├─ [error] Text alert, theme.danger, body6
         │   ├─ Button "Unlock Medora" (loading=busy)
         │   └─ Disclaimer compact
         └─ [unlocked] RootNavigator: View flex:1
             ├─ View flex:1 > Stack (headerShown: false) — screens: index, (onboarding), (patient), (doctor), (shared)
             └─ View footer (paddingHorizontal spacing[200], paddingBottom spacing[100])
                 └─ Disclaimer compact   ← THE global disclaimer footer
  ```
- **Components used:** `Button`, `Disclaimer`, `Skeleton`.
- **Data & state:** `useApp()` (`locked`, `role`, `profileId`, `set`); `useTheme()`; local `busy`, `error`, `biometric: boolean | null`. On mount: `useAppStore.getState().hydrate()` then `initI18n()` (both failure-tolerant); `ready = i18nReady && (fontsLoaded || fontError)` — fonts (Manrope 400/500/600) never block. Effect on `[app.role, app.profileId]`: `keys.setActiveVaultId(...)` from `src/security/keys` — `admin[:profileId]` (profileId validated `/^[A-Za-z0-9-]{1,64}$/`) else `keys.vaultIdForRole(role, profileId)`; invalid id keeps previous vault. `vaultStatus = keys.getVaultServiceStatus?.()`; `demoFallback = vaultStatus?.mode === "non_production_fallback"`. When locked, probes `keys.isBiometricAvailable()`.
- **Actions:** "Unlock Medora" → `keys.unlockWithBiometrics()`; success → `app.set({ locked: false })`; failure → error text (demo-fallback variant: "Unlock was not completed. This build has no encrypted vault, so only synthetic demo data is available here."; normal: "Unlock was not completed. Your records stay encrypted and locked on this device."; throw: "Biometric unlock failed. Try again, or use your device passcode when prompted."). No navigation here.
- **Edit guide:** To change disclaimer copy, edit `DISCLAIMER` in `packages/medical-policy/src/index.ts` (not this file) — current text: "Medora AI explains information and helps you prepare. It does not diagnose, prescribe, or replace a qualified clinician. If you may be having an emergency, contact emergency services." To change footer spacing, edit the footer `View` style in `RootNavigator`. To add a top-level route group, add a `<Stack.Screen name="...">` in `RootNavigator`. To change lock copy, edit the hard-coded strings in `LockGate` (not i18n'd).
- **Watch out:** The disclaimer footer here is global — do not re-add `Disclaimer` per page (the lock screen's extra `Disclaimer compact` is the one deliberate duplicate, since the navigator/footer is unmounted while locked). Vault-per-role selection is a privacy boundary: never reuse another role's vault handle. The `non_production_fallback` state must stay honestly labeled — never present the demo fallback as an encrypted vault.

### Entry redirect — `apps/mobile/app/index.tsx`
- **Route:** `/` · **Role/gate:** everyone; pure redirect, no UI except loading skeletons.
- **Purpose:** Route to onboarding, patient, or doctor home based on persisted state.
- **Layout tree:**
  ```
  [not hydrated] View (padding spacing[300], centered, a11y "Loading Medora")
  ├─ Skeleton height=36 width="60%"
  ├─ Skeleton height=20
  └─ Skeleton height=20 width="80%"
  [hydrated] Redirect (no visible UI)
  ```
- **Components used:** `Skeleton`.
- **Data & state:** `useApp()` (`hydrated`, `onboarded`, `role`); local `hydrationTimedOut` — 1500 ms timer so a stalled hydration never traps the user on a splash (`hydrated = app.hydrated || hydrationTimedOut`).
- **Actions:** `!app.onboarded` → `<Redirect href="/(onboarding)/welcome">`; `app.role === "clinician"` → `/(doctor)`; otherwise → `/(patient)` (guest/patient/admin all land in patient shell).
- **Edit guide:** To change the landing rule, edit the three `Redirect` branches in order. To change splash timing, edit the `1500` ms `setTimeout`. To restyle the splash, edit the `Skeleton` heights/widths (keep in sync with the identical splash in `app/_layout.tsx`).
- **Watch out:** `role === "clinician"` is only ever set after verification (see role/sign-in/verification pages) — do not add a path here that grants doctor routing from unverified state.

### Onboarding layout — `apps/mobile/app/(onboarding)/_layout.tsx`
- **Route:** none (group layout) · **Role/gate:** none — no auth/role check; any deep link into the group renders.
- **Purpose:** Stack navigator chrome for the 9 onboarding screens.
- **Layout tree:**
  ```
  Stack screenOptions:
    headerShown: true, title: "Medora AI"
    headerStyle.backgroundColor / contentStyle.backgroundColor = theme.background
    headerTintColor = theme.text, headerShadowVisible: false
  └─ (child screen — native header + back button above Screen content)
  ```
- **Components used:** none from `src/ui/components.tsx` (only `Stack` from expo-router + `useTheme()`).
- **Data & state:** `useTheme()` only. No per-screen `Stack.Screen` entries — titles all default to "Medora AI"; each screen's own heading comes from its `Screen title` prop.
- **Actions:** Native back button pops the stack (default expo-router behavior).
- **Edit guide:** To hide the header, set `headerShown: false` in `screenOptions`. To give a screen a distinct header title, add `<Stack.Screen name="<file>" options={{ title: "..." }} />` as a child of `Stack`. To change header colors, edit `headerStyle`/`headerTintColor` (theme tokens, not hex).
- **Watch out:** Because there is no gate here, onboarding screens must not assume prior steps ran (e.g. `usePatientScope()` falls back to `"guest-local"`).

---

### Welcome — `apps/mobile/app/(onboarding)/welcome.tsx`
- **Route:** `/(onboarding)/welcome` · **Role/gate:** everyone (entry when `!onboarded`); no capability check.
- **Purpose:** Set intended-use expectations (can / will-not-do) before any data entry.
- **Layout tree:**
  ```
  Screen title="Understand your reports, privately" (welcome.title)
         subtitle="Medora AI explains existing reports in plain language, organizes your records on this device, and helps you prepare for clinician visits." (welcome.subtitle)
  ├─ Badge tone=accent "Offline-first · on-device AI · no silent cloud fallback" (welcome.offline)
  ├─ Card
  │   ├─ SectionTitle "What Medora can do" (welcome.canTitle)
  │   └─ Text body6 "• {line}" × INTENDED_USE.allowed (5 lines, theme.text)
  ├─ Card
  │   ├─ SectionTitle "What Medora will not do" (welcome.cannotTitle)
  │   └─ Text body6 "• {line}" × INTENDED_USE.prohibited (5 lines, theme.textMuted)
  ├─ View gap=spacing[100]
  │   ├─ Button primary "Get started" (welcome.start)
  │   └─ Button secondary "Continue as guest" (welcome.guest)
  └─ DemoSeedButton (renders null unless __DEV__ or app.demoMode)
  ```
- **Components used:** `Screen`, `Badge`, `Card`, `SectionTitle`, `Button`; plus `DemoSeedButton` from `src/features/common`.
- **Data & state:** No hooks besides `useRouter`/`useTranslation`/`useTheme`. Bullet lines are **not** in this file: `INTENDED_USE.allowed` / `.prohibited` from `@medora/medical-policy` — allowed: "Explain existing reports in plain language using confirmed values", "Organize documents and build a local health timeline", "Prepare questions for a clinician visit", "Medication information from vetted, licensed references only", "Clinician-reviewed documentation drafts with source links"; prohibited: "Autonomous diagnosis or differential diagnosis presented as conclusion", "Prescribing, dosing changes, or treatment plans", "Emergency clearance or reassurance that urgent care is unnecessary", "Independent interpretation of diagnostic images", "Automated clinical decisions without qualified human review". No loading/empty/error states.
- **Actions:** "Get started" → `router.push("/(onboarding)/language")`. "Continue as guest" → `router.push("/(onboarding)/role")` (skips language; does **not** set role — role page defaults from store). `DemoSeedButton` → seeds synthetic data, sets `demoMode: true` (dev/demo only, labeled "SYNTHETIC DEMO DATA" / "Load SYNTHETIC demo data").
- **Edit guide:** To change headline/subtitle/badge/button copy, edit the `t("welcome.*", ...)` fallbacks here + locale keys. To change the can/cannot bullets, edit `INTENDED_USE` in `packages/medical-policy/src/index.ts` (shared policy — bump `POLICY_VERSION`). To remove the demo seed entry, delete `<DemoSeedButton />` and its import.
- **Watch out:** The prohibited list is safety policy, not marketing copy — never soften it (no diagnosis/prescribing/emergency-clearance claims). Demo seed must stay synthetic-only and dev/demo-gated.

### Language — `apps/mobile/app/(onboarding)/language.tsx`
- **Route:** `/(onboarding)/language` · **Role/gate:** everyone; Arabic option gated by evaluation flag (see below).
- **Purpose:** Pick UI locale; English first, Arabic included but gated.
- **Layout tree:**
  ```
  Screen title="Choose your language" (language.title)
         subtitle="English is fully supported first. Arabic is included but stays gated until OCR, translation and clinical evaluation pass." (language.subtitle)
  ├─ ListRow title="English" subtitle="Fully supported" (hard-coded, not i18n'd)
  │     right=[selected] Badge tone=accent "Selected" (common.selected)
  ├─ ListRow title="العربية (Arabic)" (hard-coded)
  │     subtitle= gate open ? "Evaluation build"
  │              : "Gated behind clinical evaluation — not yet available for medical explanations"
  │     right= selected ? Badge accent "Selected" : Badge tone=warning "In evaluation" (language.gated)
  ├─ [gate closed] Card > Text body6 muted
  │     "Arabic strings ship with the app, but medical explanations in Arabic and Arabic OCR are disabled until they pass evaluation. Choosing English now does not lock you in." (language.gateBody)
  └─ Button primary "Continue" (common.continue)
  ```
- **Components used:** `Screen`, `ListRow`, `Badge`, `Card`, `Button`.
- **Data & state:** `useApp()` (`locale`, `arabicEnabled`, `set`); local `selected: "en" | "ar"` initialized from `app.locale`. `arabicGateOpen = i18n.ARABIC_EVALUATION_GATE === true || app.arabicEnabled` (`src/i18n`). No loading/error state; `choose()` failures are swallowed ("defaults remain").
- **Actions:** English row → `choose("en")`: `setSelected`, `app.set({ locale })`, `i18n.setLocale(locale)`. Arabic row → `choose("ar")` only when gate open; when closed `onPress` is `undefined` (row non-pressable, no chevron). "Continue" → `router.push("/(onboarding)/role")` (always enabled, even with nothing newly tapped).
- **Edit guide:** To change copy, edit `t("language.*", ...)` fallbacks (note row titles/subtitles are hard-coded strings — edit them directly). To open Arabic, flip `ARABIC_EVALUATION_GATE` in `src/i18n` or set `arabicEnabled` in the store — do not just remove the `onPress` guard. To add a locale, extend the `"en" | "ar"` union, `selected` state, and add a `ListRow`.
- **Watch out:** Arabic medical explanations/OCR stay disabled until evaluation passes (AGENTS.md non-negotiable) — the gate is a safety control, not a paywall; keep the honest "In evaluation" labeling.

### Role — `apps/mobile/app/(onboarding)/role.tsx`
- **Route:** `/(onboarding)/role` · **Role/gate:** everyone; choosing "Clinician" does **not** grant the clinician role (see Actions).
- **Purpose:** Choose guest / patient / clinician intent and optional display name; creates local profile + patient scope.
- **Layout tree:**
  ```
  Screen title="How will you use Medora?" (role.title)
         subtitle="Role checks are enforced in the services and backend, not only by hidden tabs." (role.subtitle)
  ├─ Card (pressable, a11y=title) × 3 options:
  │   ├─ "Guest" (role.guest) — "Use Medora on this device without an account. Records stay local. Doctor features stay disabled." (role.guestBody)
  │   ├─ "Patient" (role.patient) — "Your own records, medication information from vetted references, visit preparation and export." (role.patientBody)
  │   └─ "Clinician" (role.clinician) — "Requires sign-in and professional verification before the doctor workspace unlocks. Verification alone is not regulatory authorization." (role.clinicianBody)
  │     each: Text title2 semibold + Text body6 muted + [selected] Badge accent "Selected" (common.selected)
  ├─ TextField label="Display name (optional)" (role.name) placeholder="e.g. Alex" (role.namePlaceholder)
  │     helper="Stored only on this device in local mode." (role.nameHelper), autoCapitalize="words"
  ├─ [choice=clinician] Card
  │   ├─ Badge tone=warning "Verification required" (role.verification)
  │   └─ Text body6 "You will sign in and submit professional verification later in setup. The doctor workspace stays locked until your status is verified." (role.verificationBody)
  ├─ [error] Text alert, theme.danger, body6
  └─ Button primary "Continue" (common.continue), loading=busy
  ```
- **Components used:** `Screen`, `Card`, `Badge`, `TextField`, `Button`.
- **Data & state:** `useApp()` (`role`, `profileId`, `patientScopeId`, `locale`, `professionalStatus`, `set`); local `choice: "guest"|"patient"|"clinician"` (init: clinician→clinician, admin→guest, else current role), `name`, `busy`, `error`. Writes via `repo` (`src/features/hooks` re-export of `src/db/repositories`): `repo.upsertProfile`, `repo.createPatientScope`. Error state: inline alert text via `errorMessage(err, "Could not save your profile on this device.")`.
- **Actions:** Card tap → `setChoice(value)` (local only). "Continue" → `continueFlow()`: `profileId = app.profileId ?? newId()`; `displayName = name.trim() || (guest ? "Guest" : "Me")`; **`effectiveRole = choice === "clinician" && app.professionalStatus !== "verified" ? "patient" : choice`**; `repo.upsertProfile({ id, role: effectiveRole, displayName, locale, createdAt: nowIso() })`; creates patient scope if none (`scopeId = scope?.id ?? profileId`); `app.set({ role: effectiveRole, profileId, patientScopeId: scopeId })`; `router.push("/(onboarding)/privacy")`.
- **Edit guide:** To change option copy, edit the `options` array `t("role.*", ...)` fallbacks. To change default names, edit the `displayName` fallback expression. To change where Continue goes, edit the `router.push` at the end of `continueFlow`. To preselect a different role, edit the `useState<Choice>` initializer.
- **Watch out:** Never set `role: "clinician"` here for an unverified user — the `effectiveRole` downgrade to `"patient"` is the gate; doctor access unlocks only via verified status (sign-in / verification-status pages). Role authorization must also hold in services/backend, not just this UI.

### Privacy — `apps/mobile/app/(onboarding)/privacy.tsx`
- **Route:** `/(onboarding)/privacy` · **Role/gate:** everyone; Continue hard-gated on acceptance toggle.
- **Purpose:** Present privacy terms, capture required consent + optional analytics opt-in, record both locally.
- **Layout tree:**
  ```
  Screen title="Privacy and terms" (privacy.title)
         subtitle="Medora is not an emergency service or a certified medical device by default." (privacy.subtitle)
  ├─ Card > Text body6 "• {point}" × 5 (privacy.p1–p5):
  │   p1 "Records are stored in an encrypted local vault (SQLCipher) with keys in the platform key store. Records are never stored in SecureStore."
  │   p2 "No health data in logs, URLs, crash reports or public caches."
  │   p3 "AI runs on this device. There is no silent cloud inference fallback."
  │   p4 "OCR values must be confirmed by you before any explanation. Range checks use only the printed reference range."
  │   p5 "Local-only data cannot be recovered if this device is lost. Export an encrypted copy if you need a backup."
  ├─ ToggleRow "I accept the privacy notice and terms" (privacy.accept)
  │     subtitle="Required to continue. Your consent is recorded locally and shown in consent history." (privacy.acceptSub)
  ├─ ToggleRow "Share anonymous usage analytics" (privacy.analytics)
  │     subtitle="Off by default. Never includes health content, prompts or report text." (privacy.analyticsSub)
  ├─ [!accepted] Badge tone=warning "Acceptance required" (privacy.required)
  ├─ [error] Text alert, theme.danger, body6
  └─ Button primary "Continue" (common.continue), disabled={!accepted}, loading=busy
  ```
- **Components used:** `Screen`, `Card`, `ToggleRow`, `Badge`, `Button`.
- **Data & state:** `useApp()` (`role`); `usePatientScope()` → `scopeId` (falls back `"guest-local"`); local `accepted=false`, `analytics=false` (opt-in, off by default), `busy`, `error`. Error: `errorMessage(err, "Could not record your consent on this device.")`.
- **Actions:** Toggles flip local state only. "Continue" (no-op if `!accepted`) → `repo.recordConsent({ kind: "privacy_terms", granted: true, detail: "Accepted during onboarding", patientScope: scopeId, ... })`, then `repo.recordConsent({ kind: "analytics", granted: analytics, detail: analytics ? "Opted in" : "Opted out (default)", ... })`, then `repo.recordAudit({ actorRole: app.role, action: "privacy_accepted", ... })`, then `router.push("/(onboarding)/capability")`.
- **Edit guide:** To change the bullet list, edit the `points` array (`privacy.p1`–`p5`). To add a consent kind, add a `repo.recordConsent` call in `continueFlow` before the `router.push` (keep audit last). To change the gate, edit `disabled={!accepted}` + the `if (!accepted) return;` guard together.
- **Watch out:** p4 states the OCR rule — OCR values require user confirmation before explanation; deterministic range checks only. Analytics must stay off-by-default and health-content-free. Consent records are the audit trail; do not navigate before they persist.

### Capability — `apps/mobile/app/(onboarding)/capability.tsx`
- **Route:** `/(onboarding)/capability` · **Role/gate:** everyone; result informs (never blocks) AI setup.
- **Purpose:** Probe native engine/device capability and show an honest certified/experimental/unsupported/unknown verdict.
- **Layout tree:**
  ```
  Screen title="Device capability check" (capability.title)
         subtitle="On-device AI needs enough memory and storage. Medora stays useful without it — records, timeline and exports work regardless." (capability.subtitle)
  ├─ [probing] LoadingRows rows=3
  ├─ [no capabilities] Card
  │   ├─ Badge tone=warning "Capability unknown" (capability.unknown)
  │   ├─ Text body6 "The native engine could not report this device's capabilities (for example in a web or simulator build). AI features will stay honestly unavailable until a supported device build is used. Simulator checks never prove real-device performance." (capability.unknownBody)
  │   └─ Button secondary "Check again" (common.retry)
  ├─ [capabilities] Card
  │   ├─ View row wrap gap=spacing[75]:
  │   │   ├─ Badge profile: certified→success "Certified profile" (capability.certified)
  │   │   │               experimental→warning "Experimental profile" (capability.experimental)
  │   │   │               else→danger "Unsupported for on-device AI" (capability.unsupported)
  │   │   └─ Badge available ? success "On-device AI ready" (engine.ready)
  │   │                        : neutral "Model not installed yet" (engine.notReady)
  │   └─ Text body6 muted — profile body (capability.unsupportedBody / experimentalBody / certifiedBody):
  │       unsupported: "This device does not meet the memory or runtime requirements for the on-device model. You can still organize records and prepare visits; explanations will show an honest unavailable state."
  │       experimental: "This device may run the model with reduced context. Performance is not guaranteed and is validated per device."
  │       certified: "This device matches a certified profile for the on-device model."
  ├─ [capabilities] SectionTitle "Details" (capability.details)
  ├─ [capabilities] ListRow "Platform" (capability.platform) subtitle="{TitleCase(platform)} · {osVersion}"
  ├─ [capabilities] ListRow "Memory" (capability.ram) subtitle="{formatBytes(totalRamBytes)} total[ · {formatBytes(availableRamBytes)} available]"
  ├─ [capabilities] ListRow "Free storage" (capability.storage) subtitle=formatBytes(freeStorageBytes)
  ├─ [capabilities] ListRow "Acceleration" (capability.accel) subtitle="GPU {supported|not supported} · TPU {supported|not supported} · Thermal {thermalState}"
  ├─ [capabilities] ListRow "Model features" (capability.features) subtitle="Text {yes|no} · Vision {yes|no} · Audio {yes|no} · Tool calling {yes|no}"
  ├─ Button primary "Continue" (common.continue)   ← always rendered, even while probing/unknown
  └─ Button ghost "Skip AI setup — use records only" (capability.skip)
  ```
- **Components used:** `Screen`, `Card`, `Badge`, `Button`, `SectionTitle`, `ListRow`; `LoadingRows` from `src/features/common`.
- **Data & state:** `useEngineStatus()` → `{ capabilities, probing, available, refetch }` (probe query key `["deviceCapabilities"]`, `engine.probeDevice()`, errors → `null` capabilities). `profile = capabilities?.certifiedProfile`. States: loading = `LoadingRows`; unknown/error = warning card (no separate error state — probe failure is the unknown state); empty n/a. Formatters `formatBytes`, `titleCase` from `src/features/format`.
- **Actions:** "Check again" → `refetch()`. "Continue" → `router.push("/(onboarding)/model-download")`. "Skip AI setup — use records only" → `router.push("/(onboarding)/local-only")`. Detail `ListRow`s are non-pressable (no `onPress`, no chevron).
- **Edit guide:** To change verdict copy, edit the `capability.*` fallbacks in the badge/body ternaries. To add a detail row, add a `ListRow` reading a `capabilities.*` field (extend `DeviceCapabilities` contract first if the field doesn't exist). To change probe behavior, edit `useEngineStatus` in `src/features/hooks.ts`, not this page.
- **Watch out:** Honest engine-unavailable states are mandatory: unknown/unsupported must never be dressed up as ready, and simulator/web results never prove real-device performance. Continue stays enabled in every state — records-only use is a first-class path; never trap the user here.

### Model download — `apps/mobile/app/(onboarding)/model-download.tsx`
- **Route:** `/(onboarding)/model-download` · **Role/gate:** everyone; download gated on license acceptance + supported profile + storage headroom.
- **Purpose:** Show signed model manifest + license, get explicit consent, download/verify on-device model — or defer.
- **Layout tree:**
  ```
  Screen title="On-device model" (model.title)
         subtitle="The model runs entirely on this device. Download only with your consent, after a storage check. No cloud inference fallback." (model.subtitle)
  ├─ [available || installed] Card
  │   ├─ Badge tone=success "Model installed" (model.installed)
  │   └─ Text body6: installed ? "{modelId} · revision {revision} · {formatBytes(bytes)}" : "On-device AI ready" (engine.ready)
  ├─ [manifest loading] LoadingRows rows=2
  ├─ [manifest error] Card
  │   ├─ Badge tone=warning: offline ? "Offline" (common.offline) : "Manifest unavailable" (model.manifestError)
  │   ├─ Text body6 "The signed model manifest could not be fetched. Medora will not download model weights without verifying the manifest, hashes and license. You can continue without AI and download later from the model manager." (model.manifestErrorBody)
  │   └─ Button secondary "Try again" (common.retry)
  ├─ [manifest ok] ListRow title={m.modelId} subtitle="Revision {m.revision} · {formatBytes(m.downloadBytes)} download"
  ├─ [manifest ok] ListRow "Supported features" (model.features) subtitle=(m.supportedFeatures ?? []).join(", ") || "Text"
  ├─ [manifest ok] Card
  │   ├─ Text title3 semibold "License notice" (model.license)
  │   └─ Text body6 muted {m.licenseNotice}   ← from manifest, not hard-coded
  ├─ [unsupported] Badge tone=danger "Unsupported for on-device AI" (capability.unsupported)
  ├─ [notEnoughStorage] Text alert theme.danger "Not enough free storage for the model plus verification space. Free up space or continue without AI." (model.storage)
  ├─ [manifest ok] ToggleRow "Download on Wi-Fi only" (model.wifiOnly)
  │     subtitle="Recommended for a multi-gigabyte download." (model.wifiOnlySub), default ON
  ├─ [manifest ok] ToggleRow "I accept the model license" (model.acceptLicense)
  │     subtitle="Required before any weights are downloaded." (model.acceptLicenseSub), default OFF
  ├─ [download progress] ProgressBar value=receivedBytes/totalBytes label="{formatBytes(received)} of {formatBytes(total)}"
  ├─ [busy && no progress] ProgressBar value=0 label="Downloading and verifying" (model.downloading)
  ├─ [manifest ok] Text body6 muted "Engine state" (model.state) + ": {state}"
  ├─ [error] Text alert, theme.danger, body6
  ├─ [manifest ok] Button primary "Download model" (model.download), loading=busy,
  │     disabled={!licenseAccepted || unsupported || notEnoughStorage}
  ├─ Button secondary "Continue" (common.continue)   ← always rendered
  └─ Button ghost "Download later" (model.later)      ← always rendered
  ```
- **Components used:** `Screen`, `Card`, `Badge`, `ListRow`, `ToggleRow`, `ProgressBar`, `Button`; `LoadingRows` from `src/features/common`.
- **Data & state:** `useApp()` (`set`); `useEngineStatus()` → `{ state, available, download, capabilities }` (`download` = live `{receivedBytes, totalBytes}` from engine events); `useModelInstallations()` → `installed = (data ?? [])[0]`; `useQuery(["modelManifest"], api.getModelManifest, retry: false)` → `m`. Derived: `unsupported = capabilities?.certifiedProfile === "unsupported"`; `notEnoughStorage = freeStorageBytes < m.downloadBytes * 1.2`. Local: `wifiOnly=true`, `licenseAccepted=false`, `busy`, `error`. Note: `wifiOnly` is collected but not passed anywhere in this file.
- **Actions:** "Try again" → `manifest.refetch()`. "Download model" → `install()`: no-op without `m.modelId`; `engine.getEngine()?.install(m.modelId)` (`src/ai/engine`) or throws "The native on-device engine is not available in this build, so the model cannot be downloaded here."; on success `app.set({ modelId: m.modelId, engineState: "ready" })`, invalidate `["modelInstallations"]` if `result.modelId`, `router.push("/(onboarding)/local-only")`; on failure error `errorMessage(err, "Model download failed. Nothing was installed; you can retry or continue without AI.")`. "Continue" and "Download later" → both `router.push("/(onboarding)/local-only")`.
- **Edit guide:** To change the storage headroom, edit the `* 1.2` factor in `notEnoughStorage`. To change download gating, edit the `disabled` expression on "Download model" (keep license in it). To wire Wi-Fi-only enforcement, pass `wifiOnly` into the engine install call — currently display-only. License text comes from the manifest (`m.licenseNotice`); do not hard-code it here.
- **Watch out:** No weights without verified signed manifest, hashes, and license acceptance; no silent cloud inference fallback if download fails — the honest path is continue-without-AI. Never fake progress or an installed state.

### Local-only — `apps/mobile/app/(onboarding)/local-only.tsx`
- **Route:** `/(onboarding)/local-only` · **Role/gate:** everyone (also the skip target from capability/model-download).
- **Purpose:** Choose local-only vs connected-features mode and record it as consent.
- **Layout tree:**
  ```
  Screen title="Local-only mode" (localOnly.title)
         subtitle="Recommended. Everything — records, OCR, explanations — stays on this device." (localOnly.subtitle)
  ├─ ToggleRow "Keep everything on this device" (localOnly.toggle)
  │     subtitle="No record uploads, no cloud OCR, no cloud speech, no remote inference. Network is used only for things you explicitly request, like model or reference downloads." (localOnly.toggleSub)
  ├─ Card
  │   ├─ Badge: on → tone=success "Local-only on" (localOnly.on)
  │   │         off → tone=warning "Connected features allowed" (localOnly.off)
  │   └─ Text body6: on → "Core features work in airplane mode once the model and references are installed. If this device is lost, local-only data cannot be recovered — export an encrypted copy if you need a backup." (localOnly.onBody)
  │                   off → "Connected features (account, verification, appointments, sharing) become available. Records are still never uploaded silently, and AI inference still runs on-device. Each connected action asks for consent." (localOnly.offBody)
  ├─ [error] Text alert, theme.danger, body6
  └─ Button primary "Continue" (common.continue), loading=busy
  ```
- **Components used:** `Screen`, `ToggleRow`, `Card`, `Badge`, `Button`.
- **Data & state:** `useApp()` (`localOnly` — defaults `true` unless explicitly `false` in store — and `set`); `usePatientScope()` → `scopeId`; local `localOnly` init from `app.localOnly`, `busy`, `error` (`errorMessage(err, "Could not save this choice.")`).
- **Actions:** Toggle flips local state (card badge/body update live). "Continue" → `save("/(onboarding)/sign-in")`: `app.set({ localOnly })`, `repo.recordConsent({ kind: "local_only_mode", granted: localOnly, detail: on ? "Local-only mode on: no records uploaded, no cloud inference" : "Connected features allowed with consent", patientScope: scopeId, ... })`, then `router.push(next)`. (`save` takes the destination as a parameter but is only called with sign-in.)
- **Edit guide:** To change copy, edit `t("localOnly.*", ...)` fallbacks. To change the default, change the store default / `useApp` normalization (`localOnly: s?.localOnly !== false`), not just the `useState` init. To route elsewhere after save, change the argument to `save(...)`.
- **Watch out:** Local-only is the privacy promise: no uploads, no cloud OCR/speech/inference. Even with it off, records are never uploaded silently and inference stays on-device — keep that wording honest if editing.

### Sign-in — `apps/mobile/app/(onboarding)/sign-in.tsx`
- **Route:** `/(onboarding)/sign-in` · **Role/gate:** everyone; sign-in itself optional (guest/patient work offline); button disabled when no identity provider configured.
- **Purpose:** Optional PKCE sign-in for clinician verification / connected features, or finish onboarding as guest/patient.
- **Layout tree:**
  ```
  Screen title="Sign in (optional)" (signIn.title)
         subtitle="Guest mode works fully offline. An account is needed only for clinician verification and connected features." (signIn.subtitle)
  ├─ [app.localOnly] Card
  │   ├─ Badge tone=success "Local-only on" (localOnly.on)
  │   └─ Text body6 "You chose local-only mode. Signing in is a connected action: it contacts the account service, but your records still stay on this device and are never uploaded silently." (signIn.localOnlyBody)
  ├─ [!configured] Card
  │   ├─ Badge tone=warning "Sign-in not configured in this build" (signIn.notConfigured)
  │   └─ Text body6 "No identity provider is configured for this build, so account sign-in and clinician verification are unavailable here. Guest and patient features work fully offline." (signIn.notConfiguredBody)
  ├─ [error] Text alert, theme.danger, body6
  ├─ Button primary "Sign in securely" (signIn.button), loading=busy, disabled={!configured}
  ├─ Button secondary: role=guest ? "Continue as guest" (signIn.guest) : "Skip for now" (signIn.skip)
  └─ Button ghost "Check verification status" (signIn.verification)
  ```
- **Components used:** `Screen`, `Card`, `Badge`, `Button`.
- **Data & state:** `useApp()` (`localOnly`, `role`, `set`); local `busy`, `error`. `configured = auth.isAuthConfigured()` (`src/api/auth`, failure → `false`). API via `src/api/client` (`api.getMe`, `api.getProfessionalStatus`).
- **Actions:** "Sign in securely" → `signIn()`: `auth.signInWithPkce()`; falsy → error "Sign-in was not completed. You can continue as guest and sign in later." (`signIn.cancelled`); success → best-effort `api.getMe()` (`app.set({ profileId: String(me.id) })` if present) and `api.getProfessionalStatus()` (`app.set({ professionalStatus })`; if `"verified"` also `app.set({ role: "clinician" })`), then `app.set({ onboarded: true })` + `router.push("/(onboarding)/verification-status")`; throw → `errorMessage(err, "Sign-in failed. Check your connection and try again, or continue as guest.")`. Secondary button → `finish()`: `app.set({ onboarded: true })`, `router.replace(role === "clinician" ? "/(doctor)" : "/(patient)")`. Ghost button → `router.push("/(onboarding)/verification-status")` (without setting `onboarded`).
- **Edit guide:** To change copy, edit `t("signIn.*", ...)` fallbacks (note `localOnly.on` is shared with the local-only page). To change post-sign-in routing, edit the `router.push` in `signIn()` / `router.replace` in `finish()`. Auth behavior lives in `src/api/auth` (`signInWithPkce`, `isAuthConfigured`) — edit there, not here.
- **Watch out:** `role: "clinician"` is set here **only** when the backend reports `professionalStatus === "verified"`. The not-configured state must stay honest — never fake a sign-in. Signing in must never silently upload records, including in local-only mode.

### Verification status — `apps/mobile/app/(onboarding)/verification-status.tsx`
- **Route:** `/(onboarding)/verification-status` · **Role/gate:** reachable by anyone from sign-in; doctor workspace unlocks only when status is `verified`; submitting requires a signed-in account token.
- **Purpose:** Show professional-verification status and collect license evidence for clinician verification.
- **Layout tree:**
  ```
  Screen title="Professional verification" (verification.title)
         subtitle="The doctor workspace unlocks only after verification against an authoritative register or manual review. Verification alone is not regulatory authorization." (verification.subtitle)
  ├─ Card (status)
  │   ├─ Badge label=titleCase(statusValue) tone: verified→success, pending→warning, else neutral
  │   ├─ Text body6 — one of:
  │   │   · loading: muted "Checking your status…" (verification.checking)
  │   │   · error offline: "Offline — status cannot be refreshed. Doctor access follows the last verified status within its expiry." (verification.offline)
  │   │   · error other: "Status could not be loaded. Sign in and try again." (verification.error)
  │   │   · verified: "Your clinician account is verified." (verification.verifiedBody) [+ " {jurisdiction}."] [+ " Expires {formatDate(expiresAt)}." (verification.expires)]
  │   │   · pending: "Your verification is under review. Patient features remain fully available meanwhile." (verification.pendingBody)
  │   │   · rejected|revoked|expired: "Doctor features are disabled for this status. You may submit updated evidence below or contact support." (verification.blockedBody)
  │   │   · otherwise: "No verification submitted yet. Guests and patients cannot enable doctor features." (verification.noneBody)
  │   └─ Button secondary "Refresh status" (verification.refresh)
  ├─ [verified] Button primary "Open doctor workspace" (verification.openDoctor)
  ├─ [!verified] Card (submit form)
  │   ├─ Text title2 semibold "Submit verification" (verification.submitTitle)
  │   ├─ TextField "Full legal name" (verification.fullName), autoCapitalize="words"
  │   ├─ TextField "Licensing jurisdiction" (verification.jurisdiction), placeholder="e.g. Egypt", autoCapitalize="words"
  │   ├─ TextField "License number" (verification.license), autoCapitalize="none"
  │   │     helper="Sent only to the verification service over a secure connection. Never stored in local records." (verification.licenseHelper)
  │   ├─ [submitted] Badge tone=warning "Submitted — under review" (verification.submitted)
  │   ├─ [error] Text alert, theme.danger, body6
  │   └─ Button primary "Submit for verification" (verification.submit), loading=busy
  └─ Button secondary "Continue as patient" (verification.patient)
  ```
- **Components used:** `Screen`, `Card`, `Badge`, `Button`, `TextField`.
- **Data & state:** `useApp()` (`professionalStatus`, `set`); `useQuery(["professionalStatus"], api.getProfessionalStatus, retry: false)` → `status`; `statusValue = status?.status ?? app.professionalStatus ?? "not_submitted"`; `verified = statusValue === "verified"`. Form: react-hook-form + Zod schema — `fullName` min 2 ("Enter your full legal name"), `jurisdiction` min 2 ("Enter your licensing jurisdiction"), `licenseNumber` min 3 ("Enter your professional license number"); field errors render via `TextField error`. Local `busy`, `error`, `submitted`. Offline submit error: "You are offline. Verification needs a connection; your local records are unaffected."; other: `errorMessage(err, "Could not submit verification.")`.
- **Actions:** "Refresh status" → `statusQuery.refetch()`. "Open doctor workspace" (verified only) → `app.set({ role: "clinician", professionalStatus: "verified", onboarded: true })`, `router.replace("/(doctor)")`. "Submit for verification" → `handleSubmit(onSubmit)`: requires `auth.getAccessToken()` else throws "Sign in first — verification is tied to your account."; `api.submitVerification(values)`; `setSubmitted(true)`, `app.set({ professionalStatus: "pending" })`, invalidate `["professionalStatus"]`. "Continue as patient" → `app.set({ onboarded: true })`, `router.replace("/(patient)")`.
- **Edit guide:** To change validation, edit the Zod `schema` at top of file (messages are hard-coded English, not i18n'd). To change status copy, edit the `verification.*` fallbacks in the status-card ternary. To add a form field, extend `schema` + `defaultValues` + a `Controller`/`TextField` block, and the API payload type. Badge label is `titleCase(statusValue)` — new backend statuses display automatically but need a body-copy branch.
- **Watch out:** License number is sensitive: sent only to the verification service over a secure connection, never stored in local records, logs, or URLs. Verification ≠ regulatory authorization (keep subtitle). Only `verified` may set `role: "clinician"` / route to `/(doctor)`; pending/rejected/revoked/expired keep doctor features disabled while patient features remain available.
