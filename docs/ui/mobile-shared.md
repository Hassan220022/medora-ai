# Medora AI mobile — shared pages (`apps/mobile/app/(shared)/`)

The `(shared)` group holds the ten role-agnostic utility pages reached mainly from patient profile / doctor settings and from the Settings hub below (appointments, model, storage, security, export/delete, sharing, clinic, consent, support); every page is a single scrollable `Screen` from `apps/mobile/src/ui/components.tsx` with `title`/`subtitle` props, all visible copy goes through `t("key", "English fallback")` (quote the fallback when editing; change the i18n resource for real copy, the fallback only for the default), and the medical disclaimer footer is rendered globally by `RootNavigator` in `apps/mobile/app/_layout.tsx` (`<Disclaimer compact />` under the root `Stack`, plus on the lock screen) — never re-add a disclaimer inside a shared page. Route strings in code keep the group (`router.push("/(shared)/settings")`); the group segment is stripped from the URL (`/settings`). Unless a page says otherwise there is **no in-file role/capability check**: gating is by which tab/profile links to it, plus `app.localOnly` branches inside the page — so do not treat hiding a link as authorization (per `AGENTS.md`, authorization belongs in services/backend).

| Page | File | Route (code / URL) | Main entry points |
|---|---|---|---|
| Settings | `apps/mobile/app/(shared)/settings.tsx` | `/(shared)/settings` · `/settings` | `(patient)/profile`, `(doctor)/settings` |
| Appointments | `apps/mobile/app/(shared)/appointments.tsx` | `/(shared)/appointments` · `/appointments` | Settings hub, `(patient)/index`, `profile`, `timeline`, `visit-prep` |
| Model manager | `apps/mobile/app/(shared)/model-manager.tsx` | `/(shared)/model-manager` · `/model-manager` | Settings hub, `(doctor)/settings`, `EngineBanner` (`src/features/common.tsx`) |
| Storage | `apps/mobile/app/(shared)/storage.tsx` | `/(shared)/storage` · `/storage` | Settings hub |
| Security | `apps/mobile/app/(shared)/security.tsx` | `/(shared)/security` · `/security` | Settings hub, `(doctor)/settings` |
| Export or delete data | `apps/mobile/app/(shared)/export-delete.tsx` | `/(shared)/export-delete` · `/export-delete` | Settings hub, `(patient)/profile` |
| Sharing | `apps/mobile/app/(shared)/sharing.tsx` | `/(shared)/sharing` · `/sharing` | Settings hub, `(patient)/permissions` |
| Clinic membership | `apps/mobile/app/(shared)/clinic-membership.tsx` | `/(shared)/clinic-membership` · `/clinic-membership` | Settings hub, `(doctor)/settings` |
| Consent history | `apps/mobile/app/(shared)/consent-history.tsx` | `/(shared)/consent-history` · `/consent-history` | Settings hub, `(patient)/permissions`, Sharing |
| Support | `apps/mobile/app/(shared)/support.tsx` | `/(shared)/support` · `/support` | Settings hub, `(doctor)/settings` |

## Shared layout — `apps/mobile/app/(shared)/_layout.tsx`

`SharedLayout` (15 lines) is a bare expo-router `Stack` with `headerShown: true`, fixed header `title: "Medora AI"` for every shared page (the per-page heading is the `Screen title` in the body, not the nav header), `headerStyle.backgroundColor`/`contentStyle.backgroundColor` = `theme.background`, `headerTintColor: theme.text`, `headerShadowVisible: false`, colors from `useTheme()` (`src/theme/ThemeProvider`). No `Stack.Screen` children, no gate, no footer — to change the nav header for all shared pages edit `screenOptions` here; to change one page's heading edit that page's `<Screen title=… subtitle=…>`.

Shared primitives (`src/ui/components.tsx`, props as used below): `Screen{title,subtitle,children,scroll?,headerRight?}` (scrolls by default, `heading5` title + `body6` muted subtitle), `Card{children,onPress?,accessibilityLabel?}`, `Button{label,onPress,variant: primary|secondary|ghost|danger,disabled,loading}` (default `primary`; `loading` also disables), `TextField{label,value,onChangeText,placeholder,error,multiline,autoCapitalize}`, `SectionTitle{title,subtitle?}`, `ListRow{title,subtitle,meta,right,onPress?}` (chevron `›` only when `onPress` and no `right`), `Badge{label,tone: neutral|success|warning|danger|accent}`, `EmptyState{title,body,actionLabel,onAction}`, `ErrorState{title?,body,onRetry}` (built-in `"Something went wrong"` / `"Try again"`), `ToggleRow{title,subtitle,value,onValueChange}`, `SegmentedControl{options:{label,value}[],value,onChange,accessibilityLabel}`, `ProgressBar{value:0..1,label}`. Non-`components.tsx` helpers used here: `LoadingRows`, `confirmAction(title, body, confirmLabel, onConfirm, destructive)`, `shareText`, `EngineBanner`, `DemoSeedButton` (all `src/features/common.tsx`). Inline body text repeats the pattern `style={{ ...textStyles.body6, color: theme.text|textMuted|danger|warning, fontFamily: "Manrope_400Regular" }}` (headings: `textStyles.title2|title3` + `"Manrope_600SemiBold"`) — copy that pattern, don't invent sizes/colors.

