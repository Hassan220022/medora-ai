# Medora AI mobile — clinician (`(doctor)`) UI layouts

This documents every screen in `apps/mobile/app/(doctor)/` as it exists in source, so an agent can edit any of them without opening the whole tree first. All clinician screens are patient-isolated: data and AI context are scoped to one active patient (`patientScopeId`), AI output is always a source-linked draft, and nothing becomes an official/exportable record until the clinician edits, reviews, and approves it. Labels below are the English defaults passed to `t("key", "Default")` (react-i18next); to change copy, change both the default here in the route file and the locale entry for that key. Shared building blocks live in `apps/mobile/src/ui/components.tsx` (`Screen`, `Card`, `Button`, `Chip`, `TextField`, `SectionTitle`, `EmptyState`, `ErrorState`, `Skeleton`, `ListRow`, `Badge`, `Disclaimer`, `AiOutputView`, `LabTrendChart`, `ProgressBar`, `ToggleRow`, `SegmentedControl`) and `apps/mobile/src/features/common.tsx` (`EngineBanner`, `AiResultView`, `RoleGate`, `DemoSeedButton`, `LoadingRows`, `confirmAction`, `shareText`); data hooks/`repo`/`aiService`/`runAi` live in `apps/mobile/src/features/hooks.ts`. The medical disclaimer footer is **global**: `apps/mobile/app/_layout.tsx` (`RootNavigator`) renders `<Disclaimer compact />` under the `Stack` on every screen — never re-add it per page.

## Pages

| Page | Route | File | Tab bar |
|---|---|---|---|
| Clinician home | `/(doctor)` | `apps/mobile/app/(doctor)/index.tsx` | Tab: "Home" ⌂ |
| Patients | `/(doctor)/patients` | `apps/mobile/app/(doctor)/patients.tsx` | Tab: "Patients" ◉ |
| AI workspace | `/(doctor)/workspace` | `apps/mobile/app/(doctor)/workspace.tsx` | Tab: "AI workspace" ◐ |
| Settings | `/(doctor)/settings` | `apps/mobile/app/(doctor)/settings.tsx` | Tab: "Settings" ≡ |
| Verified profile | `/(doctor)/verified-profile` | `apps/mobile/app/(doctor)/verified-profile.tsx` | Hidden (`href: null`) |
| Patient directory | `/(doctor)/patient-directory` | `apps/mobile/app/(doctor)/patient-directory.tsx` | Hidden |
| New patient | `/(doctor)/create-patient` | `apps/mobile/app/(doctor)/create-patient.tsx` | Hidden |
| Patient context | `/(doctor)/patient-context?id=<scopeId>` | `apps/mobile/app/(doctor)/patient-context.tsx` | Hidden |
| Source document | `/(doctor)/source-viewer?id=<documentId>` | `apps/mobile/app/(doctor)/source-viewer.tsx` | Hidden |
| Review queue | `/(doctor)/review-queue` | `apps/mobile/app/(doctor)/review-queue.tsx` | Hidden |
| Consultation draft | `/(doctor)/consultation-draft` | `apps/mobile/app/(doctor)/consultation-draft.tsx` | Hidden |
| SOAP editor | `/(doctor)/soap-editor?id=<noteId>` | `apps/mobile/app/(doctor)/soap-editor.tsx` | Hidden |
| Reference library | `/(doctor)/reference-library` | `apps/mobile/app/(doctor)/reference-library.tsx` | Hidden |
| Report editor | `/(doctor)/report-editor[?id=<noteId>]` | `apps/mobile/app/(doctor)/report-editor.tsx` | Hidden |
| Approval and export | `/(doctor)/approval-export?id=<noteId>` | `apps/mobile/app/(doctor)/approval-export.tsx` | Hidden |

## Tab bar & gate — `apps/mobile/app/(doctor)/_layout.tsx`

- **Gate (applies to every page below):** `DoctorLayout` calls `can(app.role, "clinician_workspace")` from `@medora/medical-policy`. Only role `clinician` holds that capability (`guest`/`patient`/`admin` do not). If it fails, no tabs render at all — instead a `Screen` titled `t("doctor.title", "Doctor workspace")`, subtitle `"Guest and patient mode cannot enable doctor features."`, containing `<RoleGate capability="clinician_workspace">` (from `src/features/common.tsx`), which shows Badge `"Verified clinicians only"`, heading `"This area needs a verified clinician account"`, body `"Guest and patient mode cannot enable doctor features. Sign in and complete professional verification; access is enforced by role checks in the services, not only by hidden tabs."`, Button `"Sign in and verify"` → `/(onboarding)/sign-in`, Button (secondary) `"Continue as patient"` → replace `/(patient)`, and a compact `Disclaimer`. Note: the layout checks **role only** — it does not re-check `professionalStatus`/expiry; verification state is surfaced on the Verified profile page. No page in this group adds its own capability check.
- **Tabs:** expo-router `Tabs`, `headerShown: false`, active tint `theme.accent`, inactive `theme.textMuted`, bar `theme.surface`/`theme.border`, `minHeight: 56`, labels Manrope 500 12px. Four visible tabs via local `tab(title, glyph)` helper (glyph is a Manrope 600 `Text`, 18px — not an icon font): `index` "Home" ⌂ (`tabs.home`), `patients` "Patients" ◉ (`tabs.patients`), `workspace` "AI workspace" ◐ (`tabs.workspace`), `settings` "Settings" ≡ (`tabs.settings`). The other 11 routes are registered with `options={{ href: null }}` (reachable by `router.push`, no tab). A new route file must be registered here or it will appear as an extra tab.
- **Shared conventions:** every page root is `<Screen title subtitle>` (scrollable, `spacing[200]` padding, `spacing[200]` gap, heading5 title + body6 muted subtitle). Inline styles use `@medora/design-system` tokens (`spacing[...]`, `textStyles.*`, `radius.*`) and `useTheme()` colors; raw `Text` sets `fontFamily` explicitly (`Manrope_400Regular`/`500Medium`/`600SemiBold`). `Button` variants: `primary` (default) / `secondary` / `ghost` / `danger`, props `label, onPress, disabled, loading, style`. `Badge` tones: `neutral | success | warning | danger | accent`. `ListRow` props: `title, subtitle, meta, onPress, right`. `TextField` props: `label, value, onChangeText, placeholder, error, helper, multiline, editable, autoCapitalize`. Loading is `LoadingRows` (Skeleton rows) from `common.tsx`; errors are `ErrorState` with `onRetry`; empty lists are `EmptyState` with optional `actionLabel`/`onAction`. Confirmations use `confirmAction(title, body, confirmLabel, onConfirm)` (native `Alert`, "Cancel" built in).

