# Medora AI — Mobile Patient UI

This file documents every route in `apps/mobile/app/(patient)/` so an agent can edit a page blind: exact file, route, layout tree with the real labels from source, the `src/ui/components.tsx` primitives it uses, its data/state, its actions, and the safety constraints that must not be broken. All user-facing strings go through `useTranslation()` as `t("key", "English default")` — the labels quoted below are those English defaults; to change copy, edit the i18n resource for the key (or the default), not a hardcoded string. Every page renders inside the global shell in `apps/mobile/app/_layout.tsx`, which already shows a compact `Disclaimer` footer under the navigator (and a biometric `LockGate` before it) — **do not re-add a disclaimer per page**. Shared primitives live in `apps/mobile/src/ui/components.tsx`: `Screen` (`title`, `subtitle`, `scroll`, `headerRight`), `Card` (`onPress`, `accessibilityLabel`, `style`), `Button` (`label`, `variant: primary|secondary|ghost|danger`, `disabled`, `loading`, `style`), `Chip` (`label`, `selected`, `onPress`), `TextField` (`label`, `value`, `onChangeText`, `placeholder`, `error`, `helper`, `multiline`, `keyboardType`, `autoCapitalize`), `SectionTitle` (`title`, `subtitle`, `actionLabel`, `onAction`), `EmptyState` (`title`, `body`, `actionLabel`, `onAction`), `ErrorState` (`title`, `body`, `onRetry`), `ListRow` (`title`, `subtitle`, `meta`, `onPress`, `right`), `Badge` (`label`, `tone: neutral|success|warning|danger|accent`), `ToggleRow` (`title`, `subtitle`, `value`, `onValueChange`, `disabled`), `LabTrendChart` (`points`, `referenceLow`, `referenceHigh`, `unit`, `height`), plus `Skeleton`, `ProgressBar`, `SegmentedControl`, `AiOutputView`, `Disclaimer` (not used directly by patient pages). Non-primitive helpers come from `src/features/common` (`EngineBanner`, `AiResultView`, `LoadingRows`, `DemoSeedButton`, `confirmAction`, `shareText`), `src/features/hooks` (`useApp`, `usePatientScope`, data hooks, `repo`, `aiService`, `runAi`, `documentPipeline`), and `src/features/format` (labels/formatters). Unless a page says otherwise, it has **no in-file capability check**: it renders for the active patient scope (`scopeId` from `usePatientScope()`), and any AI call passes `app.role` to `aiService`, where policy is enforced in the service, not by hiding UI.

## Pages and routes

Expo-router group `(patient)` is not part of the URL; in-code navigation pushes the group-qualified path (e.g. `router.push("/(patient)/chat")`).

| Page | File | Route | Tab? |
|---|---|---|---|
| Home | `apps/mobile/app/(patient)/index.tsx` | `/` (`/(patient)`) | Yes — "Home" |
| Chat | `apps/mobile/app/(patient)/chat.tsx` | `/chat?conversationId=` | Yes — "Chat" |
| Records | `apps/mobile/app/(patient)/records.tsx` | `/records` | Yes — "Records" |
| Profile | `apps/mobile/app/(patient)/profile.tsx` | `/profile` | Yes — "Profile" |
| Conversation history | `apps/mobile/app/(patient)/conversations.tsx` | `/conversations` | Hidden (`href: null`) |
| Scanner | `apps/mobile/app/(patient)/scanner.tsx` | `/scanner` | Hidden |
| Document preview | `apps/mobile/app/(patient)/document-preview.tsx` | `/document-preview?id=` | Hidden |
| Extraction review | `apps/mobile/app/(patient)/extraction-review.tsx` | `/extraction-review?documentId=&manual=1` | Hidden |
| Lab results | `apps/mobile/app/(patient)/lab-results.tsx` | `/lab-results?name=` | Hidden |
| Timeline | `apps/mobile/app/(patient)/timeline.tsx` | `/timeline` | Hidden |
| Medications | `apps/mobile/app/(patient)/medications.tsx` | `/medications` | Hidden |
| Medication reference | `apps/mobile/app/(patient)/medication-reference.tsx` | `/medication-reference?name=` | Hidden |
| Visit prep | `apps/mobile/app/(patient)/visit-prep.tsx` | `/visit-prep` | Hidden |
| Summary & export | `apps/mobile/app/(patient)/summary-export.tsx` | `/summary-export` | Hidden |
| Permissions | `apps/mobile/app/(patient)/permissions.tsx` | `/permissions` | Hidden |

## Tab bar — `apps/mobile/app/(patient)/_layout.tsx`

`PatientLayout` renders expo-router `Tabs` with `headerShown: false`, active tint `theme.accent`, inactive `theme.textMuted`, bar `theme.surface`/`theme.border` with `minHeight: 56`, labels `Manrope_500Medium` 12px. Four visible tabs, built by a local `tab(title, glyph)` helper that renders a text glyph (`TabGlyph`, 18px `Manrope_600SemiBold`) as the icon and sets `tabBarAccessibilityLabel` to the title: `index` = `t("tabs.home", "Home")` glyph `⌂`, `chat` = `t("tabs.chat", "Chat")` glyph `◐`, `records` = `t("tabs.records", "Records")` glyph `▤`, `profile` = `t("tabs.profile", "Profile")` glyph `◉`. The other eleven routes are registered with `options={{ href: null }}` so they are reachable by `router.push` but show no tab. To add/rename a tab, edit the `Tabs.Screen` list here (and the `tabs.*` i18n keys); to restyle the bar, edit `screenOptions` (`tabBarStyle`, `tabBarLabelStyle`, tints). There is no role gate in this layout.

---

### Home — `apps/mobile/app/(patient)/index.tsx`
- **Route:** `/` (pushed as `/(patient)`) · **Role/gate:** no in-file check; active patient scope via `usePatientScope()`
- **Purpose:** Dashboard: quick actions, confirmation/flag alerts, next visit, recent documents.
- **Layout tree:**
  ```
  Screen title="Hello, {displayName}" | "Your health, organized"
  │      subtitle="Local-only mode: records and AI stay on this device." (app.localOnly)
  │               | "Explain reports, prepare visits, keep records organized."
  ├─ Badge "SYNTHETIC DEMO MODE" tone=warning        (only app.demoMode)
  ├─ EngineBanner compact                            (src/features/common)
  ├─ View row (wrap)
  │  ├─ Button "Scan a report"                       (primary, flexGrow 1)
  │  └─ Button "Ask Medora" variant=secondary
  ├─ View row (wrap)
  │  ├─ Button "Prepare a visit" variant=secondary
  │  └─ Button "Timeline" variant=secondary
  ├─ Card                                            (only needsConfirmation.length)
  │  ├─ Badge "Action needed" tone=warning
  │  ├─ Text "Extracted values must be confirmed by you before any explanation. ({n})"
  │  └─ Button "Review extracted values"
  ├─ Card onPress                                    (only flagged.length)
  │  ├─ Badge "Outside printed range" tone=warning
  │  └─ Text "{n} confirmed value(s) fall outside the range printed on the report.
  │           This is a deterministic check, not a diagnosis — discuss with your clinician."
  ├─ SectionTitle "Next visit" + ListRow             (only upcoming scheduled encounter)
  │     title=encounter.title subtitle=formatDateTime(startsAt) meta="{clinician} · {location}"
  ├─ SectionTitle "Recent documents" actionLabel="All records"
  ├─ LoadingRows rows=2 | EmptyState "No documents yet" | ListRow × up to 4
  │     ListRow title=doc.title subtitle="{kind} · {date}" meta=extractionStateLabel
  └─ DemoSeedButton                                  (src/features/common)
  ```