### Settings — `apps/mobile/app/(shared)/settings.tsx`
- **Route:** `/(shared)/settings` · **Role/gate:** no in-file check; linked from patient profile and doctor settings. Arabic option gated (see below); everything else always rendered.
- **Purpose:** hub page — appearance, language, local-only toggle, and links to the other nine shared pages.
- **Layout tree:**
  ```
  Screen title="Settings" (profile.settings) subtitle="Role: {TitleCase(app.role)} · Appearance: {TitleCase(scheme)}"
  ├─ EngineBanner compact                       (src/features/common.tsx)
  ├─ SectionTitle "Appearance" (settings.appearance)
  │  └─ SegmentedControl<ThemePref> [System|Light|Dark]  (settings.system/light/dark)
  ├─ SectionTitle "Choose your language" (language.title)
  │  ├─ SegmentedControl<"en"|"ar"> [English|العربية]    (hard-coded labels, no t())
  │  └─ [if !arabicGateOpen] Card
  │     ├─ Badge warning "Arabic in evaluation" (language.gated)
  │     └─ Text "Arabic strings ship with the app, but medical explanations in Arabic and Arabic OCR are disabled until they pass evaluation." (language.gateBody)
  ├─ SectionTitle "Data" (settings.data)
  │  ├─ ToggleRow "Keep everything on this device" / "Local-only mode: no uploads, no cloud inference." (localOnly.toggle / permissions.localOnlySub)
  │  └─ [error] Text alert, theme.warning
  ├─ SectionTitle "Manage" (settings.manage)
  │  └─ ListRow × 9 (links array, in order): "Model manager", "Storage", "Security",
  │     "Export or delete data", "Appointments", "Sharing", "Clinic membership",
  │     "Consent history", "Support"  — each with its shared.*/profile.* subtitle
  ├─ Button ghost "Redo setup" (settings.redoOnboarding)
  └─ DemoSeedButton                             (src/features/common.tsx)
  ```
- **Components used:** `Screen, SectionTitle, SegmentedControl, Card, Badge, ToggleRow, ListRow, Button` (+ `EngineBanner, DemoSeedButton` from common).
- **Data & state:** `useApp()` (`role, themePreference, locale, localOnly, arabicEnabled`), `useTheme()` (`scheme` for subtitle), `usePatientScope()` (`scopeId`, only for the consent record), local `error`. No queries; no loading/empty state. `arabicGateOpen = i18n.ARABIC_EVALUATION_GATE === true || app.arabicEnabled` (`src/i18n`).
- **Actions:** theme segment → `app.set({ themePreference })`; language segment → `setLocale(v)` = `app.set({ locale })` + `i18n.setLocale(locale)` (errors swallowed), but selecting `"ar"` is a silent no-op while the gate is closed; local-only toggle → `setLocalOnly` = `app.set({ localOnly })` + `repo.recordConsent({ kind: "local_only_mode", granted: value, patientScope: scopeId })`, failure only sets `error` = `"Choice applied, but the consent record could not be saved."` (settings.consentError) — the toggle is **not** rolled back; each `ListRow` → `router.push(link.route)`; `"Redo setup"` → `router.push("/(onboarding)/welcome")` (does not reset state first).
- **Edit guide:** add/remove/reorder a hub link → edit the `links` array (`{title, subtitle, route}`) near the top of the component, not the JSX; change theme/language options → the two `SegmentedControl options` arrays (values are the `ThemePref` / `"en"|"ar"` unions); change local-only behavior → `setLocalOnly`; change hub copy → `shared.*Sub` / `profile.*Sub` keys in `links`.
- **Watch out:** do not ungate Arabic here — the gate is an evaluation flag (`AGENTS.md`: Arabic RTL gated behind evaluation); flipping the segment handler without the flag ships unevaluated medical Arabic. The local-only toggle writes a consent event every flip; keep that write if you restyle the row.

### Appointments — `apps/mobile/app/(shared)/appointments.tsx`
- **Route:** `/(shared)/appointments` · **Role/gate:** no in-file check (patient-linked); connected list/sync only when `!app.localOnly`.
- **Purpose:** list local appointments for the current patient scope, show connected-service appointments, add a new appointment, mark one completed.
- **Layout tree:**
  ```
  Screen title="Appointments" (shared.appointments)
         subtitle= localOnly ? "Local-only mode: appointments live on this device. Booking with clinics is a connected feature." (appointments.localSub)
                             : "Local appointments plus connected-service appointments when available." (appointments.sub)
  ├─ local list (one of):
  │  ├─ LoadingRows rows=2                                    [encounters.isLoading]
  │  ├─ EmptyState "No appointments yet" / "Add a visit below, then prepare questions from your confirmed records."
  │  │             action "Prepare a visit" (home.visitPrep)  [sorted.length === 0]
  │  └─ ListRow × n  title=e.title
  │        subtitle="{formatDateTime(startsAt)} · {clinicianName} · {location}" (present parts only)
  │        meta=TitleCase(e.status)
  │        right= status==="scheduled" ? Button ghost "Complete" (appointments.complete)
  │                                     : Badge TitleCase(status), tone success if "completed" else neutral
  ├─ [if !localOnly && remoteList.length] SectionTitle "Connected appointments" (appointments.connected)
  │  └─ ListRow × n  title=a.title ?? "Visit" (appointments.visit), same subtitle join, no meta/right
  ├─ [if !localOnly && remote.isError] Text muted: offline ? "Offline — connected appointments cannot be refreshed. Local appointments above are complete." (appointments.remoteOffline)
  │                                                          : "Connected appointments could not be loaded. Local appointments above are unaffected." (appointments.remoteError)
  ├─ SectionTitle "Add appointment" (appointments.addTitle)
  ├─ Card (react-hook-form + zod)
  │  ├─ TextField "Title" (appointments.title) placeholder "e.g. Diabetes review" (appointments.titlePlaceholder)
  │  ├─ TextField "Date and time" (appointments.when) placeholder "2026-12-20 10:30" (hard-coded)
  │  ├─ TextField "Clinician (optional)" (appointments.clinician)
  │  ├─ TextField "Location (optional)" (appointments.location)
  │  ├─ [notice] Badge success  ·  [error] Text alert theme.danger
  │  └─ Button "Add appointment" (appointments.add) loading=busy
  └─ Button secondary "Prepare a visit" (home.visitPrep)
  ```