### Clinician home — `apps/mobile/app/(doctor)/index.tsx`
- **Route:** `/(doctor)` (tab "Home") · **Role/gate:** clinician only, via `(doctor)/_layout.tsx` `can(role, "clinician_workspace")`; no extra check in file.
- **Purpose:** Dashboard — patient/draft counts, current patient, shortcuts, recent patients.
- **Layout tree:**
  ```
  Screen title="Clinician home" (doctor.homeTitle)
    subtitle="Patient-isolated local workspace. AI drafts require your review and signed approval before export as an official record." (doctor.homeSub)
  ├─ Badge "SYNTHETIC DEMO MODE" tone=warning            [only if app.demoMode]
  ├─ EngineBanner compact                                [common.tsx; ready vs unavailable state]
  ├─ View row (gap spacing[100])
  │   ├─ Card flex:1 — Text heading5 {activePatients.length} / Text body6 "Patients on this device" (doctor.patientsCount)
  │   └─ Card flex:1 — Text heading5 {pendingReview.length} / Text body6 "Drafts awaiting review" (doctor.pendingReview)
  ├─ ListRow "Current patient: {current.displayName}"    [only if current]
  │     subtitle="SYNTHETIC demo profile" | "All screens are scoped to this patient only" (doctor.isolated)
  ├─ View row wrap — Button "New patient" (doctor.newPatient) · Button secondary "Review queue" (doctor.reviewQueue)
  ├─ View row wrap — Button secondary "Consultation draft" (doctor.consultation) · Button secondary "Reference library" (doctor.references)
  ├─ SectionTitle "Recent patients" (doctor.recentPatients) actionLabel="Directory" (doctor.directory)
  ├─ LoadingRows rows=2 | EmptyState "No patients yet" | ListRow ×≤5 {displayName}
  │     EmptyState body="Create a patient scope to start an isolated local workspace. Use synthetic data until governance approves real data." action="New patient"
  │     ListRow subtitle="SYNTHETIC" | "Born {dateOfBirth}" | "Local patient scope" (doctor.localScope); meta=formatDateTime(createdAt)
  └─ DemoSeedButton                                      [common.tsx; renders only __DEV__ or demoMode]
  ```
- **Components used:** `Screen, Badge, Card, ListRow, Button, SectionTitle, EmptyState` (+ `EngineBanner, LoadingRows, DemoSeedButton` from `common.tsx`).
- **Data & state:** `useApp()` (`demoMode, profileId, set`), `usePatientScope()` → `{scopeId, current}`, `useNotes(scopeId)` (pending = `status === "ai_draft"`), `useQuery(["patientScopes", profileId], repo.listPatientScopes)` filtered `!archivedAt`. Loading: `LoadingRows` for patients only; no error state on this page (query error falls through to empty list); notes have no loading/error UI.
- **Actions:** Current-patient row → `patient-context?id=current.id` (does **not** re-set scope). "New patient" → `/(doctor)/create-patient`; "Review queue" → `/(doctor)/review-queue`; "Consultation draft" → `/(doctor)/consultation-draft`; "Reference library" → `/(doctor)/reference-library`; SectionTitle action "Directory" → `/(doctor)/patient-directory`; recent-patient row → `app.set({patientScopeId: p.id})` then `patient-context?id=p.id`.
- **Edit guide:** To change a shortcut, edit the two `View` button rows (label key + `router.push` target). To change counts, edit `pendingReview`/`activePatients` filters at top of `DoctorHome`. To show more recent patients, change `activePatients.slice(0, 5)`. Card numbers use `textStyles.heading5` + `theme.text`; captions `textStyles.body6` + `theme.textMuted`.
- **Watch out:** Counts are scope-bound — `pendingReview` counts only the **active** patient's `ai_draft` notes, while patient count is device-wide; don't relabel one as the other. Keep the synthetic/demo labeling. Disclaimer is global in `app/_layout.tsx` — do not add one here.

### Patients — `apps/mobile/app/(doctor)/patients.tsx`
- **Route:** `/(doctor)/patients` (tab "Patients") · **Role/gate:** clinician only via layout `clinician_workspace` gate.
- **Purpose:** Searchable list of active (non-archived) patient scopes; tapping one makes it the active patient.
- **Layout tree:**
  ```
  Screen title="Patients" (tabs.patients)
    subtitle="Each patient is an isolated scope. Switching patient clears AI context for the previous patient." (doctor.patientsSub)
  ├─ TextField label="Search patients" (doctor.searchPatients) placeholder="Name" (doctor.searchPlaceholder) autoCapitalize="words"
  ├─ Button "New patient" (doctor.newPatient)
  ├─ ErrorState | LoadingRows rows=3 | EmptyState | ListRow ×visible
  │     EmptyState title="No matching patients" (doctor.noMatch, if query) | "No patients yet" (doctor.noPatients)
  │       body="Create a patient scope to start an isolated local workspace." (doctor.noPatientsBody) action="New patient"
  │     ListRow title={displayName}
  │       subtitle=["SYNTHETIC"?, "Born {dateOfBirth}"?, notes].join(" · ") | "Local patient scope"
  │       meta="Since {formatDate(createdAt)}" (doctor.since)
  │       right=Badge "Active" (common.active) tone=accent   [only if p.id === scopeId]
  └─ Button secondary "Full patient directory" (doctor.directory)
  ```
- **Components used:** `Screen, TextField, Button, ErrorState, EmptyState, ListRow, Badge` (+ `LoadingRows`).
- **Data & state:** local `query` state; `useQuery(["patientScopes", app.profileId], repo.listPatientScopes)`; `visible` = non-archived + case-insensitive `displayName` contains query. `usePatientScope()` for active `scopeId`. Error → `ErrorState body=errorMessage(patients.error)` + retry `patients.refetch()`.
- **Actions:** Row tap → `app.set({patientScopeId: p.id})` + push `patient-context?id=p.id`. "New patient" (and empty-state action) → `/(doctor)/create-patient`. "Full patient directory" → `/(doctor)/patient-directory`.
- **Edit guide:** To change search behavior, edit the `visible` `useMemo` filter. To change row text, edit the `subtitle` array join / `meta` template. Archived patients are excluded here by design — that toggle lives in patient-directory, don't add it here without mirroring copy.
- **Watch out:** Patient isolation — the scope switch (`app.set({patientScopeId})`) must happen before navigation so downstream AI/retrieval never sees the previous patient; keep that order in `open()`.

### AI workspace — `apps/mobile/app/(doctor)/workspace.tsx`
- **Route:** `/(doctor)/workspace` (tab "AI workspace") · **Role/gate:** clinician only via layout gate; generation additionally requires a selected patient (`disabled={!current …}`).
- **Purpose:** Generate a source-grounded summary / SOAP draft / visit-questions draft for the active patient and save it as an `ai_draft` note.
- **Layout tree:**
  ```
  Screen title="AI workspace" (tabs.workspace)
    subtitle="Source-grounded drafts for the current patient only. Every draft needs clinician review and approval." (doctor.workspaceSub)
  ├─ ListPatientBanner (local component) | EmptyState
  │     Card: Text title2 "Current patient: {name}" + " (SYNTHETIC)" if synthetic; Button ghost "Switch patient" (doctor.switchPatient)
  │     EmptyState title="Select a patient first" (doctor.selectPatient)
  │       body="AI work is scoped to one patient at a time to prevent cross-patient leakage." (doctor.selectPatientBody) action="Patients" (tabs.patients)
  ├─ Card
  │   ├─ Badge tone=accent "{confirmed.length} confirmed values · {documents.length} Records · {medications.length} medications"
  │   │     (visitPrep.values / tabs.records / visitPrep.meds)
  │   └─ Text body6 "Only confirmed values and retrieved sources are used. Without relevant sources the model abstains instead of inventing citations." (doctor.workspaceGrounding)
  ├─ SegmentedControl<Task> accessibilityLabel="AI task" (doctor.task)
  │     options: "Summary"=summary (doctor.taskSummary) · "SOAP draft"=soap (doctor.taskSoap) · "Questions"=questions (doctor.taskQuestions)
  ├─ TextField multiline
  │     label="Encounter notes" (doctor.encounterText, soap) | "Clinical context (optional)" (doctor.context)
  │     placeholder="Subjective findings, examination, your assessment prompts…" (doctor.encounterPlaceholder, soap)
  │               | "What should this draft focus on?" (doctor.contextPlaceholder)
  ├─ EngineBanner compact
  ├─ Button "Generate draft" (doctor.generate) loading=busy disabled={!current || (task==="soap" && !context.trim())}
  ├─ AiResultView result                                 [common.tsx: red_flag → RedFlagBanner; engine_unavailable → ErrorState; ok → AiOutputView]
  ├─ View gap spacing[100]                               [only if draftBody() non-null, i.e. result.status==="ok"]
  │   ├─ Badge "Draft saved — awaiting your review" (doctor.draftSaved) tone=warning   [if savedNoteId]
  │   ├─ Text accessibilityRole=alert {error}              [if error]
  │   ├─ Button secondary "Save as draft" (doctor.saveDraft) disabled={!!savedNoteId}
  │   └─ Button secondary "Open in review queue" (doctor.openReview)  [if savedNoteId]
  ├─ SectionTitle "Shortcuts" (doctor.shortcuts)
  ├─ Button secondary "Consultation draft" (doctor.consultation)
  └─ Button secondary "Reference library" (doctor.references)
  ```