- **Components used:** `Screen`, `Badge`, `Button`, `Card`, `EmptyState`, `ListRow`, `SectionTitle`
- **Data & state:** `useApp()` (`localOnly`, `demoMode`), `usePatientScope()` (`scopeId`, `current`), `useDocuments(scopeId)`, `useObservations(scopeId)`, `useEncounters(scopeId)`. Derived with `useMemo`: `flagged` = confirmed observations where `flagObservation(o)` (from `@medora/contracts`) is `"below"|"above"`; `needsConfirmation` = documents with `extractionState === "extracted"`; `upcoming` = earliest future `status === "scheduled"` encounter. Loading: `LoadingRows` only for the documents section; empty: `EmptyState` "No documents yet" / "Scan or import a lab report, letter or prescription. Values are confirmed by you before any explanation." with action "Scan a report". No error state on this page.
- **Actions:** "Scan a report" → `/(patient)/scanner`; "Ask Medora" → `/(patient)/chat`; "Prepare a visit" → `/(patient)/visit-prep`; "Timeline" → `/(patient)/timeline`; "Review extracted values" → `/(patient)/extraction-review` with `documentId` of the first unconfirmed document; flagged `Card` → `/(patient)/lab-results`; next-visit row → `/(shared)/appointments`; "All records" → `/(patient)/records`; document row → `/(patient)/document-preview` with `id`.
- **Edit guide:** To change greeting/subtitle, edit `Screen` `title`/`subtitle` props (`home.hello`, `home.title`, `home.localOnly`, `home.subtitle`). To change quick actions, edit the two `View` rows of `Button`s (`home.scan`, `home.ask`, `home.visitPrep`, `home.timeline`). To change how many recent documents show, edit `.slice(0, 4)`. To change alert copy, edit `home.confirmBody` / `home.flaggedBody`.
- **Watch out:** Flags are deterministic printed-range checks (`flagObservation`) on **confirmed** values only — never present them as a diagnosis, and never count unconfirmed OCR values. The confirmation card is the entry point to the mandatory OCR-confirmation flow; do not add an "explain" shortcut that skips it.

### Chat — `apps/mobile/app/(patient)/chat.tsx`
- **Route:** `/chat`, optional param `conversationId` · **Role/gate:** no in-file check; `app.role` passed to `aiService.chat`
- **Purpose:** Ask Medora plain-language questions grounded in confirmed records/references.
- **Layout tree:**
  ```
  Screen scroll=false title="Ask Medora"
  │      subtitle="Plain-language explanations from your confirmed records and vetted
  │                references. Not diagnosis or prescribing."
  ├─ EngineBanner compact
  ├─ View row
  │  ├─ Button "History" variant=secondary (flex 1)
  │  └─ Button "New chat" variant=ghost (flex 1)
  ├─ ScrollView (flex 1, auto-scrolls to end on content size change)
  │  ├─ LoadingRows rows=2                          (messages loading)
  │  ├─ EmptyState "Ask about your reports"         (no messages, no lastResult)
  │  │     body="For example: “Explain my latest lab report in plain language” or
  │  │           “What questions should I ask at my next visit?” If you may be having
  │  │           an emergency, contact emergency services instead."
  │  ├─ Card × messages (user cards get theme.surfaceMuted background)
  │  │  ├─ Badge "You" tone=neutral | "Medora AI" tone=accent
  │  │  ├─ Text message body (textStyles.body3)
  │  │  └─ Text "Sources: {sourceIds.join(', ')}"   (only if sourceIds non-empty)
  │  ├─ AiResultView result=lastResult              (src/features/common)
  │  └─ Text "Checking safety rules and sources on this device…"  (only sending)
  ├─ TextField label="Your question" multiline
  │     placeholder="Ask about a report, medication information, or visit preparation"
  └─ Button "Send" loading=sending disabled={!draft.trim()}
  ```
- **Components used:** `Screen`, `Badge`, `Button`, `Card`, `EmptyState`, `TextField`
- **Data & state:** Local state `conversationId` (seeded from route param, re-adopted during render when the param changes to a new id), `draft`, `sending`, `lastResult: AiResult | null`. Messages via `useQuery(["messages", conversationId], repo.listMessages)`, enabled only with an id. `useApp()` (`role`, `locale`, `modelId`), `usePatientScope()` (`scopeId`). Loading: `LoadingRows`; empty: `EmptyState` above; no `ErrorState` — AI outcomes render through `AiResultView`.
- **Actions:** "History" → `/(patient)/conversations`; "New chat" clears `conversationId`/`lastResult` locally (no navigation); "Send" (`send()`) creates the conversation on first message (`repo.createConversation(scopeId, firstText.slice(0, 60))`), saves the user message (`repo.addMessage`), calls `runAi(() => aiService.chat({ role, locale, patientScope, text, history, modelId }))`, then persists the assistant reply only for `status === "ok" | "abstention"` (summary + `aiOutputJson` + `sourceIds`) or `"red_flag"` (guidance). Invalidates `["messages", convId]` and `["conversations", scopeId]`.
- **Edit guide:** To change header copy, edit `Screen` props (`chat.title`, `chat.subtitle`). To change the empty-state examples, edit `chat.emptyTitle`/`chat.emptyBody`. To change input behaviour, edit the `TextField` props (`chat.inputLabel`, `chat.placeholder`, `multiline`) and the Send `disabled` condition. To change what gets persisted per AI status, edit the `result.status` branches in `send()`.
- **Watch out:** On `engine_unavailable` nothing is saved as an assistant answer — no fake replies; keep that branch empty. Red-flag guidance must be shown/saved as-is, not softened. Emergency copy in the empty state must stay. Do not put message text or PHI in route params or logs.

### Conversation history — `apps/mobile/app/(patient)/conversations.tsx`
- **Route:** `/conversations` (hidden tab) · **Role/gate:** no in-file check; scoped to `scopeId`
- **Purpose:** List, reopen, or delete past chat conversations in the local vault.
- **Layout tree:**
  ```
  Screen title="Conversation history" subtitle="Stored only in this profile's local vault."
  ├─ Button "New chat"
  └─ ErrorState (retry) | LoadingRows rows=3
     | EmptyState "No conversations yet"
     |   body="Ask Medora about a confirmed report or visit preparation."
     |   actionLabel="New chat"
     | ListRow × conversations
         title=c.title | "Conversation"  subtitle=formatDateTime(updatedAt ?? createdAt)
         right=Button "Delete" variant=ghost
  ```