- **Components used:** `Screen, EmptyState, ListRow, Button, Badge, SectionTitle, Card, TextField` (+ `LoadingRows`).
- **Data & state:** `useApp()` (`localOnly`), `usePatientScope()` (`scopeId`), `useEncounters(scopeId)` (local list, sorted ascending by `startsAt` string), `useQuery(["remoteAppointments"], api.listAppointments, { enabled: !app.localOnly, retry: false })` (`remoteList` = array or `.appointments`), form via `useForm` + `zodResolver(schema)`, local `busy/error/notice`. Loading = `LoadingRows` for local only (remote has no loading UI); empty = `EmptyState`; local query error has **no** branch (falls through to empty/list); remote error = muted text, no retry.
- **Actions:** `"Complete"` → `setStatus(e, "completed")` = `repo.upsertEncounter({ ...e, status })` + invalidate `["encounters", scopeId]` (no error handling, no confirm, no undo, no remote call); `"Add appointment"` → `handleSubmit(create)`: builds `{ id: newId(), patientScope: scopeId, kind: "appointment", status: "scheduled", startsAt: ISO, clinicianName?, location?, createdAt: nowIso() }`, `repo.upsertEncounter` **first**, then if connected `api.createAppointment(encounter)` — sync failure still counts as saved and only changes `notice` (`appointments.synced` / `offlineSaved` / `localOnlySaved` / `localSaved`); then `reset()` + invalidate encounters. Validation (`schema`): `title` min 2 (`"Enter a visit title"`), `startsAt` regex `YYYY-MM-DD` or `YYYY-MM-DD HH:MM` (`"Use YYYY-MM-DD or YYYY-MM-DD HH:MM"`), clinician/location optional — messages are hard-coded English in the zod schema, shown via `TextField error`. Both `"Prepare a visit"` buttons → `router.push("/(patient)/visit-prep")`.
- **Edit guide:** add a form field → extend `schema`, `defaultValues`, the encounter object in `create`, and add a `Controller`+`TextField` in the `Card`; change date input UX → the `startsAt` `Controller` + regex (keep the `replace(" ", "T")` parse in `create` in sync); change row layout → the `sorted.map` `ListRow` props (`subtitle` join / `meta` / `right`); change sync wording → `appointments.synced|offlineSaved|localOnlySaved|localSaved` fallbacks in `create`.
- **Watch out:** local save is the source of truth — never make create fail (or roll back) because the connected call failed, and never claim clinic booking happened; copy must keep saying local vs sent. Appointment title/clinician/location are user-entered health-adjacent text: keep them out of logs/URLs.

### Model manager — `apps/mobile/app/(shared)/model-manager.tsx`
- **Route:** `/(shared)/model-manager` · **Role/gate:** no in-file check; download requires license toggle on **and** manifest not revoked (button `disabled`), plus native engine + manifest `modelId` re-checked inside `install()`. Manifest query runs regardless of `localOnly`.
- **Purpose:** show engine/device status, list installed on-device models (load/remove), and offer the signed-manifest download.
- **Layout tree:**
  ```
  Screen title="Model manager" (shared.modelManager)
         subtitle="Weights live in private app storage, excluded from backups. Removing the model never deletes records." (model.managerSub)
  ├─ Card
  │  ├─ Badge engineStateLabel(state), tone success if available else warning
  │  ├─ Text muted: capabilities ? "Platform: {platform} · Memory: {formatBytes(totalRamBytes)} · Free storage: {formatBytes(freeStorageBytes)} · {certifiedProfile}"
  │  │                            : "Device capabilities could not be reported in this build." (capability.unknownBody)
  │  └─ [download] ProgressBar value=receivedBytes/totalBytes label="{received} of {total}"
  ├─ [notice] Badge success  ·  [error] Text alert theme.danger
  ├─ SectionTitle "Installed models" (model.installedTitle)
  │  ├─ LoadingRows rows=2                                   [installations.isLoading]
  │  ├─ EmptyState "No model installed" / "AI explanations show an honest unavailable state until a model is downloaded and verified. Records work without it." (model.noneInstalled*)
  │  └─ Card × n
  │     ├─ ListRow title=inst.modelId
  │     │    subtitle="Revision {revision} · {formatBytes(bytes)} · {formatDate(installedAt)}" (hard-coded "Revision")
  │     │    meta="SHA-256 {sha256.slice(0,16)}… · {engineStateLabel(inst.state)}"
  │     │    right=Badge "Active" (common.active, success) if app.modelId===inst.modelId && available else engineStateLabel(inst.state) (neutral)
  │     ├─ Button secondary "Load model" (model.load) loading=busy==="load-{modelId}"
  │     └─ Button danger "Remove model" (model.remove) loading=busy==="remove-{modelId}"
  └─ SectionTitle "Available download" (model.availableTitle)
     ├─ LoadingRows rows=2                                   [manifest.isLoading]
     ├─ Card [manifest.isError]: Badge warning "Offline" (common.offline) | "Manifest unavailable" (model.manifestError)
     │    Text "The signed model manifest could not be fetched. Medora will not download weights without verifying the manifest, hashes and license." (model.manifestErrorBody)
     │    Button secondary "Try again" (common.retry) → manifest.refetch()
     └─ Card [manifest data m]
          ListRow title=m.modelId subtitle="Revision {m.revision} · {formatBytes(m.downloadBytes)}" meta=(m.supportedFeatures ?? []).join(", ")
          Text muted m.licenseNotice (server/manifest string, not t())
          [m.revoked] Badge danger "This model revision is revoked" (model.revoked)
          ToggleRow "I accept the model license" (model.acceptLicense)
          Button installedIds.has(m.modelId) ? "Re-download and verify" (model.reinstall) : "Download model" (model.download)
                 loading=busy==="install" disabled={!licenseAccepted || !!m.revoked}
  ```