- **Components used:** `Screen, Badge, Button, Card, EmptyState, SectionTitle, SegmentedControl, TextField` (+ `AiResultView, EngineBanner`); local `ListPatientBanner` at bottom of file.
- **Data & state:** `usePatientScope()`, `useObservations(scopeId)` (only `validationState === "confirmed"` are sent), `useMedications(scopeId)`, `useDocuments(scopeId)` (counts only); local `task: "summary"|"soap"|"questions"`, `context`, `busy`, `result: AiResult|null`, `savedNoteId`, `error`. No list loading/error states — counts render as 0 while queries load. Save error → inline alert text, fallback `"Could not save this draft."`.
- **Actions:** "Switch patient"/empty-state action → `/(doctor)/patients`. "Generate draft" → `runAi(() => aiService.clinicianSummary | soapDraft | visitQuestions)` with `{role, locale, patientScope: scopeId, modelId, observations: confirmed, notesText/encounterText/concerns}`. "Save as draft" → `repo.upsertNote({kind: soap|visit_questions|visit_summary, status: "ai_draft", sourceIds: result.output.sourceIds, policyVersion: POLICY_VERSION, …})`, invalidate `["notes", scopeId]`. "Open in review queue" → `/(doctor)/review-queue`. Shortcuts → consultation-draft / reference-library.
- **Edit guide:** To add/rename a task, edit `type Task`, the `SegmentedControl` `options`, the `generate()` ternary, and the `kind` mapping in `saveDraft()`. To change what text gets saved, edit `draftBody()` (flattens `note_draft`/`visit_questions`/`explanation` outputs). Field label/placeholder switch on `task === "soap"` in the `TextField` props.
- **Watch out:** Honest engine states — never bypass `runAi`/`AiResultView`: `engine_unavailable` must show "no answer generated", never a fabricated draft, and there is no cloud fallback. Only confirmed observations may be passed; keep `patientScope: scopeId` on every call (cross-patient leakage). Saved notes must stay `status: "ai_draft"` with `sourceIds` + `policyVersion` — approval happens later, not here.

### Settings — `apps/mobile/app/(doctor)/settings.tsx`
- **Route:** `/(doctor)/settings` (tab "Settings") · **Role/gate:** clinician only via layout gate.
- **Purpose:** Clinician account hub — role/status badge, links to profile/library/shared settings, mode switch, sign out.
- **Layout tree:**
  ```
  Screen title="Settings" (tabs.settings) subtitle="Clinician account and workspace settings." (doctor.settingsSub)
  ├─ Badge tone=accent "Role: {titleCase(app.role)}" + " · {titleCase(app.professionalStatus)}" if set   (doctor.role)
  ├─ EngineBanner compact
  ├─ SectionTitle "Account" (doctor.account)
  ├─ ListRow ×7 (from local `links` array)
  │     "Verified profile" / "Professional status, jurisdiction, expiry" → /(doctor)/verified-profile
  │     "Reference library" / "Licensed packs, versions, expiry" → /(doctor)/reference-library
  │     "App settings" / "Theme, language, model, storage, security" → /(shared)/settings
  │     "Model manager" / "Download, verify, load or remove the on-device model" → /(shared)/model-manager
  │     "Security" / "Biometric lock and vault keys" → /(shared)/security
  │     "Clinic membership" / "Organization and team access" → /(shared)/clinic-membership
  │     "Support" / "Help, safety reporting, version" → /(shared)/support
  ├─ Button secondary "Switch to patient mode" (doctor.patientMode)
  ├─ Button ghost "Sign out" (profile.signOut)
  └─ DemoSeedButton
  ```