- **Components used:** `Screen`, `Button`, `EmptyState`, `ErrorState`, `ListRow`
- **Data & state:** `useConversations(scopeId)`, `usePatientScope()`. Loading `LoadingRows rows=3`; error `ErrorState body={errorMessage(error)} onRetry={refetch}`; empty `EmptyState` above.
- **Actions:** "New chat" (top button and empty-state action) → `/(patient)/chat`; row press → `/(patient)/chat` with `conversationId`; "Delete" → `confirmAction("Delete conversation?", "This conversation and its messages are removed from this device.", "Delete", …, destructive)` then `repo.deleteConversation(id)` + invalidate `["conversations", scopeId]`.
- **Edit guide:** Copy keys: `conversations.title`, `conversations.subtitle`, `conversations.emptyTitle/emptyBody`, `conversations.deleteTitle/deleteBody`, shared `chat.new`, `common.delete`. Row layout is the `ListRow` props (`title`, `subtitle`, `right`).
- **Watch out:** Deletion is destructive and local-only; keep the confirmation dialog (`confirmAction(..., true)`).

### Records — `apps/mobile/app/(patient)/records.tsx`
- **Route:** `/records` · **Role/gate:** no in-file check; scoped to `scopeId`
- **Purpose:** Search/filter all documents in the encrypted vault; add or delete documents.
- **Layout tree:**
  ```
  Screen title="Records"
  │      subtitle="Stored encrypted on this device. Values are explained only after you confirm them."
  ├─ TextField label="Search records" autoCapitalize=none
  │     placeholder="Search documents, values, messages, references"
  ├─ View row (wrap) of Chip × KINDS
  │     "All" + documentKindLabel(k) for lab_report|medical_letter|prescription|imaging_report|other
  ├─ Button "Scan or import a document"
  ├─ ErrorState (retry) | LoadingRows rows=3
  │  | EmptyState "No matching records" | "No documents yet" (+ action "Scan or import a document")
  │  | ListRow × visible documents
  │      title=doc.title
  │      subtitle="{kind} · {pageCount} page(s) · {formatDate(importedAt)}"
  │      meta=extractionStateLabel(extractionState)
  │      right=Button "Delete" variant=ghost
  └─ ListRow "Search results"                       (only query ≥ 2 chars and search.data)
        subtitle="{n} values · {n} messages · {n} references"
  ```
- **Components used:** `Screen`, `Button`, `Chip`, `EmptyState`, `ErrorState`, `ListRow`, `TextField`
- **Data & state:** `useDocuments(scopeId)`; local `query`, `kind` (`"all"` default, from module-level `KINDS` const). Search via `useQuery(["searchAll", scopeId, query.trim()], repo.searchAll)`, enabled at ≥2 chars; `visible` = search documents (when searching) else all documents, then kind-filtered. Loading when documents load **or** search is fetching; error from documents query only; empty copy switches on whether `query` is set (`records.noResults*` vs `records.emptyTitle/emptyBody`).
- **Actions:** Chip press sets `kind`; "Scan or import a document" → `/(patient)/scanner`; row press → `/(patient)/document-preview` with `id`; "Delete" → `confirmAction("Delete document?", "The document and its extracted values are removed from this device's vault. This cannot be undone.", "Delete", …, destructive)` then `repo.deleteDocument(id)` + invalidate `["documents", scopeId]` and `["observations", scopeId]`; "Search results" row → `/(patient)/lab-results`.
- **Edit guide:** To change filter categories, edit the `KINDS` const (labels come from `documentKindLabel` in `src/features/format`). To change the search threshold, edit both `query.trim().length >= 2` checks. Copy keys: `records.*`, shared `common.delete`.
- **Watch out:** Search text stays on-device (`repo.searchAll`); never send it to a network service or log it. Keep the subtitle's confirm-before-explanation promise accurate.

### Scanner — `apps/mobile/app/(patient)/scanner.tsx`
- **Route:** `/scanner` (hidden tab) · **Role/gate:** no in-file check; camera/photo OS permissions gate capture/import; scoped to `scopeId`
- **Purpose:** Capture, import, or paste a report; hand extracted candidates to mandatory confirmation.
- **Layout tree:**
  ```
  Screen title="Scan or import"
  │      subtitle="Files are checked, copied into the encrypted vault, and extracted
  │                on-device. You confirm every value before any explanation."
  ├─ View row (wrap) of Chip × KINDS (lab_report|medical_letter|prescription|imaging_report|other)
  │     label=documentKindLabel(k), selected=kind
  ├─ Card "Checking camera permission…"             (permission === null)
  │  | Card                                          (!permission.granted)
  │  │   ├─ Badge "Camera permission" tone=warning
  │  │   ├─ Text "Medora uses the camera only to scan documents into your local vault.
  │  │   │        Photos are not uploaded in local-only mode."
  │  │   │        | "Camera access is off for Medora. Enable it in system settings, or
  │  │   │           import a document or photo below."   (!canAskAgain)
  │  │   └─ Button "Allow camera"                    (only canAskAgain)
  │  | View                                          (permission granted)
  │      ├─ View height=360 radius.lg border → CameraView facing=back
  │      ├─ Text "Fill the frame with the report, avoid glare, and keep printed
  │      │        reference ranges visible."
  │      └─ Button "Capture page" loading=busy
  ├─ View
  │  ├─ Button "Import PDF or document" variant=secondary loading=busy
  │  └─ Button "Import photo" variant=secondary loading=busy
  ├─ Card
  │  ├─ Text "Paste report text" (textStyles.title2)
  │  ├─ Text "Useful when OCR is unavailable. Parsed values still require your
  │  │        per-value confirmation."
  │  ├─ TextField label="Report text" multiline autoCapitalize=none
  │  │     placeholder="Glucose 92 mg/dL 70-99\nHemoglobin 13.5 g/dL 12-15.5"
  │  └─ Button "Review parsed values" variant=secondary disabled={!manualText.trim()}
  ├─ Text ocrNote (theme.warning)                    (only when OCR unavailable)
  └─ Text error accessibilityRole=alert (theme.danger)
  ```