- **Components used:** `Screen, Card, Badge, ProgressBar, SectionTitle, EmptyState, ListRow, Button, ToggleRow` (+ `LoadingRows`, `confirmAction`).
- **Data & state:** `useEngineStatus()` → `{ state, available, download, capabilities }`, `useModelInstallations()`, `useQuery(["modelManifest"], api.getModelManifest, { retry: false })`, `useApp()` (`modelId`), local `licenseAccepted` (starts `false`, not persisted), `busy` (string key per action), `error/notice`. All mutations go through `run(label, fn)` which sets busy/error/notice and invalidates `["modelInstallations"]` on success; failure → `errorMessage(err, "Model operation failed.")`.
- **Actions:** download → `install()`: `engine.getEngine()?.install(m.modelId)` (`src/ai/engine`), throws `"The native on-device engine is not available in this build, so weights cannot be downloaded here."` if no native install, `"No verified model manifest is available."` if `!m.modelId`; success → `app.set({ modelId: m.modelId, engineState: "ready" })` + notice `"Model downloaded and verified on this device."` (model.installedNotice). `"Load model"` → `engine.ensureEngineLoaded(modelId)`, falsy throws `"The model could not be loaded. Check memory and thermal state, then retry."`; success sets `modelId`/`engineState:"ready"` + `"Model loaded and ready for on-device explanations."` (model.loadedNotice). `"Remove model"` → `confirmAction("Remove model?", "Weights are deleted from this device. Your records are not touched. AI explanations become unavailable until you download again.", "Delete", …, destructive)` → `native.remove(modelId)` if present, `repo.deleteModelInstallation(modelId)`, clears `app.modelId`/`engineState:"absent"` if it was active, notice `"Model removed. Records unchanged."` (model.removedNotice). No navigation on this page.
- **Edit guide:** change download gating → the `disabled` expression on the download `Button` **and** the guards at the top of `install()` (both, or the UI and the action diverge); change installed-row info → the `installations.data.map` `Card/ListRow` props; change status card → first `Card` (`capabilities` string / `ProgressBar`); add a model action → wrap it in `run("label", …)` so busy/error/invalidate stay consistent.
- **Watch out:** fail-closed manifest is the safety core — on manifest error/offline/revoked there must be **no** download path, no hard-coded fallback URL/modelId, and no silent cloud inference substitute (`AGENTS.md`). Keep the license toggle default-off and the revoked check; `install()` trusts `m.modelId` from the fetched manifest only. Removing weights must never touch records.

### Storage — `apps/mobile/app/(shared)/storage.tsx`
- **Route:** `/(shared)/storage` · **Role/gate:** no in-file check; vault capability shown via `canStoreRealRecords` from storage stats.
- **Purpose:** show encrypted-vault status and local counts (documents/values/conversations/model bytes), and offer delete-all-local-data.
- **Layout tree:**
  ```
  Screen title="Storage" (shared.storage)
         subtitle="Encrypted local vault (SQLCipher). Model weights are stored separately from records." (storage.subtitle)
  ├─ stats block (one of):
  │  ├─ LoadingRows rows=3                                   [stats.isLoading]
  │  ├─ ErrorState body=errorMessage(stats.error) onRetry    [stats.isError]
  │  └─ Badge canStoreRealRecords ? "Encrypted vault available" (storage.vaultReady, success)
  │                              : stats.label ?? "Encrypted database unavailable in this build" (storage.vaultUnavailable, warning)
  │     [if !canStoreRealRecords] Text muted "Real records cannot be stored in this build: the native encrypted vault/SQLCipher database is unavailable, so only synthetic demo data is held in memory and lost on restart. Use a device build for real records." (storage.vaultUnavailableBody)
  │     ListRow "Documents" (tabs.records)        subtitle=String(documents)
  │     ListRow "Lab values" (storage.values)     subtitle=String(observations)
  │     ListRow "Conversations" (conversations.title) subtitle=String(conversations)
  │     ListRow "Model weights" (storage.modelWeights) subtitle=formatBytes(modelBytes) onPress→model-manager (chevron)
  ├─ SectionTitle "Cleanup" (storage.cleanup)
  ├─ Button secondary "Export before deleting" (storage.exportFirst)
  ├─ [wiped] Badge success "Local data deleted" (storage.wiped)
  ├─ [error] Text alert theme.danger
  └─ Card
     ├─ Text title2 theme.danger "Danger zone" (storage.danger)
     ├─ Text muted "Deleting local data does not delete a connected account. Account deletion is separate, in Export or delete data." (storage.dangerBody)
     └─ Button danger "Delete all local data" (storage.wipe) loading=busy
  ```
- **Components used:** `Screen, Badge, ListRow, SectionTitle, Button, Card, ErrorState` (+ `LoadingRows`, `confirmAction`).
- **Data & state:** `useQuery(["storageStats"], db.getStorageStats)` (`src/db/database`; falls back to `{documents:0, observations:0, conversations:0, dbAvailable:false}` if the function is missing), `useModelInstallations()` summed into `modelBytes`, local `busy/error/wiped`. Loading/error/loaded are the three stats branches; counts render even when the vault is unavailable (they will be 0/synthetic).
- **Actions:** `"Model weights"` row → `router.push("/(shared)/model-manager")`; `"Export before deleting"` → `router.push("/(shared)/export-delete")`; `"Delete all local data"` → **double** `confirmAction`: first `"Delete all local data?"` / `"All records, documents, conversations and consent history in the local vault are permanently deleted from this device. Export first if you need a copy."` / `"Delete everything"` (storage.wipeTitle/wipeBody/wipe), then `"Are you absolutely sure?"` / `"This cannot be undone and local-only data cannot be recovered."` / `"Delete everything"` (storage.wipeConfirmTitle/wipeConfirmBody/wipe), both destructive → `db.deleteAllLocalData()`, `setWiped(true)`, `queryClient.invalidateQueries()` (all). Failure → `"Deletion failed. Some local data may remain — retry."`. Note: unlike Export/Delete and Security, this wipe does **not** reset app state or navigate to onboarding — the user stays on Storage with the `"Local data deleted"` badge.
- **Edit guide:** add a count row → add a `ListRow` in the loaded branch reading `stats.data?.<field>` (field must exist on `getStorageStats`); change vault-unavailable copy → `storage.vaultUnavailableBody` fallback + the `canStoreRealRecords`/`vaultLabel` derivation above the JSX; change wipe flow → the nested `confirmAction` in `wipe` (keep both confirms); change cleanup links → the `SectionTitle "Cleanup"` block buttons.
- **Watch out:** this is crypto-shredding territory — keep the double confirmation and the export-first path, never add a one-tap wipe, and never soften copy to imply recoverability or that the connected account is also deleted (it is not; that is Export/Delete). Do not display record contents here, counts only.

