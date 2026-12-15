# Team A internal interfaces — all workers code to this exactly

Shared types: `src/shared/types.ts`. Workspace contracts: `@medora/contracts|medical-policy|prompts|design-system`.

## A2 services (exact exports)
- `src/db/database.ts`: `getDatabase(): Promise<SQLiteDatabase|null>` (null on web/unavailable), `isDatabaseAvailable(): boolean`, `runMigrations(db)`, `closeDatabase()`, `deleteAllLocalData(): Promise<void>`, `getStorageStats(): Promise<{documents:number;observations:number;conversations:number;dbAvailable:boolean}>`
- `src/db/repositories.ts`: `repositories` object with async methods (all return []/null gracefully if DB unavailable; in-memory fallback store seeded only via seedDemoData):
  profiles: upsertProfile(p), getProfile(id), listProfiles()
  patients: createPatientScope(input), listPatientScopes(ownerId?), getPatientScope(id), archivePatientScope(id)
  documents: insertDocument(d,pages), listDocuments(scope), getDocument(id), updateDocumentState(id,state), deleteDocument(id)
  observations: insertObservations(list), listObservations(scope), listObservationsForDocument(docId), confirmObservation(id, patch?), rejectObservation(id), trendFor(scope,name)
  medications: upsertMedication(m), listMedications(scope), deleteMedication(id)
  encounters: upsertEncounter(e), listEncounters(scope)
  notes: upsertNote(n), listNotes(scope), getNote(id), updateNoteStatus(id,status,approvedBy?)
  conversations: createConversation(scope,title), listConversations(scope), addMessage(m), listMessages(convId), deleteConversation(id)
  references: upsertReferencePack(pack,chunks), listReferencePacks(), searchReferences(query,limit?) -> ReferenceChunk[] (FTS5 when available)
  consent/audit: recordConsent(e), listConsent(scope), recordAudit(e), listAudit(limit?)
  models: upsertModelInstallation(m), listModelInstallations(), deleteModelInstallation(modelId)
  outbox: enqueueOutbox(item), listOutbox(), removeOutbox(id), markOutboxAttempt(id,error)
  search: searchAll(scope,query) -> {documents,observations,messages,references}
  `seedDemoData(): Promise<void>` synthetic, clearly labeled, idempotent.
- `src/security/keys.ts`: `ensureVaultKey(): Promise<string|null>`, `unlockWithBiometrics(): Promise<boolean>`, `isBiometricAvailable()`, `lockApp()`, `wipeKeys()`
- `src/security/vault.ts`: `vaultImportFile(sourceUri, documentId): Promise<{vaultPath:string;sha256:string;bytes:number}>`, `vaultReadText(vaultPath)`, `vaultDelete(vaultPath)`, `vaultExportTemp(title, contents, mime): Promise<string>` (temp file uri), `sha256Hex(data:string|Uint8Array): Promise<string>`
- `src/ai/engine.ts`: `getEngine(): MedicalEngine|null`, `isEngineAvailable(): boolean`, `probeDevice(): Promise<DeviceCapabilities>`, `subscribeEngineEvents(cb): ()=>void`, `ensureEngineLoaded(modelId): Promise<boolean>`, `generateAndCollect(req): Promise<string>` (throws EngineUnavailableError), `class EngineUnavailableError`
- `src/ai/aiService.ts`: `explainObservations(input:{role,locale,patientScope,observations,documentTitle?}):Promise<AiResult>`, `chat(input:{role,locale,patientScope,text,history?}):Promise<AiResult>`, `visitQuestions(...)`, `clinicianSummary(...)`, `soapDraft(...)`, `medicationInfo(...)` — all red-flag first, can() gate, parseAiOutput, abstain w/o sources.
- `src/ai/documentPipeline.ts`: `validateImport(input:{uri,name,mimeType?,size?}):Promise<{ok:boolean;reason?:string;mimeType:string}>`, `detectMimeFromMagic(bytes)`, `importDocument(input:{uri,name,mimeType?,patientScope,kind}):Promise<ImportResult>`, `parseLabText(text,page?):ExtractedCandidate[]` (pure, tested), `confirmCandidates(input:{documentId,patientScope,candidates}):Promise<Observation[]>`
- `src/ai/retrieval.ts`: `retrieveSources(query,scope):Promise<ReferenceChunk[]>`, `formatSourcesForPrompt(chunks):string`

## A3 (exact exports)
- `src/state/store.ts`: zustand `useAppStore` state {role,profileId,patientScopeId,locale,arabicEnabled,themePreference:'system'|'light'|'dark',engineState,modelId,onboarded,localOnly,professionalStatus,locked, demoMode, setters...} persisted ONLY non-PHI prefs (AsyncStorage not required; use expo-secure-store? NO — use in-memory + SecureStore for prefs JSON small, document it; never PHI).
- `src/i18n/index.ts`: `initI18n()`, default i18n instance, `setLocale(locale)`, `ARABIC_EVALUATION_GATE=false`, resources en+ar core keys. Screens use `t(key, 'English default')`.
- `src/api/client.ts`: `api` {getModelManifest,getReferencesManifest,getMe,submitVerification,getProfessionalStatus,deleteAccount,listConsents,revokeConsent,syncChanges,syncBatch,createUploadSession,listAppointments,createAppointment}, `setApiBaseUrl`, `ApiError`, offline-aware (throws ApiError code 'offline').
- `src/api/auth.ts`: `signInWithPkce():Promise<boolean>`, `signOut()`, `getAccessToken():Promise<string|null>`, `isAuthConfigured():boolean`
- `src/api/sync.ts`: `flushOutbox():Promise<{sent:number;failed:number}>`, `isOnline():Promise<boolean>`
- Config: package.json, app.config.ts, eas.json, babel.config.js, metro.config.js, tsconfig.json, jest.config.js, README.md, tests in `src/__tests__/*.test.ts` (pure logic; mock expo modules).

## A1 UI (exact exports)
- `src/theme/ThemeProvider.tsx`: `ThemeProvider`, `useTheme(): {theme:Theme; scheme:'light'|'dark'}`
- `src/ui/components.tsx`: Screen, Card, Button, Chip, TextField, SectionTitle, EmptyState, ErrorState, Skeleton, ListRow, Badge, Disclaimer, AiOutputView, LabTrendChart, ProgressBar, ToggleRow, SegmentedControl
- Routes under app/ per task. Screens import services above; handle unavailable states honestly; no fake AI text.
- `app/_layout.tsx` providers: Theme, QueryClient, i18n init, store hydration, lock gate.