- **Components used:** `Screen`, `Badge`, `Button`, `Card`, `Chip`, `TextField` (plus `CameraView` from `expo-camera`)
- **Data & state:** `useCameraPermissions()` (`permission`, `requestPermission`), `cameraRef`, local `kind` (default `"lab_report"`), `busy`, `error`, `manualText`, `ocrNote`. `useApp()` (`locale`), `usePatientScope()` (`scopeId`). No list loading/empty state; failures surface in the inline `error` text.
- **Actions:** Chip sets `kind` for the next import. "Allow camera" → `requestPermission`. "Capture page" → `cameraRef.takePictureAsync({ quality: 0.85 })` → `importFile(uri, "scan-{ts}.jpg", "image/jpeg")`. "Import PDF or document" → `DocumentPicker.getDocumentAsync({ type: ["application/pdf", "image/*", "text/plain"], copyToCacheDirectory: true })`. "Import photo" → media-library permission, then `ImagePicker.launchImageLibraryAsync`. `importFile()` runs `documentPipeline.validateImport` then `documentPipeline.importDocument({ uri, name, mimeType, patientScope: scopeId, kind, language: app.locale })`, stashes candidates via `stashCandidates(doc.id, candidates)`, invalidates `["documents", scopeId]`, then routes to `/(patient)/extraction-review` (`documentId`) if candidates exist, else `/(patient)/document-preview` (`id`). "Review parsed values" → `documentPipeline.parseLabText(text)`; on success stashes under a temp id and routes to extraction review with `manual: "1"`.
- **Edit guide:** To change document categories, edit the `KINDS` const. To change accepted file types, edit the `DocumentPicker` `type` array (validation itself is in `documentPipeline.validateImport`). To change camera preview size, edit `height: 360` / `radius.lg` on the wrapper `View`. Copy keys: `scanner.*`.
- **Watch out:** When `result.ocrAvailable` is false the page must say so honestly — "On-device OCR is unavailable in this build, so no values were extracted automatically. You can review the document and enter values manually — Medora will not invent them." (`scanner.ocrUnavailable`) — never fabricate extracted values. Candidates always go through extraction review before any explanation; do not route imports straight to chat/explanation. Camera copy must keep the local-vault/no-upload promise.

### Document preview — `apps/mobile/app/(patient)/document-preview.tsx`
- **Route:** `/document-preview`, required param `id` · **Role/gate:** no in-file check; `scopeId` used only for cache invalidation
- **Purpose:** Show one vault document (decrypted preview when possible) and its extracted values.
- **Layout tree:**
  ```
  Screen title=doc.title
  │      subtitle="{kind} · {pageCount} page(s) · {formatDateTime(importedAt)}"
  ├─ View row (wrap)
  │  ├─ Badge extractionStateLabel  tone=success(confirmed)|danger(failed)|warning(other)
  │  └─ Badge "{mimeType}" tone=neutral
  ├─ Image height=420 resizeMode=contain radius.lg   (previewUri && !imageFailed)
  │     accessibilityLabel="Scanned document preview"
  │  | Card                                           (otherwise)
  │      ├─ Text "PDF stored in encrypted vault" | "File stored in encrypted vault"
  │      ├─ Text preview-unavailable explanation (imageFailed / isPdf / other variants)
  │      └─ Text "SHA-256: {sha256.slice(0, 16)}…"
  ├─ SectionTitle "Extracted values" subtitle="Only confirmed values are explained or charted."
  ├─ LoadingRows rows=2 | EmptyState "No values extracted" (action "Open extraction review")
  │  | ListRow × observations
  │      title="{name}: {value} {unit}" subtitle=referenceRangeText(...)
  │      meta="{validationState} · {provenance}"
  │      right=Badge flagLabel(flagObservation(o)) tone=flagTone(...)
  └─ View
     ├─ Button "Open extraction review" variant=secondary
     ├─ Button "Lab results and trends" variant=secondary
     ├─ Button "Share confirmed summary" variant=secondary
     └─ Button "Delete document" variant=danger
  ```
  Early returns replace the whole screen: no `id` → `Screen title="Document"` + `EmptyState "No document selected"` / "Open a document from Records." (action "Records"); loading → `LoadingRows rows=3`; error/not found → `ErrorState` (fallback body "This document could not be found in the local vault.") with retry.
- **Components used:** `Screen`, `Badge`, `Button`, `Card`, `EmptyState`, `ErrorState`, `ListRow`, `SectionTitle`
- **Data & state:** `useQuery(["document", id], repo.getDocument)`, `useQuery(["documentObservations", id], repo.listObservationsForDocument)`. Preview state `{ key, uri, failed }` keyed by `previewKeyFor(vaultPath, isImage, isPdf)`. An effect decrypts the vault file to a short-lived temp via `vaultDecryptToTemp` (images shown directly; PDFs rendered page 1 via the lazy native bridge `modules/document-processing` `renderPdfPage`), and secure-deletes temps (`vaultSecureDeleteTemp`) on unmount/document change.
- **Actions:** "Open extraction review" (and empty-state action) → `/(patient)/extraction-review` with `documentId: id`; "Lab results and trends" → `/(patient)/lab-results`; "Share confirmed summary" builds plain text (title/kind, imported date, **confirmed** values with flag labels, "Shared from Medora AI at your request. Confirm values against the original report.") and calls `shareText`; "Delete document" → `confirmAction("Delete document?", …, destructive)` → `repo.deleteDocument(id)`, invalidate `["documents", scopeId]`, `router.replace("/(patient)/records")`.
- **Edit guide:** Copy keys: `preview.*` (plus `records.pages`, `records.deleteTitle/deleteBody`, `common.delete` — note the delete button reuses `common.delete` with default "Delete document"). To change preview height, edit `height: 420` on the `Image`. Value rows are the observations `ListRow` props; flag badge comes from `flagLabel`/`flagTone` in `src/features/format`.
- **Watch out:** The encrypted `.mdvault` container must never be handed to `<Image>` directly — only the biometric-gated decrypted temp, which must be secure-deleted. In the non-production fallback `vaultDecryptToTemp` returns null and the honest stored-in-vault card shows instead; do not fake a preview. Share includes confirmed values only. Flags are deterministic range checks, not diagnoses.

### Extraction review — `apps/mobile/app/(patient)/extraction-review.tsx`
- **Route:** `/extraction-review`, params `documentId` (required), `manual=1` (pasted-text flow) · **Role/gate:** no in-file check; `app.role` passed to `aiService.explainObservations`
- **Purpose:** Mandatory per-value confirmation of OCR/parsed candidates before save or explanation.
- **Layout tree:**
  ```
  Screen title="Confirm extracted values"
  │      subtitle="Mandatory: check every value against the original report. Nothing is
  │                explained until you confirm each value yourself."
  ├─ Badge "{confirmedCount}/{active.length} confirmed" tone=success(allDecided)|warning
  ├─ Text document title                             (only docQuery.data.title)
  ├─ LoadingRows rows=3                              (rows === null)
  │  | EmptyState "No values to confirm"             (active.length === 0)
  │  | Card × active rows
  │      ├─ View row: Text row.name (title2, flex 1)
  │      │            Badge flagLabel(flag) tone=flagTone(flag)
  │      │            Badge "OCR {confidence}%" tone=neutral   (only confidence set)
  │      ├─ Text "{referenceRangeText} · Source: “{sourceText}” (page {page + 1})"
  │      ├─ View row: TextField "Value" (decimal-pad) | TextField "Unit"
  │      ├─ ToggleRow "This value matches the original report"
  │      │     subtitle="Required for every value. Editing a value un-confirms it."
  │      └─ Button "Reject this value" variant=ghost
  ├─ SectionTitle "Add a value manually"
  ├─ Card
  │  ├─ TextField "Test name" autoCapitalize=words
  │  ├─ View row: TextField "Value" (decimal-pad) | TextField "Unit" placeholder="mg/dL"
  │  └─ Button "Add value" variant=secondary
  ├─ Text error accessibilityRole=alert              (only error)
  ├─ Button "Save confirmed values" loading=busy disabled={!allDecided || invalid}
  │  | Card                                           (after save)
  │      ├─ Badge "Values confirmed and saved" tone=success
  │      ├─ Text "{n} value(s) saved with your confirmation as provenance."
  │      ├─ Button "Explain in plain language" loading=explaining
  │      └─ Button "Lab results and trends" variant=secondary
  ├─ EngineBanner compact                            (only after save)
  └─ AiResultView result=result
  ```
  Missing `documentId` early-returns `EmptyState "No document selected"` / "Scan or import a report first; extracted values appear here for confirmation." with action "Scan a report".