### Security — `apps/mobile/app/(shared)/security.tsx`
- **Route:** `/(shared)/security` · **Role/gate:** no in-file check; status rows reflect native key/vault availability, actions degrade to store-only when native functions are missing.
- **Purpose:** show biometric/vault/lock status, test biometric unlock, lock now, and destroy vault keys + local data.
- **Layout tree:**
  ```
  Screen title="Security" (shared.security)
         subtitle="Random per-vault keys in the platform key store. Records never live in SecureStore." (security.subtitle)
  ├─ ListRow "Biometric unlock" (security.biometrics)
  │    subtitle= null→"Checking…" (scanner.checkingPermission) | true→"Available on this device" (security.biometricsOn)
  │              | false→"Not available — device passcode fallback applies" (security.biometricsOff)
  │    right=Badge "On"|"Off" (hard-coded) tone success|neutral
  ├─ ListRow "Encrypted vault" (security.vaultKey)
  │    subtitle= vaultStatus.mode==="non_production_fallback" ? "{vaultStatus.label}. {vaultStatus.message}"
  │              : vaultReady null→"Checking…" | true→"Per-vault keys held in the platform key store (values never shown or stored by the app)" (security.vaultKeyReady)
  │              | false→"Not available in this build" (security.vaultKeyMissing)
  │    right=Badge (canStoreRealRecords && vaultReady) ? "Current" (doctor.current, success) : "Unavailable" (common.offline, warning)
  ├─ ListRow "App lock" (security.lockState)
  │    subtitle/right Badge: app.locked ? "Locked" (security.locked, warning) : "Unlocked" (security.unlocked, success)
  ├─ [notice] Badge success  ·  [error] Text alert theme.danger
  ├─ Button secondary "Test biometric unlock" (security.testUnlock) loading=busy==="unlock"
  ├─ Button "Lock Medora now" (security.lockNow)
  ├─ SectionTitle "Danger zone" (storage.danger)
  └─ Card
     ├─ Text muted "Destroying keys deletes access to the encrypted vault. Key loss, biometric enrollment changes and uninstall behavior are part of the security model — there is no backdoor recovery." (security.dangerBody)
     └─ Button danger "Destroy keys and local data" (security.wipeKeys) loading=busy==="wipe"
  ```
- **Components used:** `Screen, ListRow, Badge, Button, SectionTitle, Card` (+ `confirmAction`).
- **Data & state:** `useApp()` (`locked`), one mount `useEffect` probing `src/security/keys`: `isBiometricAvailable()` → `biometric: boolean|null`, `getVaultServiceStatus()` → `vaultStatus`, `getVaultKeyState()` → `vaultReady` (`status !== "absent" && status !== "invalidated"`); all probes fail to `false/null`. Local `busy/error/notice`. No queries; "loading" is the per-row `"Checking…"` subtitle while state is `null`; no empty state.
- **Actions:** `"Test biometric unlock"` → `keys.unlockWithBiometrics()`; ok → notice `"Biometric unlock works on this device."` (security.unlockOk), not ok → error `"Unlock was not completed."` (security.unlockFailed), throw → `errorMessage(err, "Unlock failed.")`. `"Lock Medora now"` → `keys.lockApp()` if present (failure ignored), then always `app.set({ locked: true })` — the root `LockGate` in `app/_layout.tsx` then replaces the UI with the unlock screen. `"Destroy keys and local data"` → **double** `confirmAction`: `"Destroy vault keys?"` / `"Without the vault key, encrypted local records become permanently unreadable — equivalent to deleting them. Export first if you need a copy."` / `"Destroy keys"` (security.wipeKeysTitle/wipeKeysBody/wipeKeys), then `"Are you absolutely sure?"` / `"This cannot be undone and local-only data cannot be recovered."` / `"Destroy keys"` (storage.wipeConfirm*), both destructive → `db.deleteAllLocalData()` then `keys.wipeKeys()` (each only if the function exists), `app.set({ locked:false, onboarded:false, role:"guest", profileId:null, patientScopeId:null })`, `router.replace("/(onboarding)/welcome")`. Failure → `errorMessage(err, "Key destruction failed.")` and no navigation.
- **Edit guide:** add a status row → add a `ListRow` + a probe in the mount `useEffect` (keep the `typeof fn === "function"` guard pattern); change lock behavior → `lockNow` (the actual lock screen is `LockGate` in `app/_layout.tsx`, not here); change wipe copy/order → nested `confirmAction` in `wipeKeys`; change badge logic → the `right=` expressions (note vault badge needs **both** `vaultStatus.canStoreRealRecords` and `vaultReady`).
- **Watch out:** never probe for, log, or display key material (in-code comment: report service status and native key state only); records never live in SecureStore — keep that claim true. Key destruction is irreversible crypto-shredding: keep both confirmations and the export-first warning, and keep the delete-data-then-wipe-keys order.

### Export or delete data — `apps/mobile/app/(shared)/export-delete.tsx`
- **Route:** `/(shared)/export-delete` · **Role/gate:** no in-file check; JSON export gated by the reviewed toggle, account deletion requires a signed-in token (checked at press time, button always visible).
- **Purpose:** user-reviewed JSON export of the current patient scope, plus separate local-data deletion and connected-account deletion.
- **Layout tree:**
  ```
  Screen title="Export or delete data" (profile.export)
         subtitle="You review every export. Deletion is explicit, confirmed, and never silent." (export.subtitle)
  ├─ Card
  │  ├─ Badge accent "{n} Documents · {n} values · {n} medications" (tabs.records / storage.values / visitPrep.meds)
  │  └─ Text muted "Current profile: {displayName ?? scopeId}{(SYNTHETIC) if synthetic} · {formatDate(today)}" (export.scope)
  ├─ ToggleRow "I reviewed this summary" (summary.reviewed)
  │    subtitle="Required before export. The file contains health records — share only with people you trust, over channels you trust." (export.reviewedSub)
  ├─ [notice] Badge success  ·  [error] Text alert theme.danger
  ├─ Button "Export my data (JSON)" (export.exportJson) loading=busy==="export" disabled={!reviewed}
  ├─ Button secondary "Summary export" (export.summaryExport)
  ├─ SectionTitle "Danger zone" (storage.danger)
  ├─ Card
  │  ├─ Text title2 theme.danger "Delete local data" (export.deleteLocal)
  │  ├─ Text muted "Removes the encrypted vault contents from this device only." (export.deleteLocalBody)
  │  └─ Button danger "Delete all local data" (storage.wipe) loading=busy==="local"
  └─ Card
     ├─ Text title2 theme.danger "Delete connected account" (export.deleteAccount)
     ├─ Text muted "Only applies if you signed in. Guest and local-only use has no server account." (export.deleteAccountNote)
     └─ Button danger "Delete account" (export.deleteAccount — same key, different fallback) loading=busy==="account"
  ```