- **Components used:** `Screen, Badge, SectionTitle, ListRow, Button` (+ `EngineBanner, DemoSeedButton, confirmAction`).
- **Data & state:** `useApp()` only (`role, professionalStatus, set`); no queries, no loading/error/empty states. `auth` imported defensively from `src/api/auth` (`typeof auth.signOut === "function"` check).
- **Actions:** Each `ListRow` → `router.push(link.route)`. "Switch to patient mode" → `router.replace("/(patient)")` (role unchanged). "Sign out" → `confirmAction("Sign out?", "Local records stay encrypted on this device. Doctor features lock until you sign in and verify again.", "Sign out", …)` → `auth.signOut()` (best-effort), `app.set({role: "guest", professionalStatus: null})`, `router.replace("/(patient)")`.
- **Edit guide:** To add/remove a settings link, edit the `links` array (`title`/`subtitle` i18n keys + `route`) — rows render from it. Badge text is built inline from `app.role`/`app.professionalStatus`. Sign-out copy keys: `profile.signOutTitle/signOutBody/signOut`.
- **Watch out:** Sign-out must reset `role` to `"guest"` and clear `professionalStatus` (that's what re-locks the doctor gate); "Switch to patient mode" deliberately does not. Don't merge the two actions.

### Verified profile — `apps/mobile/app/(doctor)/verified-profile.tsx`
- **Route:** `/(doctor)/verified-profile` (hidden, from Settings) · **Role/gate:** clinician only via layout gate; page itself displays verification status, it does not enforce it.
- **Purpose:** Show professional verification status, jurisdiction, expiry; route to (re)submit verification when not verified.
- **Layout tree:**
  ```
  Screen title="Verified profile" (doctor.verifiedProfile)
    subtitle="Verification is checked against an authoritative register or manual review. It does not by itself establish regulatory authorization." (doctor.verifiedSub)
  ├─ Card
  │   ├─ Badge {titleCase(statusValue)} tone=success if "verified" | warning if "pending" | neutral otherwise
  │   ├─ Text title2 {me.displayName ?? me.name ?? profile.displayName ?? "Clinician" (doctor.clinician)}
  │   ├─ Text body6 muted {me.email}                       [if present]
  │   ├─ LoadingRows rows=2                                [if status.isLoading || me.isLoading]
  │   └─ Text body6 offline/error message                  [if status.isError || me.isError]
  │         "Offline — status cannot be refreshed. Doctor access follows the last verified status within its expiry." (verification.offline)
  │         | "Account details could not be loaded. Local workspace data is unaffected." (doctor.profileError)
  ├─ ListRow "Licensing jurisdiction" (verification.jurisdiction) subtitle={status.jurisdiction ?? "Not recorded" (common.notRecorded)}
  ├─ ListRow "Verification expiry" (doctor.expiry) subtitle={formatDate(status.expiresAt) ?? "Not recorded"}
  ├─ ListRow "Role" (doctor.role) subtitle={titleCase(app.role)}
  ├─ Button secondary "Refresh status" (verification.refresh)
  └─ Button "Submit verification" (verification.submitTitle)   [only if statusValue !== "verified"]
  ```
- **Components used:** `Screen, Card, Badge, ListRow, Button` (+ `LoadingRows`).
- **Data & state:** `useQuery(["me"], api.getMe, retry:false)`, `useQuery(["professionalStatus"], api.getProfessionalStatus, retry:false)` (from `src/api/client`), `useQuery(["profile", app.profileId], repo.getProfile)`; `statusValue = status.data?.status ?? app.professionalStatus ?? "not_submitted"`. Errors degrade to inline text (offline vs generic via `isOfflineError`), never a blocking `ErrorState`.
- **Actions:** "Refresh status" → `status.refetch(); me.refetch()`. "Submit verification" → `/(onboarding)/verification-status`.
- **Edit guide:** Badge tone mapping is the inline ternary on `statusValue`. To show another field, add a `ListRow` reading `status.data?.…`/`me.data?.…` with `"Not recorded"` fallback. Status precedence (server → store → `"not_submitted"`) is the `statusValue` line.
- **Watch out:** Keep the subtitle's "does not by itself establish regulatory authorization" caveat and the offline wording (access follows last verified status within expiry) — do not present cached status as freshly verified.

### Patient directory — `apps/mobile/app/(doctor)/patient-directory.tsx`
- **Route:** `/(doctor)/patient-directory` (hidden; from Home "Directory" and Patients "Full patient directory") · **Role/gate:** clinician only via layout gate.
- **Purpose:** Full alphabetical directory of patient scopes including archived ones, with archive action.
- **Layout tree:**
  ```
  Screen title="Patient directory" (doctor.directory)
    subtitle="All patient scopes on this device, including archived ones." (doctor.directorySub)
  ├─ TextField label="Search patients" (doctor.searchPatients) autoCapitalize="words"   [no placeholder]
  ├─ ToggleRow title="Show archived patients" (doctor.showArchived) value=showArchived
  ├─ Button "New patient" (doctor.newPatient)
  └─ ErrorState | LoadingRows rows=3 | EmptyState | ListRow ×visible (sorted by displayName)
        EmptyState title="No matching patients" (doctor.noMatch)
          body="Adjust the search or create a new patient scope." (doctor.directoryEmpty) action="New patient"
        ListRow title={displayName}
          subtitle=["SYNTHETIC"?, "Archived" (doctor.archived)?, "Born {dateOfBirth}"?].join(" · ") | "Local patient scope"
          meta={formatDate(createdAt)}
          right=Badge "Active" tone=accent            [if p.id === scopeId]
              | Button ghost "Archive" (doctor.archive)   [else if !p.archivedAt]
              | (nothing)                              [archived, not active]
  ```
- **Components used:** `Screen, TextField, ToggleRow, Button, ErrorState, EmptyState, ListRow, Badge` (+ `LoadingRows, confirmAction`).
- **Data & state:** local `query`, `showArchived` (default `false`); same `["patientScopes", app.profileId]` query as Patients; `visible` filters archived unless toggled, name search, `localeCompare` sort. Error → `ErrorState` + retry.
- **Actions:** Row tap → `app.set({patientScopeId: p.id})` + `patient-context?id=p.id` (works for archived rows too). "Archive" → `confirmAction("Archive patient?", "The patient scope is hidden from active lists. Records stay encrypted on this device and can be restored from the directory.", "Archive", …)` → `repo.archivePatientScope(p.id)`, invalidate `["patientScopes"]`. "New patient" → `/(doctor)/create-patient`.
- **Edit guide:** Sort/filter logic is the `visible` `useMemo`. The right-side control is a 3-way ternary on the `ListRow` `right` prop — active badge wins over Archive. Note there is no un-archive/restore button in source despite the confirm copy saying "can be restored from the directory"; adding one means a new `repo` call, not just UI.
- **Watch out:** Archive hides, never deletes — keep copy honest about records staying encrypted on device. Archiving the active patient is prevented only by the badge replacing the button; don't reintroduce an Archive button on the active row.

### New patient — `apps/mobile/app/(doctor)/create-patient.tsx`
- **Route:** `/(doctor)/create-patient` (hidden) · **Role/gate:** clinician only via layout gate.
- **Purpose:** Create an isolated local patient scope (name, optional DOB/notes) and open it.
- **Layout tree:**
  ```
  Screen title="New patient" (doctor.newPatient)
    subtitle="Creates an isolated local scope. Records, AI context and retrieval never cross patient boundaries." (doctor.createSub)
  ├─ Badge "SYNTHETIC DEMO MODE — use synthetic patients only" tone=warning   [only if app.demoMode]
  ├─ Card
  │   ├─ TextField label="Patient display name" (doctor.patientName) autoCapitalize="words" error={errors.displayName}
  │   ├─ TextField label="Date of birth (optional)" (doctor.dob) placeholder="YYYY-MM-DD" autoCapitalize="none"
  │   │     helper="Stored only in the encrypted local vault." (doctor.dobHelper) error={errors.dateOfBirth}
  │   ├─ TextField multiline label="Scope notes (optional)" (doctor.scopeNotes)
  │   │     placeholder="e.g. Referred for lab review" (doctor.scopeNotesPlaceholder)
  │   ├─ Text accessibilityRole=alert {error}               [if submit error]
  │   └─ Button "Create patient scope" (doctor.create) loading=busy
  └─ Text body6 muted "Synthetic data only until clinical and data governance approve real patient data on this device." (doctor.createNote)
  ```
- **Components used:** `Screen, Badge, Card, TextField, Button`.
- **Data & state:** react-hook-form + zod (`schema` at top of file): `displayName` min 2 (`"Enter the patient's display name"`), `dateOfBirth` regex `^\d{4}-\d{2}-\d{2}$` (`"Use YYYY-MM-DD"`, optional/empty allowed), `notes` max 500. Local `busy`, `error` (fallback `"Could not create this patient scope."`). No queries.
- **Actions:** "Create patient scope" → `handleSubmit(create)` → `repo.createPatientScope({ownerProfileId: app.profileId ?? "clinician-local", displayName, dateOfBirth?, notes?, createdAt: nowIso()})`, invalidate `["patientScopes"]`; if `scope.id` → `app.set({patientScopeId: scope.id})` + `router.replace(patient-context?id=scope.id)`, else `router.replace("/(doctor)/patients")`.
- **Edit guide:** To add a field, extend the zod `schema`, `defaultValues`, add a `Controller`+`TextField` in the `Card`, and pass it in `createPatientScope`. Validation messages are hardcoded English in the schema (not i18n keys). Trimming/empty-to-`undefined` happens in `create()`.
- **Watch out:** Synthetic-data-only framing (demo badge + footer note) must stay until governance approves real data. DOB is PHI — helper copy promises encrypted-vault-only storage; don't add fields that log or sync it elsewhere.

### Patient context — `apps/mobile/app/(doctor)/patient-context.tsx`
- **Route:** `/(doctor)/patient-context?id=<scopeId>` (hidden; `id` falls back to `app.patientScopeId`) · **Role/gate:** clinician only via layout gate.
- **Purpose:** One patient's hub — summary badges, jump-offs to workspace/draft/queue, and Overview/Records/Values/Notes sections.
- **Layout tree:**
  ```
  Screen title={p.displayName ?? "Patient context" (doctor.patientContext)}
    subtitle="Isolated scope — retrieval and AI context use this patient only." (doctor.contextSub)
    [no patientId → Screen title="Patient context" + EmptyState "Select a patient first" /
      "AI work is scoped to one patient at a time." action="Patients"]
  ├─ LoadingRows rows=2 | Card | EmptyState "Patient not found" (doctor.patientNotFound)
  │     Card:
  │       View row wrap: Badge "SYNTHETIC" warning? · Badge "Archived" neutral?
  │         · Badge accent "{documents.length} Records" (tabs.records)
  │         · Badge accent "{confirmed.length} confirmed values" (visitPrep.values)
  │         · Badge warning "{pendingDrafts.length} drafts awaiting review" (doctor.pendingReview)? [if >0]
  │       Text body6 muted "Born {dateOfBirth}"? · Text body6 {notes}?
  │       Button secondary "Set as active patient" (doctor.setActive)
  │     EmptyState body="This scope does not exist on this device." (doctor.patientNotFoundBody) action="Patients"
  ├─ View row wrap — Button "AI workspace" (tabs.workspace) · Button secondary "Consultation draft" (doctor.consultation)
  ├─ Button secondary "Review queue" (doctor.reviewQueue)
  ├─ SegmentedControl<Tab> accessibilityLabel="Patient sections" (doctor.contextTabs)
  │     options: "Overview"=overview (doctor.overview) · "Records"=documents (tabs.records)
  │              · "Values"=values (doctor.values) · "Notes"=notes (doctor.notes)
  └─ Tab body:
      overview:  SectionTitle "Medications" (profile.medications)
                 EmptyState "No medications listed" (medications.emptyTitle) / "No medication records in this scope." (doctor.noMedsBody)
                   | ListRow "{name} {strength}" subtitle="{form} · {scheduleText}"        [not tappable]
                 SectionTitle "Recent documents" (doctor.recentDocuments)
                 ListRow ×≤3 {title} subtitle="{documentKindLabel(kind)} · {formatDate(importedAt)}"
                   meta={extractionStateLabel(extractionState)}                              [no empty state here]
      documents: EmptyState "No documents yet" (records.emptyTitle) / "Import authorized records for this patient from the scanner." (doctor.noDocsBody)
                   | ListRow {title} subtitle="{documentKindLabel(kind)} · {pageCount} page(s)" (records.pages) meta={extractionStateLabel}
      values:    EmptyState "No confirmed values yet" (lab.emptyTitle) / "Values appear after extraction review confirmation." (doctor.noValuesBody)
                   | ListRow "{name}: {value} {unit}" subtitle={formatDate(observedAt) | provenance}
                     right=Badge {flagLabel(flagObservation(o))} tone={flagTone(...)}
      notes:     EmptyState "No notes yet" (doctor.noNotes) / "AI drafts and approved notes for this patient appear here." (doctor.noNotesBody)
                   | ListRow "{titleCase(kind)} — {titleCase(status)}" subtitle={body.slice(0,120)} meta={formatDate(updatedAt)}
  ```
- **Components used:** `Screen, Card, Badge, Button, EmptyState, ListRow, SectionTitle, SegmentedControl` (+ `LoadingRows`).
- **Data & state:** `patientId = params.id ?? app.patientScopeId ?? ""`; `useQuery(["patientScope", patientId], repo.getPatientScope, enabled: !!patientId)`; `useDocuments/useObservations/useMedications/useNotes(patientId)`; local `tab`. Derived: `confirmed` observations, `pendingDrafts` (`ai_draft`). Sub-queries have no loading/error UI — sections just render empty until data lands; patient query error renders as "Patient not found".
- **Actions:** "Set as active patient" → `app.set({patientScopeId: patientId})` (no navigation). "AI workspace"/"Consultation draft"/"Review queue" → set scope first, then push respective route. Document rows (overview + records) → `source-viewer?id=d.id`. Note rows → `report-editor?id=n.id` if `kind === "report"`, else `soap-editor?id=n.id`.
- **Edit guide:** Tabs are the `Tab` type + `SegmentedControl` options + four `{tab === "…" && …}` blocks; add a section in all three places. Recent-documents cap is `.slice(0, 3)`. Badge row is inside the header `Card`; counts come from the hooks above. Note-editor routing rule (`report` vs everything else) is duplicated in review-queue and approval-export — change all three together.
- **Watch out:** Everything must stay keyed to `patientId` from params — do not silently substitute the active scope for document/note lists (isolation). The three jump-off buttons set the active scope before navigating because workspace/draft/queue read `usePatientScope()`, not params; keep that. Values tab shows **confirmed** observations only; flags are deterministic `flagObservation` from `@medora/contracts`, not model output.

### Source document — `apps/mobile/app/(doctor)/source-viewer.tsx`
- **Route:** `/(doctor)/source-viewer?id=<documentId>` (hidden) · **Role/gate:** clinician only via layout gate.
- **Purpose:** Show the original source document (image preview or vault placeholder) plus evidence spans linking extracted values to page/source text.
- **Layout tree:**
  ```
  Screen title={doc.title} subtitle="{documentKindLabel(kind)} · Original source — verify every cited value here" (doctor.sourceSub)
    [no id → title="Source document" (doctor.sourceViewer) + EmptyState "No document selected" (preview.missing) /
      "Open a source from a patient context or draft citation." (doctor.sourceMissingBody) action="Patients"]
    [loading → LoadingRows rows=3; error/missing doc → ErrorState fallback "Source document not found in the local vault." + retry]
  ├─ View row wrap: Badge {extractionStateLabel} tone=success if "confirmed" else warning
  │                 · Badge neutral "{pageCount} page(s)" (records.pages) · Badge neutral {formatDateTime(importedAt)}
  ├─ Image {uri: doc.vaultPath} height 460 radius.lg resizeMode="contain"
  │     accessibilityLabel="Scanned document preview" (preview.imageLabel)
  │     [only if mimeType startsWith "image/" && vaultPath && !imageFailed]
  │   | Card: Text title2 "PDF stored in encrypted vault" (preview.pdfTitle) | "File stored in encrypted vault" (preview.fileTitle)
  │           Text body6 muted "The original stays encrypted in the vault. Evidence spans below link each extracted value to its page and source text." (doctor.sourceBody)
  │           Text caption5 muted "SHA-256: {sha256.slice(0,16)}… · {mimeType}"
  ├─ SectionTitle "Evidence spans" (doctor.evidence)
  ├─ EmptyState "No values extracted" (preview.noValues) / "No extracted values reference this document yet." (doctor.noEvidenceBody)
  │   | ListRow "{name}: {value} {unit}" subtitle={referenceRangeText(referenceLow, referenceHigh, unit)}
  │       meta="Page {sourceSpan.page+1} · “{sourceSpan.text}” · {validationState}" (review.page)
  │          | "{validationState} · {provenance}"        [when no sourceSpan]
  │       right=Badge {flagLabel(flagObservation(o))} tone={flagTone(...)}
  └─ Button secondary "Open extraction review" (preview.review)
  ```
- **Components used:** `Screen, Badge, Card, EmptyState, ErrorState, ListRow, SectionTitle, Button` (+ `LoadingRows`); RN `Image`.
- **Data & state:** `useQuery(["document", id], repo.getDocument)`, `useQuery(["documentObservations", id], repo.listObservationsForDocument)`; local `imageFailed` (image `onError` falls back to the vault Card). Observations query has no loading/error UI.
- **Actions:** "Open extraction review" → `/(patient)/extraction-review?documentId=id` (crosses into the patient group). Evidence rows are not tappable.
- **Edit guide:** Image-vs-placeholder decision is `isImage && doc.vaultPath && !imageFailed`. Preview height/radius are inline (`height: 460`, `radius.lg`, `theme.surfaceMuted`). Evidence meta format is the `o.sourceSpan` ternary in the `ListRow`.
- **Watch out:** Source-linked verification is the point of this page — keep page number + quoted source text + `validationState` visible, and keep the original in the encrypted vault (no external URLs/sharing of `vaultPath`). Unconfirmed values must keep their warning-toned state, not look confirmed.

### Review queue — `apps/mobile/app/(doctor)/review-queue.tsx`
- **Route:** `/(doctor)/review-queue` (hidden) · **Role/gate:** clinician only via layout gate.
- **Purpose:** Filterable list of the active patient's notes by status; open in editor or approve in place.
- **Layout tree:**
  ```
  Screen title="Review queue" (doctor.reviewQueue)
    subtitle="{current.displayName} · AI drafts stay drafts until you edit and approve them." (doctor.reviewSub)
  ├─ View row wrap — Chip ×5 from FILTERS=["ai_draft","clinician_edited","approved","exported","all"]
  │     label={titleCase(f)} except "all" → "All" (records.all); selected={filter===f}
  └─ ErrorState | LoadingRows rows=3 | EmptyState | ListRow ×visible (updatedAt desc)
        EmptyState title="Nothing in this queue" (doctor.queueEmpty)
          body="Generate a draft in the AI workspace or consultation draft; it lands here for review." (doctor.queueEmptyBody)
          action="AI workspace" (tabs.workspace)
        ListRow title="{titleCase(kind)} — {titleCase(status)}" subtitle={body.slice(0,160)}
          meta="{formatDateTime(updatedAt)} · {sourceIds.length} sources (chat.sources)" + " · {modelRevision}" if present
          right=Button secondary "Approve" (doctor.approve)     [status ai_draft | clinician_edited]
              | Badge {titleCase(status)} tone=success if approved else neutral
  ```
- **Components used:** `Screen, Chip, ErrorState, EmptyState, ListRow, Button, Badge` (+ `LoadingRows, confirmAction`).
- **Data & state:** `useNotes(scopeId)` for active patient, `usePatientScope()` for subtitle name; local `filter` default `"ai_draft"`. Error → `ErrorState` + retry `notes.refetch()`.
- **Actions:** Chip → `setFilter`. Row tap → editor (`report-editor` if `kind==="report"` else `soap-editor`, `?id=note.id`). "Approve" → `confirmAction("Approve this draft?", "Approval signs this note under your clinician account. Only approved notes can be exported as an official record.", "Approve", …)` → `repo.updateNoteStatus(id, "approved", app.profileId ?? "clinician")`, invalidate `["notes", scopeId]`. Empty-state action → `/(doctor)/workspace`.
- **Edit guide:** Filters are the `FILTERS` const + default `useState("ai_draft")`. Row preview length is `body.slice(0, 160)`; meta composition is the template literal. Approve-button visibility is the `right` ternary on status.
- **Watch out:** Approval here signs the note **without** opening the editor — the confirm dialog copy is the only safeguard, keep it explicit. Queue is active-patient only; subtitle names that patient so drafts aren't approved under the wrong scope. Export still requires the approval-export page (review toggle) — approving here does not export.

### Consultation draft — `apps/mobile/app/(doctor)/consultation-draft.tsx`
- **Route:** `/(doctor)/consultation-draft` (hidden) · **Role/gate:** clinician only via layout gate. (No patient-selected guard in source — it uses whatever `scopeId` resolves to; see Watch out.)
- **Purpose:** Turn the clinician's encounter notes into a SOAP draft or visit summary via the on-device model, then save as `ai_draft`.
- **Layout tree:**
  ```
  Screen title="Consultation draft" (doctor.consultation)
    subtitle="{current.displayName} · Draft from your encounter notes and confirmed records. You review, edit and approve before anything is official." (doctor.consultationSub)
  ├─ SegmentedControl<DraftKind> accessibilityLabel="Draft type" (doctor.draftKind)
  │     options: "SOAP draft"=soap (doctor.taskSoap) · "Visit summary"=visit_summary (doctor.taskSummary)
  ├─ Card
  │   ├─ TextField multiline label="Encounter notes" (doctor.encounterText)
  │   │     placeholder="Subjective findings, examination, your assessment prompts…" (doctor.encounterPlaceholder)
  │   │     helper="Your words stay the source of truth. The model structures; it does not diagnose or prescribe." (doctor.encounterHelper)
  │   │     error={errors.encounterText}
  │   └─ TextField label="Focus (optional)" (doctor.focus) placeholder="e.g. Diabetes review" (doctor.focusPlaceholder)
  ├─ EngineBanner compact
  ├─ Button "Generate draft" (doctor.generate) loading=busy
  ├─ AiResultView result
  └─ View gap spacing[100]                                  [only if body() non-null]
      ├─ Badge "Draft saved — awaiting your review" (doctor.draftSaved) tone=warning   [if savedId]
      ├─ Text accessibilityRole=alert {error}                 [if error]
      ├─ Button secondary "Save as draft" (doctor.saveDraft) disabled={!!savedId}
      └─ Button "Open in editor" (doctor.openEditor)          [if savedId]
  ```
- **Components used:** `Screen, SegmentedControl, Card, TextField, Button, Badge` (+ `AiResultView, EngineBanner`).
- **Data & state:** react-hook-form + zod: `encounterText` min 10 (`"Add brief encounter notes (at least 10 characters)"`), `focus` optional. `usePatientScope()`, `useObservations(scopeId)` → confirmed only. Local `kind: "soap"|"visit_summary"` (default `"soap"`), `busy`, `result`, `savedId`, `error` (save fallback `"Could not save this draft."`).
- **Actions:** "Generate draft" → `handleSubmit(generate)`: builds `notesText` = optional `"Focus: {focus}"` + encounter text, then `runAi(() => aiService.soapDraft({…, encounterText: notesText}) | aiService.clinicianSummary({…, notesText}))` with `{role, locale, patientScope: scopeId, observations: confirmed, modelId}`. "Save as draft" → `repo.upsertNote({kind, status: "ai_draft", sourceIds, policyVersion: POLICY_VERSION, …})`, invalidate `["notes", scopeId]`. "Open in editor" → `soap-editor?id=savedId` (always SOAP editor, even for `visit_summary`).
- **Edit guide:** Draft kinds are `type DraftKind` + segmented options + `generate()` branch; saved `kind` is the same state value. Saved text flattening is `body()` (`note_draft` sections / `explanation` summary+items). Min-length and message live in the zod `schema`.
- **Watch out:** Keep the helper copy ("model structures; it does not diagnose or prescribe") and confirmed-values-only input. Unlike workspace, there is no `!current` disable/empty state here — `scopeId` can fall back to profile/guest scope via `usePatientScope()`; if you add a guard, mirror workspace's "Select a patient first" EmptyState. Honest engine-unavailable rendering comes from `AiResultView` — don't add a fallback draft.

### SOAP editor — `apps/mobile/app/(doctor)/soap-editor.tsx`
- **Route:** `/(doctor)/soap-editor?id=<noteId>` (hidden) · **Role/gate:** clinician only via layout gate; approved/exported notes are read-only (`editable={!approved}`).
- **Purpose:** Edit a note as four SOAP sections, save clinician edits, or approve and move to export.
- **Layout tree:**
  ```
  Screen title="SOAP editor" (doctor.soapEditor)
    subtitle="{titleCase(kind)} · {titleCase(status)} · Updated {formatDateTime(updatedAt)}" (doctor.updated)
    [no id → EmptyState "No note selected" (doctor.noNoteSelected) / "Open a draft from the review queue." (doctor.noNoteBody) action="Review queue"]
    [loading/sections unseeded → LoadingRows rows=4; error/no note → ErrorState fallback "Note not found." + retry]
  ├─ View row wrap: Badge "AI draft — not official" (doctor.aiDraftBadge, if ai_draft) | {titleCase(status)}
  │                   tone=success if approved/exported else warning
  │                 · Badge accent "{sourceIds.length} sources" (chat.sources)? [if any]
  │                 · Badge warning "Unsaved edits" (doctor.unsaved)? [if dirty]
  │                 · Badge success "Saved" (doctor.saved)? [if saved && !dirty]
  ├─ Card                                          [only if sourceIds.length]
  │   ├─ Text body6 muted "Source IDs: {sourceIds.join(", ")}" (doctor.sourceIds)
  │   └─ Text body6 muted "Verify each claim against its source document before approving." (doctor.verifySources)
  ├─ TextField multiline ×4, labels from SECTIONS=["Subjective","Objective","Assessment","Plan"]
  │     label=t("doctor.soap.{section.toLowerCase()}", section) editable={!approved}
  │     placeholder Assessment: "Your clinical assessment — the model does not diagnose" (doctor.assessmentPlaceholder)
  │                 Plan: "Your plan — the model does not prescribe" (doctor.planPlaceholder); Subjective/Objective: ""
  ├─ Text accessibilityRole=alert {error}           [if error]
  └─ if !approved:
  │     Button secondary "Save clinician edits" (doctor.saveEdits) loading=busy disabled={!dirty}
  │     Button "Approve and export" (doctor.approveExport) loading=busy
  │   else:
  │     Button "Open approval and export" (doctor.openExport)
  ```
- **Components used:** `Screen, Badge, Card, TextField, Button, EmptyState, ErrorState` (+ `LoadingRows, confirmAction`).
- **Data & state:** `useQuery(["note", id], repo.getNote, enabled: !!id)`; local `sections` seeded **once** from `parseSections(note.body)` during render (headings matched case-insensitively, optional colon; no headings → whole body into Subjective), `busy`, `error` (fallback `"Could not save this note."`), `saved`. `body` re-serialized as `"{Section}\n{text}"` joined by blank lines; `dirty` = differs from stored body. Note: this editor is also the landing editor for non-report kinds (visit_summary, visit_questions) — their text lands in Subjective.
- **Actions:** "Save clinician edits" → `save("clinician_edited")`: `repo.upsertNote({...note, body, status, updatedAt: nowIso()})`, invalidate `["note", id]` + `["notes", scopeId]`. "Approve and export" → `confirmAction("Approve this draft?", "Approval signs this note under your clinician account. Only approved notes can be exported as an official record.", "Approve", …)` → `save("approved")` (also `repo.updateNoteStatus(id, "approved", app.profileId ?? "clinician")`) then push `approval-export?id=id`. Approved state button → push `approval-export?id=id` directly.
- **Edit guide:** Section list/order is the `SECTIONS` const (drives parse, fields, serialization — changing it changes stored body format). Placeholders are the nested ternary on `section`. Badge row conditions are inline; `approved` = status `approved|exported`.
- **Watch out:** Source-linked draft — keep the Source IDs card + "Verify each claim…" prompt and the "AI draft — not official" badge until approval. Approved notes must stay non-editable; approval is a signature under the clinician account, keep the confirm dialog. Don't strip `sourceIds` when saving (`{...note}` spread preserves them).

### Reference library — `apps/mobile/app/(doctor)/reference-library.tsx`
- **Route:** `/(doctor)/reference-library` (hidden; from Home, Workspace, Settings) · **Role/gate:** clinician only via layout gate.
- **Purpose:** Show installed licensed reference packs (version/jurisdiction/expiry), refresh from server manifest, and search installed chunks.
- **Layout tree:**
  ```
  Screen title="Reference library" (doctor.references)
    subtitle="Vetted, licensed packs with jurisdiction, version and expiry. Expired packs are not used for explanations." (doctor.referencesSubLong)
  ├─ Button secondary "Check for reference packs" (doctor.refreshPacks) loading=refreshing
  ├─ Text accessibilityRole=alert color=theme.warning {error}     [if refresh error/empty manifest]
  ├─ SectionTitle "Installed packs" (doctor.installedPacks)
  ├─ ErrorState | LoadingRows rows=2 | EmptyState | ListRow ×packs
  │     EmptyState title="No reference packs installed" (doctor.noPacks)
  │       body="Without vetted sources, medication information and explanations abstain rather than inventing citations." (doctor.noPacksBody)
  │     ListRow title={pack.name}
  │       subtitle="v{version} · {jurisdiction} · {language} · {license}" (present parts only)
  │       meta="Reviewed {formatDate(reviewedAt)}" (doctor.reviewed) · "Expires {formatDate(expiresAt)}" (doctor.expires)
  │       right=Badge "Expired" (doctor.expired) tone=danger | "Current" (doctor.current) tone=success
  ├─ SectionTitle "Search references" (doctor.searchReferences)
  ├─ TextField label="Search installed references" (doctor.searchReferencesLabel) placeholder="e.g. metformin" autoCapitalize="none"
  ├─ Button secondary "Search references" (medRef.search) disabled={query.trim().length < 2}
  └─ LoadingRows rows=2 [search.isFetching]
      | EmptyState "No vetted reference found" (medRef.noSources) /
          "No installed pack covers this query. Medora abstains instead of inventing sources." (doctor.noSearchResults)
          [submitted && no results]
      | Card ×chunks: Text title3 {chunk.title} / Text body6 {chunk.body}
                      Text caption5 muted "{chunk.sourceLabel} · {chunk.packId}"
  ```
- **Components used:** `Screen, Button, SectionTitle, ErrorState, EmptyState, ListRow, Badge, TextField, Card` (+ `LoadingRows`).
- **Data & state:** `useReferencePacks()` (`["referencePacks"]`, `repo.listReferencePacks`); local `query` vs `submitted` (search runs on submit, not per keystroke), `refreshing`, `error`. Search: `useQuery(["referenceSearch", submitted], repo.searchReferences(submitted, 12), enabled: submitted.length >= 2)`. Pack rows are not tappable.
- **Actions:** "Check for reference packs" → `api.getReferencesManifest()` (`src/api/client`), upserts each pack via `repo.upsertReferencePack(pack, pack.chunks ?? [])`, invalidates `["referencePacks"]`; empty manifest → `"The references manifest listed no packs for this account or jurisdiction."` (doctor.noPacksManifest); offline → `"Offline — installed packs remain available; new packs need a connection and a valid license."` (doctor.referencesOffline); other errors fallback `"Could not refresh the references manifest."`. "Search references" → `setSubmitted(query.trim())`.
- **Edit guide:** Result cap is the `12` in `searchReferences(submitted.trim(), 12)`; min query length `2` appears in both the button `disabled` and query `enabled`. Expired check is the local `expired(pack)` helper (`expiresAt < now`). Chunk card fields: `title/body/sourceLabel/packId`.
- **Watch out:** Abstention honesty — empty packs/results must keep saying Medora abstains rather than inventing citations; expired packs must stay visibly "Expired" (danger) since they're excluded from explanations. Search is over **installed** packs only; don't imply live web/server search.

### Report editor — `apps/mobile/app/(doctor)/report-editor.tsx`
- **Route:** `/(doctor)/report-editor[?id=<noteId>]` (hidden; no `id` = create-new entry) · **Role/gate:** clinician only via layout gate; approved/exported read-only.
- **Purpose:** Clinician-authored free-text report (kind `report`): create, edit, approve, hand off to export.
- **Layout tree:**
  ```
  [no id] Screen title="Report editor" (doctor.reportEditor)
            subtitle="Clinician-authored reports, with AI drafts clearly labeled until approved." (doctor.reportSub)
          ├─ EmptyState "No report selected" (doctor.noReportSelected)
          │    body="Start a new report for the current patient or open one from the review queue." (doctor.noReportBody)
          │    action="New report" (doctor.newReport)
          ├─ Button secondary "Review queue" (doctor.reviewQueue)
          └─ Text accessibilityRole=alert {error}?        [create failure]
  [loading/body unseeded → LoadingRows rows=4; error/no note → ErrorState fallback "Report not found." + retry]
  Screen title="Report editor" subtitle="{titleCase(kind)} · {titleCase(status)} · {formatDateTime(updatedAt)}"
  ├─ View row wrap: Badge "AI draft — not official" (doctor.aiDraftBadge) | {titleCase(status)} tone=success if approved else warning
  │                 · Badge accent "{sourceIds.length} sources" (chat.sources)?
  │                 · Badge warning "Unsaved edits" (doctor.unsaved)? · Badge success "Saved" (doctor.saved)?
  ├─ Card [if sourceIds.length]: Text body6 muted
  │     "Source IDs: {join(", ")}. Verify each claim against its source document before approving."
  │     (doctor.sourceIds / doctor.verifySources, single Text)
  ├─ TextField multiline label="Report" (doctor.reportBody) editable={!approved}
  │     placeholder="Findings, impression and recommendations in your own clinical judgment…" (doctor.reportPlaceholder)
  ├─ Text body6 muted "{wordCount} words" (doctor.words)
  ├─ Text accessibilityRole=alert {error}?                [if error]
  └─ if !approved:
  │     Button secondary "Save clinician edits" (doctor.saveEdits) loading=busy disabled={!dirty}
  │     Button "Approve and export" (doctor.approveExport) loading=busy disabled={!body.trim()}
  │   else: Button "Open approval and export" (doctor.openExport)
  ```
- **Components used:** `Screen, EmptyState, Button, Badge, Card, TextField, ErrorState` (+ `LoadingRows, confirmAction`).
- **Data & state:** `useQuery(["note", id], repo.getNote, enabled: !!id)`; local `body` seeded once from `note.body`, `busy`, `error` (fallbacks `"Could not create this report."` / `"Could not save this report."`), `saved`; `dirty`, `approved` as in SOAP editor. Word count = `body.trim().split(/\s+/).length`.
- **Actions:** "New report" → `repo.upsertNote({id: newId(), patientScope: scopeId, kind: "report", body: "", status: "clinician_edited", sourceIds: [], policyVersion: POLICY_VERSION, …})`, invalidate `["notes", scopeId]`, `router.replace(report-editor?id=newNoteId)`. Save/approve identical to SOAP editor (`save("clinician_edited")` / confirm → `save("approved")` + `updateNoteStatus` → push `approval-export?id=id`). "Review queue" → `/(doctor)/review-queue`.
- **Edit guide:** New reports start as `status: "clinician_edited"` (clinician-authored, never `ai_draft`) in `createReport()`. Approve additionally requires non-empty body (`disabled={!body.trim()}`) — SOAP editor has no such guard. Everything else mirrors soap-editor; keep the two editors' badge/confirm copy in sync.
- **Watch out:** A report created with no active patient inherits fallback `scopeId` from `usePatientScope()` — patient isolation depends on the caller having set the scope. Keep "AI draft — not official" labeling for AI-originated reports and read-only state after approval.

### Approval and export — `apps/mobile/app/(doctor)/approval-export.tsx`
- **Route:** `/(doctor)/approval-export?id=<noteId>` (hidden) · **Role/gate:** clinician only via layout gate; export additionally gated in-page on `approved && reviewed`.
- **Purpose:** Final review of a note, signed approval if still a draft, then export/share of the approved text with audit record.
- **Layout tree:**
  ```
  Screen title="Approval and export" (doctor.approvalExport)
    subtitle="Drafts are never exported as official records. Signed approval comes first." (doctor.approvalSub)
    [no id → EmptyState "No note selected" (doctor.noNoteSelected) / "Open a draft from the review queue." (doctor.noNoteBody) action="Review queue"]
    [loading → LoadingRows rows=3; error/no note → ErrorState fallback "Note not found." + retry]
  ├─ View row wrap: Badge {titleCase(status)} tone=success if approved/exported else warning
  │                 · Badge accent {titleCase(kind)}
  │                 · Badge success "Exported" (doctor.exported)? [after export in this session]
  ├─ Card: Text selectable body3 {note.body}
  ├─ Card: Text body6 muted "Updated {formatDateTime(updatedAt)}" (doctor.updated)
  │          + " · Approved by {approvedBy}" (doctor.approvedBy)? + " · {formatDateTime(approvedAt)}"?
  │          + " · Source IDs: {join(", ")}" (doctor.sourceIds)? + " · Policy {policyVersion}" (doctor.policy)?
  ├─ Text accessibilityRole=alert {error}?                 [if error]
  └─ if !approved:
  │     Text body6 color=theme.warning "This note is still a draft. Review and edit it, then approve to enable export." (doctor.notApproved)
  │     Button secondary "Open in editor" (doctor.openEditor)
  │     Button "Approve" (doctor.approve) loading=busy
  │   else:
  │     ToggleRow title="I reviewed this summary" (summary.reviewed)
  │       subtitle="Required before export. Confirm patient, content and sources." (doctor.exportReviewedSub) value=reviewed
  │     Button "Export approved note" (doctor.exportNote) loading=busy disabled={!reviewed}
  ```
- **Components used:** `Screen, Badge, Card, Button, ToggleRow, EmptyState, ErrorState` (+ `LoadingRows, confirmAction, shareText`).
- **Data & state:** `useQuery(["note", id], repo.getNote, enabled: !!id)`; `usePatientScope()` `current` for patient name in export header; local `reviewed` (default `false`), `busy`, `error` (fallbacks `"Approval failed."` / `"Export failed. The note remains approved and unexported."`), `exported`. `vault` imported defensively from `src/security/vault`.
- **Actions:** "Open in editor" → `report-editor` if `kind==="report"` else `soap-editor`, `?id=id`. "Approve" → `confirmAction("Approve this draft?", "Approval signs this note under your clinician account. Only approved notes can be exported as an official record.", "Approve", approve)` → `repo.updateNoteStatus(id, "approved", app.profileId ?? "clinician")`, invalidate note + notes. "Export approved note" → builds text: `"{Kind} — {patientName}"`, `"Approved by: {approvedBy} · {approvedAt}"`, optional `"Source IDs: …"`, body, footer `"Exported from Medora AI after clinician approval. AI-assisted draft reviewed and signed by the approving clinician."` (doctor.exportFooter); then `vault.vaultExportTemp("medora-{kind}.txt", text, "text/plain")` if available, `shareText(title, text)` (native share sheet), `repo.updateNoteStatus(id, "exported", …)`, `repo.recordAudit({action: "note_exported", entity: "note", entityId: id, actorRole: app.role, …})` (best-effort), set `exported`, invalidate queries.
- **Edit guide:** Export text composition is the `text` array in `exportNote()` — header/footer/source lines all there. The review gate is `reviewed` state + `disabled={!reviewed}` + early return `if (!approved || !reviewed || !note)`. Metadata card is one concatenated `Text`; add fields as conditional template segments.
- **Watch out:** This is the enforcement point for "clinician review/approval before export": never enable export for `ai_draft`/`clinician_edited`, never drop the "I reviewed this summary" toggle, and keep source IDs + approver + policy version in both the metadata card and exported text. Patient name in the export header comes from the **active** scope (`current`), not the note — exporting while a different patient is active would mislabel the header; preserve or fix that coupling deliberately, don't widen it. Audit record (`note_exported`) must stay.