- **Components used:** `Screen`, `Badge`, `Button`, `Card`, `EmptyState`, `SectionTitle`, `TextField`, `ToggleRow`
- **Data & state:** `useQuery(["document", documentId], repo.getDocument)` (skipped when `manual`), `useQuery(["documentObservations", documentId], repo.listObservationsForDocument)`. Rows (`Row[] | null`, each candidate + `confirmed`/`rejected`) are seeded exactly once during render: stashed OCR candidates from `takeCandidates(documentId)` win, else stored non-rejected observations (pre-confirmed if already `validationState === "confirmed"`); after seeding rows are user-owned, never re-seeded. Local state: `busy`, `explaining`, `error`, `saved`, `result`, manual-entry `newName/newValue/newUnit`. Derived: `active` (non-rejected), `confirmedCount`, `allDecided` (≥1 active and all confirmed), `invalid` (blank name/unit or non-finite value). Editing value/unit via `patch()` resets that row's `confirmed` to false.
- **Actions:** Toggle confirms/unconfirms a row; "Reject this value" removes it from `active`; "Add value" validates name + numeric value + unit (else error "Enter a name, a numeric value and a unit exactly as printed.") and appends an unconfirmed row with `sourceText: "Entered manually"`. "Save confirmed values" → `documentPipeline.confirmCandidates({ documentId, patientScope: scopeId, candidates })`, `clearCandidates(documentId)`, invalidate `["observations", scopeId]`, `["documents", scopeId]`, `["documentObservations", documentId]`. "Explain in plain language" (only post-save) → `runAi(() => aiService.explainObservations({ role, locale, patientScope, observations: saved, documentTitle, modelId }))` → `AiResultView`. "Lab results and trends" → `/(patient)/lab-results`.
- **Edit guide:** Copy keys: `review.*` (plus `preview.labResults`, `home.scan`). To change the save gate, edit `allDecided`/`invalid` and the Save button `disabled` prop — see Watch out before touching. Row fields are the two `TextField`s + `ToggleRow` inside the row `Card`; manual-entry fields are the `newName/newValue/newUnit` `TextField`s.
- **Watch out:** **OCR confirmation is mandatory before explanation** — Save stays disabled until every active value is individually confirmed and valid, editing a value un-confirms it, and Explain exists only after save with the saved observations. Never add "confirm all", auto-confirm, or explain-from-candidates shortcuts. Range flags (`flagObservation`) are deterministic checks against the printed range only.

### Lab results — `apps/mobile/app/(patient)/lab-results.tsx`
- **Route:** `/lab-results`, optional param `name` (preselects a test) · **Role/gate:** no in-file check; `app.role` passed to `aiService.explainObservations`
- **Purpose:** Confirmed lab values with printed-range flags, per-test trend chart, plain-language explanation.
- **Layout tree:**
  ```
  Screen title="Lab results and trends"
  │      subtitle="Confirmed values only. Flags compare against the range printed on
  │                your report — a deterministic check, not a diagnosis."
  └─ ErrorState (retry) | LoadingRows rows=3
     | EmptyState "No confirmed values yet"
     |   body="Scan a lab report and confirm each extracted value; trends and
     |         explanations appear here."  actionLabel="Scan a report"
     | <>
         ├─ View row (wrap) of Chip × test names (selected=activeName)
         ├─ Card                                     (activeName && latest)
         │  ├─ View row: Text "{activeName}: {latest.value} {latest.unit}" (title2)
         │  │            Badge flagLabel(flagObservation(latest)) tone=flagTone(...)
         │  ├─ Text "{referenceRangeText} · {formatDate(observedAt)}"
         │  └─ LabTrendChart points=[{label, value}] referenceLow referenceHigh unit
         ├─ SectionTitle "All confirmed values"
         ├─ ListRow × confirmed
         │     title="{name}: {value} {unit}" subtitle=referenceRangeText
         │     meta=formatDate(observedAt) right=Badge flag
         ├─ EngineBanner compact
         ├─ Button "Explain in plain language" loading=explaining
         └─ AiResultView result=result
       </>
  ```
- **Components used:** `Screen`, `Badge`, `Button`, `Card`, `Chip`, `EmptyState`, `ErrorState`, `LabTrendChart`, `ListRow`, `SectionTitle`
- **Data & state:** `useObservations(scopeId)` filtered to `validationState === "confirmed"`; `names` = sorted unique test names; `selected` state seeded from `params.name`, `activeName` falls back to `names[0]`. Trend via `useQuery(["trend", scopeId, activeName], repo.trendFor)`, falling back to confirmed observations for that name; `series` sorted by `observedAt`, `latest` is the last point. Local `explaining`, `result`.
- **Actions:** Chip or value-row press sets `selected` test; empty-state action → `/(patient)/scanner`; "Explain in plain language" → `runAi(() => aiService.explainObservations({ role, locale, patientScope, observations: confirmed, modelId }))` (all confirmed values, not just the selected test).
- **Edit guide:** Copy keys: `lab.*` (plus `home.scan`, `review.explain`). Chart inputs are the `LabTrendChart` props (`points`, `referenceLow/High`, `unit`, optional `height`, default 180 in the component). To change which values are explainable, edit the `confirmed` filter — see Watch out.
- **Watch out:** Confirmed values only, everywhere on this page (chips, chart, list, explanation). Flags/chart band compare against the range printed on the report — deterministic only, never a diagnosis or severity judgement. `EngineBanner` + `AiResultView` carry the honest engine-unavailable state; do not replace with placeholder explanation text.

### Timeline — `apps/mobile/app/(patient)/timeline.tsx`
- **Route:** `/timeline` (hidden tab) · **Role/gate:** no in-file check; scoped to `scopeId`
- **Purpose:** One chronological list of documents, confirmed values, visits, and medications.
- **Layout tree:**
  ```
  Screen title="Health timeline"
  │      subtitle="Documents, confirmed values, visits and medications in one local timeline."
  └─ LoadingRows rows=4 | ErrorState (retry)
     | EmptyState "Nothing here yet"
     |   body="Import a report or add a medication and your timeline builds itself on
     |         this device."  actionLabel="Scan a report"
     | ListRow × items (newest first)
         title / subtitle / meta=formatDate(date) / right=Badge (lab values only)
  ```
  Item shapes: document → title=doc.title, subtitle="{kind} · Document"; confirmed observation → title="{name}: {value} {unit}", subtitle="Confirmed lab value", flag `Badge`; encounter → title, subtitle="{kind} · {clinician} · {location} · {status}"; medication → title=name, subtitle="{strength} · {form} · {scheduleText}" or "Medication".