- **Components used:** `Screen, Card, Badge, ToggleRow, Button, SectionTitle` (+ `confirmAction`, `shareText` from common).
- **Data & state:** `useApp()` (`role`), `usePatientScope()` (`scopeId, current`), `useDocuments/useObservations/useMedications/useNotes(scopeId)` (counts + export payload), local `reviewed` (default `false`), `busy` (`"export"|"local"|"account"`), `error/notice`. No loading/empty UI — counts show `0` while queries load; query errors are not surfaced on this page.
- **Actions:** `"Export my data (JSON)"` → `exportData` (no-op if `!reviewed`): `buildExport()` JSON `{ exportedAt, patient:{displayName, synthetic}, documents:[{title,kind,importedAt,extractionState}], observations:[{name,value,unit,referenceLow,referenceHigh,flag:flagLabel(flagObservation(o)),validationState,observedAt}], medications:[raw], notes:[{kind,status,body,updatedAt}], note:"Exported from Medora AI at the user's request. Verify against original reports." }`; if `vault.vaultExportTemp` exists (`src/security/vault`) writes `"medora-export.json"` first, then always `shareText("Medora export", contents)`, then `repo.recordAudit({ action:"data_exported", entity:"patient_scope", entityId:scopeId, actorRole:app.role })` (failure swallowed), notice `"Export prepared and shared at your request."` (export.done); failure → `errorMessage(err, "Export failed. Nothing was shared.")`. `"Summary export"` → `router.push("/(patient)/summary-export")` (not gated by `reviewed` here). `"Delete all local data"` → single destructive `confirmAction("Delete all local data?", "All records in the local vault are permanently deleted from this device.", "Delete everything", …)` (storage.wipeTitle/wipeBody/wipe — note Storage's same-key body is longer) → `db.deleteAllLocalData()`, invalidate all queries, `app.set({ onboarded:false, role:"guest", profileId:null, patientScopeId:null, demoMode:false })`, `router.replace("/(onboarding)/welcome")`. `"Delete account"` → destructive `confirmAction("Delete connected account?", "This requests deletion of your account and connected data from the service. Local records on this device are deleted separately. This cannot be undone.", "Delete account", …)` (export.deleteAccountTitle/Body + export.deleteAccount) → `auth.getAccessToken()` (`src/api/auth`), no token throws `"You are not signed in, so there is no connected account to delete. Local data can be deleted below."`; else `api.deleteAccount()`, best-effort `auth.signOut()`, `app.set({ role:"guest", professionalStatus:null })`, notice `"Account deletion requested and completed by the service."` (export.accountDeleted); offline → hard-coded `"You are offline. Account deletion needs a connection; nothing was deleted on the service."`, other failure → `errorMessage(err, "Account deletion failed.")`.
- **Edit guide:** change export contents → `buildExport()` only (keep the `note` string and per-field allow-listing for documents/observations/notes); change export gating → `reviewed` state + `disabled={!reviewed}` + the `if (!reviewed) return` guard (all three); change delete copy → the two `confirmAction` calls (mind the shared `storage.wipe*` keys also used by Storage/Security — editing the i18n resource changes those pages too); add a danger action → new `Card` under `SectionTitle "Danger zone"` with its own `busy` key.
- **Watch out:** export is PHI leaving the vault — keep the reviewed-toggle gate, the share-sheet-only path (`shareText`/`vaultExportTemp`, no upload, no email), and the audit record; never auto-export or attach the file anywhere. Local delete and account delete are separate operations with separate confirmations — never merge them into one button or imply one does the other. Synthetic profiles must keep the `(SYNTHETIC)` marker.

### Sharing — `apps/mobile/app/(shared)/sharing.tsx`
- **Route:** `/(shared)/sharing` · **Role/gate:** no in-file check; connected grants only when `!app.localOnly`, otherwise the local-only card replaces the list.
- **Purpose:** list connected consent/sharing grants and revoke them; point local-only users to reviewed summary export.
- **Layout tree:**
  ```
  Screen title="Sharing" (permissions.sharing)
         subtitle="Sharing is consent-based, scoped and revocable. Nothing is shared silently." (sharing.subtitle)
  ├─ if app.localOnly:
  │  └─ Card
  │     ├─ Badge success "Local-only on" (localOnly.on)
  │     ├─ Text "Connected sharing is off in local-only mode. You can still export a reviewed summary yourself and share it through a channel you trust." (sharing.localOnlyBody)
  │     └─ Button secondary "Summary export" (export.summaryExport)
  │  else:
  │  ├─ SectionTitle "Active sharing grants" (sharing.grants)
  │  ├─ LoadingRows rows=2                                    [consents.isLoading]
  │  ├─ Card [consents.isError]: Badge warning "Offline" (common.offline) | "Could not load grants" (sharing.loadError)
  │  │    Text "Sharing grants live on the connected service and cannot be shown right now. Local records are unaffected." (sharing.loadErrorBody)
  │  │    Button secondary "Try again" (common.retry) → consents.refetch()
  │  ├─ EmptyState "Nothing is shared" / "No consent grants exist for this account. Connected sharing arrives after governance approval; until then, use reviewed export." (sharing.none/noneBody)
  │  └─ ListRow × n  title="Shared with {granteeId ?? recipient}" (sharing.sharedWith/recipient)
  │        subtitle=(grant.scope ?? []).join(", ")
  │        meta="{created} · Expires {expiresAt} · Sharing revoked." (present parts; doctor.expires / sharing.revoked)
  │        right= !revokedAt ? Button danger "Revoke" (sharing.revoke) loading=busyId===grant.id
  │                           : Badge neutral "Revoked" (doctor.archived)
  ├─ [notice] Badge success  ·  [error] Text alert theme.danger
  ├─ Card > Text muted "Revoking consent stops future connected access. It cannot erase information already exported or viewed on another device." (sharing.note)
  └─ Button secondary "Consent history" (permissions.consentHistory)
  ```
- **Components used:** `Screen, Card, Badge, Button, SectionTitle, EmptyState, ListRow` (+ `LoadingRows`, `confirmAction`).
- **Data & state:** `useApp()` (`localOnly`), `useQuery(["remoteConsents"], api.listConsents, { enabled: !app.localOnly, retry: false })` (`grants` = array or `.consents`), local `busyId/error/notice`. Loading/empty/error branches only in connected mode; local-only mode has no query state.
- **Actions:** `"Revoke"` → destructive `confirmAction("Revoke sharing?", "The recipient loses connected access going forward. Anything already exported cannot be recalled.", "Revoke", …)` (sharing.revokeTitle/revokeBody/revoke) → `api.revokeConsent(grant.id)`, notice `"Sharing revoked."` (sharing.revoked — same key/fallback as the meta text), invalidate `["remoteConsents"]`; offline → hard-coded `"You are offline. Revocation needs a connection and has not been applied on the service yet."`, other failure → `errorMessage(err, "Revocation failed.")`. `"Summary export"` → `router.push("/(patient)/summary-export")`; `"Consent history"` → `router.push("/(shared)/consent-history")`. There is no "create grant" action on this page.
- **Edit guide:** change grant row fields → the `grants.map` `ListRow` props; change revoke flow → `revoke()` (keep confirm + offline wording); change local-only branch → the `app.localOnly` ternary card; change empty/error copy → `sharing.none*` / `sharing.loadError*` fallbacks.
- **Watch out:** consent copy must stay honest — revocation is forward-only and cannot recall exports; never claim otherwise, and never show a grant as revoked before the service confirms (offline revocation has **not** been applied). Nothing on this page may share data silently or add a grant without an explicit consent flow elsewhere.

### Clinic membership — `apps/mobile/app/(shared)/clinic-membership.tsx`
- **Route:** `/(shared)/clinic-membership` · **Role/gate:** only shared page with a capability check — `isClinician = can(app.role, "clinician_workspace")` from `@medora/medical-policy`; non-clinicians still see the page plus a warning card (not a redirect/block). Connected membership only when `!app.localOnly`; the join card renders for everyone in both modes.
- **Purpose:** show clinic/organization membership for verified clinicians and record local interest in joining via invitation code.
- **Layout tree:**
  ```
  Screen title="Clinic membership" (shared.clinic)
         subtitle="Organization and team access for verified clinicians, governed separately from personal records." (clinic.subtitle)
  ├─ [if !isClinician] Card
  │  ├─ Badge warning "Verified clinicians only" (gate.badge)
  │  └─ Text "Clinic membership applies to verified clinician accounts. Patient and guest records are never visible to a clinic without your explicit consent grant." (clinic.patientBody)
  ├─ membership block (one of):
  │  ├─ Card [app.localOnly]: Badge success "Local-only on" (localOnly.on)
  │  │    Text "Clinic membership is a connected feature and is off in local-only mode. Your local workspace remains fully available." (clinic.localOnlyBody)
  │  ├─ LoadingRows rows=2                                    [me.isLoading]
  │  ├─ Card [me.isError]: Badge warning "Offline" (common.offline) | "Membership unavailable" (clinic.loadError)
  │  │    Text "Organization membership could not be loaded. Local patient scopes are unaffected." (clinic.loadErrorBody)
  │  │    Button secondary "Try again" (common.retry) → me.refetch()
  │  ├─ Card [memberships.length === 0]: Badge neutral "No clinic membership" (clinic.none)
  │  │    Text "This account belongs to no clinic organization yet. Team workspaces, shared patient grants and clinic roles arrive after organization governance approval." (clinic.noneBody)
  │  └─ ListRow × n  title=m.organization?.name ?? m.organizationName ?? "Organization" (clinic.organization)
  │        subtitle=m.role ? TitleCase(m.role) : "Member" (clinic.member)
  │        right=Badge success "Current" (doctor.current)
  └─ Card (always)
     ├─ Text title2 "Join a clinic" (clinic.joinTitle)
     ├─ Text muted "Enter an invitation code from your clinic administrator. Joining never uploads local records; patient sharing still needs per-patient consent." (clinic.joinBody)
     ├─ TextField "Invitation code" (clinic.code) placeholder "CLINIC-XXXX" autoCapitalize="none"
     ├─ [notice] Badge success
     └─ Button secondary "Request to join" (clinic.request) disabled={!clinicCode.trim()}
  ```
- **Components used:** `Screen, Card, Badge, Button, ListRow, TextField` (+ `LoadingRows`).
- **Data & state:** `useApp()` (`role, localOnly`), `usePatientScope()` (`scopeId`), `useQuery(["me"], api.getMe, { enabled: !app.localOnly, retry: false })`; `memberships` = `me.data.memberships` or a synthesized `[{ organization: me.data.organization ?? me.data.clinic, role: me.data.organizationRole }]`; local `clinicCode/notice`. Loading/empty/error branches as above; no error state for the join action.
- **Actions:** `"Request to join"` → `recordInterest()`: **local only** — `repo.recordConsent({ kind: "clinic_membership_interest", granted: true, patientScope: scopeId, detail: clinicCode ? "Clinic code provided locally: {code}" : "Interested in clinic membership" })` with errors swallowed (`.catch(() => undefined)`), then notice `"Interest recorded locally. Clinic teams unlock after organization governance approval — no data was sent."` (clinic.recorded) and clears the field. No API call, no navigation, no membership change. `"Try again"` → `me.refetch()`.
- **Edit guide:** change who sees the warning → the `can(app.role, "clinician_workspace")` line (capability names live in `@medora/medical-policy`, don't invent one here); change membership rendering → the `memberships` derivation + `memberships.map` `ListRow`; wire a real join request → replace `recordInterest` body **and** its notice copy together; change join form → last `Card` (`TextField` + `disabled` rule).
- **Watch out:** do not present `"Request to join"` as actually joining or sending anything — today it records local consent interest only, and copy must keep saying no data was sent. Clinic access must never expose patient/guest records without an explicit per-patient consent grant; joining must not upload local records.

### Consent history — `apps/mobile/app/(shared)/consent-history.tsx`
- **Route:** `/(shared)/consent-history` · **Role/gate:** no in-file check; read-only, current patient scope only.
- **Purpose:** newest-first list of consent events for the current profile plus the local audit log.
- **Layout tree:**
  ```
  Screen title="Consent history" (permissions.consentHistory)
         subtitle="{current.displayName} · Every consent granted or withdrawn on this device, newest first." (consent.subtitle; name prefix omitted if no current)
  ├─ consent list (one of):
  │  ├─ ErrorState body=errorMessage(consent.error) onRetry   [consent.isError — checked before loading]
  │  ├─ LoadingRows rows=3                                    [consent.isLoading]
  │  ├─ EmptyState "No consent events yet" / "Privacy acceptance, local-only mode and sharing choices are recorded here as you make them." (consent.emptyTitle/emptyBody)
  │  └─ ListRow × n  title=TitleCase(event.kind)
  │        subtitle=event.detail ?? ("Granted" | "Withdrawn") (consent.granted/withdrawn)
  │        meta=formatDateTime(event.createdAt)
  │        right=Badge "Granted" success | "Withdrawn" warning
  ├─ SectionTitle "Local audit log" (consent.audit)
  │    subtitle="Security-relevant actions on this device. No health content is logged." (consent.auditSub)
  └─ audit list (one of):
     ├─ LoadingRows rows=2                                    [audit.isLoading]
     ├─ EmptyState "No audit events" / "Exports, approvals and privacy actions appear here." (consent.auditEmpty/auditEmptyBody)
     └─ ListRow × n  title=TitleCase(event.action)
           subtitle="{TitleCase(actorRole)} · {entity}" (present parts)
           meta=formatDateTime(event.createdAt)
  ```
- **Components used:** `Screen, ErrorState, EmptyState, ListRow, Badge, SectionTitle` (+ `LoadingRows`).
- **Data & state:** `usePatientScope()` (`scopeId, current`), `useConsent(scopeId)` (sorted newest-first by `createdAt` string in `events` memo), `useQuery(["audit"], () => repo.listAudit(50))`. Consent has error/loading/empty/list; audit has loading/empty/list only — an audit error renders as the empty state. No local state, no mutations.
- **Actions:** none except `ErrorState` retry → `consent.refetch()`. Rows are not pressable; no navigation.
- **Edit guide:** change consent row → `events.map` `ListRow` props; change audit row/limit → `audit` query (`repo.listAudit(50)`) + its `map`; change headings → `Screen title/subtitle` and `SectionTitle` props; add filtering → filter `events` in the memo, don't mutate `consent.data`.
- **Watch out:** read-only by design — do not add grant/withdraw toggles here (consent changes belong to the flows that record them, e.g. Settings local-only, Sharing revoke). Audit/consent `detail` strings are shown verbatim; keep health content out of anything that writes `recordConsent`/`recordAudit` details.

### Support — `apps/mobile/app/(shared)/support.tsx`
- **Route:** `/(shared)/support` · **Role/gate:** no in-file check; works in local-only/demo (mail goes through the OS mail app).
- **Purpose:** version/policy/engine/role info, five safety FAQs (accordion), and email support / safety-concern reporting with a no-PHI warning.
- **Layout tree:**
  ```
  Screen title="Support" (shared.support)
         subtitle="Help, safety reporting and version information. Never include health records in support messages." (support.subtitle)
  ├─ ListRow "App version" (support.version)            subtitle=Constants.expoConfig.version ?? "development"
  ├─ ListRow "Medical policy version" (support.policy)  subtitle=POLICY_VERSION (@medora/medical-policy)
  ├─ ListRow "Engine state" (model.state)               subtitle=engineStateLabel(state)
  ├─ ListRow "Role" (doctor.role)  subtitle="{TitleCase(app.role)}{ · Local-only}{ · SYNTHETIC DEMO}"
  ├─ SectionTitle "Common questions" (support.faq)
  │  └─ Card onPress (accordion, one open at a time) × 5, key=question, accessibilityLabel=question
  │     ├─ Text title3 question
  │     └─ [open] Text muted answer
  │     Q/A (support.q1..q5 / a1..a5): "Why is AI unavailable?" · "Why must I confirm every extracted value?"
  │       "Does Medora diagnose or prescribe?" · "Where are my records stored?" · "What if this is an emergency?"
  ├─ SectionTitle "Contact support" (support.contact)
  └─ Card
     ├─ Badge warning "Do not include health records" (support.noPhi)
     ├─ TextField multiline "Message" (support.message) placeholder "Describe the issue without names, reports or values" (support.messagePlaceholder)
     ├─ Button "Email support" (support.send) disabled={!message.trim()}
     └─ Button secondary "Report a safety concern" (support.safety)   (never disabled)
  ```
- **Components used:** `Screen, ListRow, SectionTitle, Card, Badge, TextField, Button`.
- **Data & state:** `useApp()` (`role, localOnly, demoMode`), `useEngineStatus()` (`state`), `Constants.expoConfig` (`version`, `extra.supportEmail`), local `open` (question string | null), `message`. No queries; no loading/empty/error states (mail failures are swallowed).
- **Actions:** FAQ `Card` press → toggles `open` (tapping the open one closes it); `"Email support"` → `contact("Medora support")`, `"Report a safety concern"` → `contact("Medora safety concern")` (subjects hard-coded, not `t()`); `contact` opens `mailto:{extra.supportEmail || "support@medora.example"}?subject=…&body=…` via `Linking.openURL` (`.catch(() => undefined)`), body = user `message` + footer `App version / Role / Engine / Policy` + `"(No health records are attached automatically.)"`. No in-app navigation.
- **Edit guide:** add/edit a FAQ → the `faqs` array (`support.qN/aN` keys; `key` and accordion identity are the question text, so keep questions unique); change info rows → the four `ListRow`s at the top; change support address → app config `extra.supportEmail`, not this file (fallback `"support@medora.example"` is a placeholder); change mail footer → the template string in `contact`.
- **Watch out:** keep the no-PHI badge/subtitle/placeholder and the "no records attached" footer — the message body is whatever the user typed, so never auto-attach records, exports, or identifiers to the mailto. FAQ answers are safety claims (no diagnosis/prescribing, OCR confirmation, emergency redirection, no silent cloud model): do not soften them when editing copy.