- **Components used:** `Screen`, `Badge`, `EmptyState`, `ErrorState`, `ListRow`
- **Data & state:** `useDocuments`, `useObservations`, `useEncounters`, `useMedications` (all `scopeId`); `loading` = any loading, `failed` = first error. Items built in `useMemo` with prefixed ids (`doc-`, `obs-`, `enc-`, `med-`), sorted descending by date string. Error retry refetches documents and observations only.
- **Actions:** Row press routes by item type: document → `/(patient)/document-preview` (`id`), lab value → `/(patient)/lab-results` (`name`), encounter → `/(shared)/appointments`, medication → `/(patient)/medications`. Empty-state action → `/(patient)/scanner`.
- **Edit guide:** To add an item type, add a loop in the `items` `useMemo` producing `{ id, date, title, subtitle, route, params, badge }` and its data hook. Copy keys: `timeline.*` (plus `home.scan`). Sort order is the final `.sort()` on `date`.
- **Watch out:** Only confirmed observations appear (with deterministic flag badges); unconfirmed OCR values must not leak into the timeline.

### Medications — `apps/mobile/app/(patient)/medications.tsx`
- **Route:** `/medications` (hidden tab; reached from Profile/Timeline) · **Role/gate:** no in-file check; scoped to `scopeId`
- **Purpose:** Patient-entered medication list plus add form; tap a med for vetted reference info.
- **Layout tree:**
  ```
  Screen title="Medications"
  │      subtitle="Your list, entered by you. Medora provides information from vetted
  │                references only — never dosing advice or prescribing."
  ├─ ErrorState (retry) | LoadingRows rows=2
  │  | EmptyState "No medications listed"
  │  |   body="Add medicines exactly as printed on the label to prepare for visits and
  │  |         look up vetted reference information."
  │  | ListRow × medications
  │      title="{name} {strength}"
  │      subtitle="{form} · {scheduleText}" | "No schedule recorded"
  │      meta="Since {formatDate(startedAt)}"
  │      right=Button "Delete" variant=ghost
  ├─ SectionTitle "Add medication"
  ├─ Card (react-hook-form)
  │  ├─ TextField "Name" placeholder="e.g. Metformin" error=formState.errors.name
  │  ├─ TextField "Strength (as printed)" placeholder="e.g. 500 mg"
  │  ├─ TextField "Form" placeholder="e.g. Tablet"
  │  ├─ TextField "Schedule (your words)" placeholder="e.g. One tablet with breakfast"
  │  │     helper="Recorded exactly as you write it. Medora never prescribes or changes doses."
  │  ├─ Text error accessibilityRole=alert          (only error)
  │  └─ Button "Add to my list" loading=busy
  └─ Badge "Information only — not medical advice" tone=warning
  ```
- **Components used:** `Screen`, `Badge`, `Button`, `Card`, `EmptyState`, `ErrorState`, `ListRow`, `SectionTitle`, `TextField`
- **Data & state:** `useMedications(scopeId)`. Form via `useForm` + `zodResolver` with module-level Zod `schema` (`name` required — "Enter the medication name as printed"; `strength`, `form`, `scheduleText` optional), fields bound with `Controller`. Local `busy`, `error`.
- **Actions:** Row press → `/(patient)/medication-reference` with `name`. "Delete" → `confirmAction("Remove medication?", "This removes it from your local list only. It does not change any prescription — talk to your clinician before stopping any medicine.", "Delete", …, destructive)` → `repo.deleteMedication(id)` + invalidate `["medications", scopeId]`. "Add to my list" → `handleSubmit(add)` → `repo.upsertMedication({ id: newId(), patientScope: scopeId, name, strength?, form?, scheduleText?, startedAt: now, provenance: "manual" })`, `reset()`, invalidate `["medications", scopeId]`.
- **Edit guide:** To add/change a form field, edit the Zod `schema`, `defaultValues`, the `Controller`/`TextField` block, and the `upsertMedication` payload together. Copy keys: `medications.*` (plus `common.delete`).
- **Watch out:** Schedule is recorded verbatim in the patient's words — never parse it into dosing advice, reminders-as-prescription, or dose changes. Keep the "Information only — not medical advice" badge and the delete-dialog clinician warning.

### Medication reference — `apps/mobile/app/(patient)/medication-reference.tsx`
- **Route:** `/medication-reference`, optional param `name` (prefills + auto-submits search) · **Role/gate:** **explicit capability check** — `can(app.role, "medication_info")` from `@medora/medical-policy`; guests get the locked card
- **Purpose:** Search vetted/licensed reference packs for a medication and summarize from those sources only.
- **Layout tree:**
  ```
  Screen title="Medication information"
  │      subtitle="From vetted, licensed reference packs only. No dosage advice, no
  │                prescribing, no dose changes."
  └─ Card                                             (!allowed)
     │  ├─ Badge "Patient account needed" tone=warning
     │  ├─ Text "Medication reference information is available in patient and clinician
     │  │        mode. Guest mode can still organize records and prepare visits."
     │  └─ Button "Choose patient mode" variant=secondary
     | <>                                             (allowed)
         ├─ TextField "Medication name" placeholder="e.g. Metformin" autoCapitalize=words
         ├─ Button "Search references" disabled={query.trim().length < 2}
         ├─ LoadingRows rows=2                        (references fetching)
         │  | EmptyState "No vetted reference found"  (submitted, zero results)
         │  |   body="Medora will not invent medication information. Install a licensed
         │  |         reference pack from the reference library, or ask your clinician
         │  |         or pharmacist."  actionLabel="Reference library"
         │  | Card × reference chunks
         │      ├─ Text chunk.title (title3)
         │      ├─ Text chunk.body (body6)
         │      └─ Text "{sourceLabel} · {packId}" (caption5, muted)
         ├─ SectionTitle "Plain-language summary"
         │     subtitle="Generated on-device from the sources above; abstains without them."
         ├─ EngineBanner compact
         ├─ Button "Summarize from sources" loading=busy disabled={submitted < 2 chars}
         └─ AiResultView result=result
       </>
  ```
- **Components used:** `Screen`, `Badge`, `Button`, `Card`, `EmptyState`, `SectionTitle`, `TextField`
- **Data & state:** `useApp()` (`role`, `locale`, `modelId`), `usePatientScope()`. Local `query`/`submitted` (both seeded from `params.name`), `busy`, `result`. References via `useQuery(["referenceSearch", submitted], repo.searchReferences(submitted, 8))`, enabled at ≥2 chars. No `ErrorState`; empty results use the `EmptyState` above.
- **Actions:** "Choose patient mode" → `/(onboarding)/role`. "Search references" sets `submitted` and clears `result`. Empty-state action → `/(doctor)/reference-library`. "Summarize from sources" → `runAi(() => aiService.medicationInfo({ role, locale, patientScope, medicationName: submitted, modelId }))` → `AiResultView`.
- **Edit guide:** Copy keys: `medRef.*`. Result count is the `8` in `repo.searchReferences(submitted.trim(), 8)`. The gate is the single `allowed` const — change policy in `@medora/medical-policy`, not by hardcoding roles here.
- **Watch out:** This is the one patient page with a real capability gate; authorization must also hold in the service (`aiService.medicationInfo` receives `role`) — hiding UI alone is not the control. No sources → honest "No vetted reference found" and AI abstention; never invent medication information, dosage advice, or prescribing content.

### Visit prep — `apps/mobile/app/(patient)/visit-prep.tsx`
- **Route:** `/visit-prep` (hidden tab) · **Role/gate:** no in-file check; `app.role` passed to `aiService.visitQuestions`
- **Purpose:** Generate clinician-discussion questions from confirmed values + a bring-list checklist.
- **Layout tree:**
  ```
  Screen title="Prepare your visit"
  │      subtitle="Questions grounded in your confirmed values and medication list — to
  │                discuss with your clinician, not a diagnosis."
  ├─ Card
  │  ├─ Badge "{n} confirmed values · {n} medications" tone=accent
  │  └─ Text "Only confirmed values are used. Unconfirmed OCR values are never sent
  │           to the model."
  ├─ TextField "Main concern (optional)" multiline
  │     placeholder="e.g. Review my latest blood tests and blood pressure medicine"
  ├─ EngineBanner compact
  ├─ Button "Generate visit questions" loading=busy
  ├─ AiResultView result=result
  ├─ <>                                               (only questionsText() non-null)
  │  ├─ Badge "Saved to your records" tone=success    (only saved)
  │  ├─ Text error accessibilityRole=alert            (only error)
  │  ├─ Button "Save questions" variant=secondary disabled=saved
  │  └─ Button "Share questions" variant=secondary
  ├─ SectionTitle "Visit checklist"
  ├─ ToggleRow × 5 checklist items (local checked state)
  │     "Bring your medication list" / "Bring recent lab reports" /
  │     "Note symptoms and when they started" / "Write down allergies" /
  │     "Prepare insurance or referral documents"
  └─ Button "Appointments" variant=secondary
  ```
- **Components used:** `Screen`, `Badge`, `Button`, `Card`, `SectionTitle`, `TextField`, `ToggleRow`
- **Data & state:** `useObservations(scopeId)` filtered to confirmed, `useMedications(scopeId)` (count only). Local `concern`, `busy`, `result`, `saved`, `error`, `checklist: Record<string, boolean>` (not persisted). No loading/empty/error state for the data hooks; save failures show inline `error`.
- **Actions:** "Generate visit questions" → `runAi(() => aiService.visitQuestions({ role, locale, patientScope, observations: confirmed, concerns: concern.trim() || undefined, modelId }))`. Save/Share appear only when `result.status === "ok"` and `output.kind === "visit_questions"` (`questionsText()` formats `"{i}. {question}\n   Why: {why}"`). "Save questions" → `repo.upsertNote({ kind: "visit_questions", body, status: "ai_draft", sourceIds, policyVersion: POLICY_VERSION, … })` + invalidate `["notes", scopeId]`. "Share questions" → `shareText("Prepare your visit", questionsText())`. "Appointments" → `/(shared)/appointments`.
- **Edit guide:** Checklist items are the `checklistItems` array (`visitPrep.c1`–`c5`). Copy keys: `visitPrep.*`. To change the saved-note shape, edit the `repo.upsertNote` payload in `save()` (keep `status: "ai_draft"` and `policyVersion`).
- **Watch out:** Only confirmed observations go to the model — never unconfirmed OCR values. Generated questions are an AI draft for discussion, not a diagnosis; engine-unavailable/abstention states render via `AiResultView` and must not be replaced with canned questions.

### Summary & export — `apps/mobile/app/(patient)/summary-export.tsx`
- **Route:** `/summary-export` (hidden tab) · **Role/gate:** no in-file check; `app.role` passed to `aiService.clinicianSummary` and recorded in the export audit entry
- **Purpose:** Review a deterministic record summary, export/share it after explicit review, optionally draft an AI summary.
- **Layout tree:**
  ```
  Screen title="Summary and export"
  │      subtitle="Review exactly what leaves this device. Export happens only when you tap share."
  ├─ SectionTitle "Record summary (no AI)"
  │     subtitle="Built deterministically from your confirmed records — always available offline."
  ├─ Card
  │  └─ Text selectable deterministicSummary (body6)
  ├─ ToggleRow "I reviewed this summary"
  │     subtitle="Required before export. Check names, values and medications."
  ├─ Badge "Export file prepared" tone=success        (only exportedUri)
  ├─ Text error accessibilityRole=alert               (only error)
  ├─ Button "Export / share summary" disabled={!reviewed}
  ├─ SectionTitle "AI summary draft"
  │     subtitle="On-device, source-linked, and labeled as a draft requiring review."
  ├─ EngineBanner compact
  ├─ Button "Generate AI summary" variant=secondary loading=busy
  └─ AiResultView result=result
  ```
  The summary text itself is built in code (not i18n): `Medora AI summary — {displayName} — {date}`, then "Confirmed lab values:" (`- {name}: {value} {unit} ({flagLabel})` or "- None confirmed yet"), "Medications (as recorded by the patient):", "Documents:", "Visits:", closing "Generated locally from confirmed records. Verify against original reports. Not a diagnosis or prescription."
- **Components used:** `Screen`, `Badge`, `Button`, `Card`, `SectionTitle`, `ToggleRow`
- **Data & state:** `useDocuments`, `useObservations` (confirmed only), `useMedications`, `useEncounters` (all `scopeId`), `usePatientScope()` (`current.displayName`). `deterministicSummary` is a `useMemo` string. Local `reviewed`, `busy`, `result`, `error`, `exportedUri`. No loading/empty states — empty sections render as "- None…" lines inside the summary.
- **Actions:** "Export / share summary" (only when `reviewed`) → `vault.vaultExportTemp("medora-summary.txt", deterministicSummary, "text/plain")` if available, then `shareText("Medora summary", deterministicSummary)`, then best-effort `repo.recordAudit({ action: "summary_exported", actorRole: app.role, entity: "patient_scope", entityId: scopeId, … })`. "Generate AI summary" → `runAi(() => aiService.clinicianSummary({ role, locale, patientScope, observations: confirmed, notesText: deterministicSummary, modelId }))`.
- **Edit guide:** To change summary content/order, edit the `lines` array in the `deterministicSummary` `useMemo`. Copy keys: `summary.*`. The review gate is `reviewed` state + the button `disabled` prop + the early return in `exportFile()`.
- **Watch out:** Export is user-reviewed and user-initiated only — keep the `reviewed` gate, the exact-text preview, and the audit record. Only confirmed values are included; flags are deterministic range labels. The AI summary is a labeled draft, never a replacement for the deterministic summary, and its engine-unavailable state must stay honest.

### Permissions — `apps/mobile/app/(patient)/permissions.tsx`
- **Route:** `/permissions` (hidden tab; reached from Profile) · **Role/gate:** no in-file check; toggles write consent records for `scopeId`
- **Purpose:** Show device permission status and record data-permission choices in consent history.
- **Layout tree:**
  ```
  Screen title="Permissions"
  │      subtitle="Medora asks only for what a feature needs, and records your data
  │                choices in consent history."
  ├─ SectionTitle "Device permissions"
  ├─ ListRow "Camera"
  │     subtitle="Granted — used only to scan documents into your vault"
  │              | "Not granted yet" | "Denied — enable in system settings"
  │     right=Badge "On" tone=success | "Off" tone=neutral
  ├─ Button "Allow camera" variant=secondary          (only !granted && canAskAgain)
  ├─ ListRow "Photo library"
  │     subtitle="Status: {granted|not asked|denied|unknown} — used only to import
  │               report photos you pick"
  │     right=Badge "On" | "Off"
  ├─ Button "Open system settings" variant=secondary
  ├─ SectionTitle "Data permissions"
  ├─ ToggleRow "Keep everything on this device"
  │     subtitle="Local-only mode: no uploads, no cloud inference."  value=app.localOnly
  ├─ ToggleRow "Share anonymous usage analytics"
  │     subtitle="Off by default. Never includes health content."    value=analytics
  ├─ Text error accessibilityRole=alert               (only error)
  ├─ Card
  │  └─ Text "Microphone, notifications and health-platform access are not requested in
  │           this version. If a future feature needs them, Medora will ask in context
  │           with a plain-language reason."
  ├─ Button "Consent history" variant=secondary
  └─ Button "Sharing" variant=secondary
  ```
- **Components used:** `Screen`, `Badge`, `Button`, `Card`, `ListRow`, `SectionTitle`, `ToggleRow`
- **Data & state:** `useCameraPermissions()`; photo status fetched once in `useEffect` via `ImagePicker.getMediaLibraryPermissionsAsync()` into local `photos` string; `analytics` is local state (default false, not read from a store); `app.localOnly` from `useApp()`. Local `error` for consent-write failures.
- **Actions:** "Allow camera" → `requestCamera`; "Open system settings" → `Linking.openSettings()`. Each toggle goes through `recordToggle(kind, granted, apply)`: applies locally (`app.set({ localOnly: v })` or `setAnalytics(v)`) and records `repo.recordConsent({ patientScope: scopeId, kind: "local_only_mode" | "analytics", granted, createdAt })`. "Consent history" → `/(shared)/consent-history`; "Sharing" → `/(shared)/sharing`.
- **Edit guide:** Copy keys: `permissions.*` plus `localOnly.toggle`, `privacy.analytics`, `privacy.analyticsSub`, `scanner.allowCamera`. To add a data toggle, add a `ToggleRow` wired through `recordToggle` with a new consent `kind`.
- **Watch out:** Every data-permission change must be recorded in consent history — never flip a toggle silently. Analytics copy must keep "Off by default. Never includes health content." Turning local-only off does not itself upload anything; do not imply cloud inference starts automatically.

### Profile — `apps/mobile/app/(patient)/profile.tsx`
- **Route:** `/profile` · **Role/gate:** no page-level check; clinician-only button branch on `app.role === "clinician"`
- **Purpose:** Identity card, switch/add isolated people (patient scopes) on this device, manage links, sign out.
- **Layout tree:**
  ```
  Screen title="Profile"
  │      subtitle="Profiles are isolated: records never mix between people on this device."
  ├─ Card
  │  └─ View row
  │     ├─ View 56×56 circle (theme.surfaceMuted) → Text initials(displayName)
  │     └─ View
  │        ├─ Text displayName (title2)
  │        └─ View row (wrap) of Badge: titleCase(app.role) tone=accent
  │              + "Local-only on" tone=success        (only app.localOnly)
  │              + "SYNTHETIC DEMO" tone=warning       (only app.demoMode)
  │              + "SYNTHETIC" tone=warning            (only current.synthetic)
  ├─ SectionTitle "People on this device"
  │     subtitle="Switching changes which records every screen shows."
  ├─ ListRow × scopes (archived filtered out)
  │     title=s.displayName
  │     subtitle="SYNTHETIC demo profile" | "Born {dateOfBirth}" | "Local profile"
  │     right=Badge "Active" tone=accent              (only s.id === scopeId)
  ├─ TextField "Add a family profile" placeholder="Name" autoCapitalize=words
  ├─ Text error accessibilityRole=alert               (only error)
  ├─ Button "Add profile" variant=secondary loading=busy disabled={!newScopeName.trim()}
  ├─ SectionTitle "Manage"
  ├─ ListRow × links (title / subtitle):
  │     "Medications" / "Your medication list and vetted references"
  │     "Lab results and trends" / "Confirmed values with printed-range checks"
  │     "Appointments" / "Visits and preparation"
  │     "Permissions" / "Camera, files and data permissions"
  │     "Settings" / "Theme, language, model, storage, security"
  │     "Export or delete data" / "User-reviewed export and deletion"
  ├─ Button "Open doctor workspace"                   (app.role === "clinician")
  │  | Button "Clinician sign-in and verification" variant=secondary   (otherwise)
  ├─ Button "Sign out" variant=ghost
  └─ DemoSeedButton
  ```
- **Components used:** `Screen`, `Badge`, `Button`, `Card`, `ListRow`, `SectionTitle`, `TextField`
- **Data & state:** `useApp()` (`role`, `localOnly`, `demoMode`, `profileId`), `usePatientScope()` (`scopeId`, `current`, `scopes`). Profile via `useQuery(["profile", app.profileId], repo.getProfile)`, enabled only with an id; `displayName` falls back profile → current scope → "Guest". Local `newScopeName`, `busy`, `error`. No loading/empty state for scopes (empty list renders nothing).
- **Actions:** Scope row press → `app.set({ patientScopeId: s.id })` (switches every screen's records). "Add profile" → `repo.createPatientScope({ ownerProfileId: app.profileId ?? "guest-local", displayName, createdAt })`, switches to the new scope, invalidates `["patientScopes"]`. Manage rows push `/(patient)/medications`, `/(patient)/lab-results`, `/(shared)/appointments`, `/(patient)/permissions`, `/(shared)/settings`, `/(shared)/export-delete`. "Open doctor workspace" → `router.replace("/(doctor)")`; "Clinician sign-in and verification" → `/(onboarding)/sign-in`. "Sign out" → `confirmAction("Sign out?", "Local records stay encrypted on this device. Doctor features lock until you sign in and verify again.", "Sign out", …)` → best-effort `auth.signOut()` (`src/api/auth`), `app.set({ role: "guest", professionalStatus: null })`, `router.replace("/(patient)")`.
- **Edit guide:** Manage links are the `links` array (`title`/`subtitle`/`route`, keys `profile.medications*`, `profile.lab*`, `profile.appointments*`, `profile.permissions*`, `profile.settings*`, `profile.export*`). Avatar size/initials are the 56×56 `View` + `initials()` from `src/features/format`. Copy keys: `profile.*` plus `localOnly.on`, `common.active`.
- **Watch out:** Scopes are isolated vaults — switching scope must never merge or leak records between people, and synthetic profiles must keep their "SYNTHETIC" badges. Sign-out keeps local records encrypted on device and drops role to guest; do not delete data on sign-out.
