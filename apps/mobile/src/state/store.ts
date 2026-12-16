import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { create } from "zustand";

import { getSessionPointerDatabase } from "../db/database";
import type {
  EngineState,
  ProfessionalStatus,
  Role,
} from "../shared/types";

/**
 * Global UI/session state (zustand).
 *
 * Persistence rule (AGENTS.md / PRD §2-§3): small non-PHI preferences live
 * in SecureStore; non-PHI session pointers (role, opaque profileId,
 * patientScopeId) live in the encrypted SQLCipher vault database so they
 * survive cold start without exposing identifiers in SecureStore. Patient
 * records, professional status, engine state and lock state are never
 * persisted here — records belong in the SQLCipher vault (Team A2 `src/db`),
 * keys in the platform key store. SecureStore is not available on web;
 * there prefs are memory-only.
 */

export type Locale = "en" | "ar";
export type ThemePreference = "system" | "light" | "dark";

export interface AppState {
  role: Role;
  profileId: string | null;
  patientScopeId: string | null;
  locale: Locale;
  arabicEnabled: boolean;
  themePreference: ThemePreference;
  engineState: EngineState;
  modelId: string | null;
  onboarded: boolean;
  /** True = no cloud sync / no PHI leaves the device (P0 default, PRD §6). */
  localOnly: boolean;
  professionalStatus: ProfessionalStatus;
  locked: boolean;
  demoMode: boolean;
  /** True once `hydrate()` has run (successfully or as a no-op). */
  hydrated: boolean;

  setRole: (role: Role) => void;
  setProfileId: (profileId: string | null) => void;
  setPatientScopeId: (patientScopeId: string | null) => void;
  /** Alias for setPatientScopeId. */
  setPatientScope: (patientScopeId: string | null) => void;
  setLocale: (locale: Locale) => void;
  setArabicEnabled: (enabled: boolean) => void;
  setThemePreference: (themePreference: ThemePreference) => void;
  /** Alias for setThemePreference. */
  setTheme: (themePreference: ThemePreference) => void;
  setEngineState: (engineState: EngineState) => void;
  setModelId: (modelId: string | null) => void;
  setOnboarded: (onboarded: boolean) => void;
  setLocalOnly: (localOnly: boolean) => void;
  setProfessionalStatus: (
    status: ProfessionalStatus | ProfessionalStatus["status"],
  ) => void;
  setLocked: (locked: boolean) => void;
  setDemoMode: (demoMode: boolean) => void;
  /** Load persisted non-PHI prefs. Safe to call repeatedly / on web. */
  hydrate: () => Promise<void>;
  /** Reset session state to guest defaults (keeps persisted prefs). */
  resetSession: () => void;
}

/** The only fields ever written to SecureStore. No PHI, no identifiers. */
interface PersistedPrefs {
  locale: Locale;
  arabicEnabled: boolean;
  themePreference: ThemePreference;
  onboarded: boolean;
  localOnly: boolean;
  demoMode: boolean;
}

export const PREFS_STORAGE_KEY = "medora.prefs.v1";

/** Non-PHI session pointers persisted in the encrypted vault DB. */
interface SessionPointers {
  role: Role;
  profileId: string | null;
  patientScopeId: string | null;
}

const VALID_ROLES: ReadonlySet<string> = new Set([
  "guest",
  "patient",
  "clinician",
  "admin",
]);

const IDENTIFIER_RE = /^[A-Za-z0-9._:-]{1,128}$/;

function sanitizeIdentifier(value: unknown): string | null {
  return typeof value === "string" && IDENTIFIER_RE.test(value) ? value : null;
}

function sanitizePointers(raw: unknown): Partial<SessionPointers> {
  if (typeof raw !== "object" || raw === null) return {};
  const r = raw as Record<string, unknown>;
  const out: Partial<SessionPointers> = {};
  if (typeof r.role === "string" && VALID_ROLES.has(r.role)) {
    out.role = r.role as Role;
  }
  out.profileId = sanitizeIdentifier(r.profile_id ?? r.profileId);
  out.patientScopeId = sanitizeIdentifier(
    r.patient_scope_id ?? r.patientScopeId,
  );
  return out;
}

async function loadSessionPointers(): Promise<Partial<SessionPointers>> {
  try {
    const db = await getSessionPointerDatabase();
    if (!db) return {};
    const row = await db.getFirstAsync<Record<string, unknown>>(
      "SELECT role, profile_id, patient_scope_id FROM session_pointers WHERE id = 1;",
    );
    return row ? sanitizePointers(row) : {};
  } catch {
    // Encrypted DB unavailable/locked: fall back to defaults, never crash.
    return {};
  }
}

let pointerWriteQueue: Promise<void> = Promise.resolve();

function persistSessionPointers(pointers: SessionPointers): Promise<void> {
  // Serialize writes so rapid setter calls cannot land out of order.
  pointerWriteQueue = pointerWriteQueue.then(async () => {
    try {
      const db = await getSessionPointerDatabase();
      if (!db) return;
      await db.runAsync(
        `INSERT INTO session_pointers (id, role, profile_id, patient_scope_id, updated_at)
         VALUES (1, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           role = excluded.role,
           profile_id = excluded.profile_id,
           patient_scope_id = excluded.patient_scope_id,
           updated_at = excluded.updated_at;`,
        [
          pointers.role,
          pointers.profileId,
          pointers.patientScopeId,
          new Date().toISOString(),
        ],
      );
    } catch {
      // Best-effort; never log identifiers or crash the app.
    }
  });
  return pointerWriteQueue;
}

const DEFAULT_PREFS: PersistedPrefs = {
  locale: "en",
  arabicEnabled: false,
  themePreference: "system",
  onboarded: false,
  localOnly: true,
  demoMode: false,
};

async function secureStoreAvailable(): Promise<boolean> {
  if (Platform.OS === "web") return false;
  try {
    return await SecureStore.isAvailableAsync();
  } catch {
    return false;
  }
}

async function persistPrefs(prefs: PersistedPrefs): Promise<void> {
  try {
    if (!(await secureStoreAvailable())) return;
    await SecureStore.setItemAsync(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Prefs persistence is best-effort; never crash the app over it and
    // never log the payload.
  }
}

function prefsFrom(state: AppState): PersistedPrefs {
  return {
    locale: state.locale,
    arabicEnabled: state.arabicEnabled,
    themePreference: state.themePreference,
    onboarded: state.onboarded,
    localOnly: state.localOnly,
    demoMode: state.demoMode,
  };
}

function sanitizePrefs(raw: unknown): Partial<PersistedPrefs> {
  if (typeof raw !== "object" || raw === null) return {};
  const r = raw as Record<string, unknown>;
  const out: Partial<PersistedPrefs> = {};
  if (r.locale === "en" || r.locale === "ar") out.locale = r.locale;
  if (typeof r.arabicEnabled === "boolean") out.arabicEnabled = r.arabicEnabled;
  if (
    r.themePreference === "system" ||
    r.themePreference === "light" ||
    r.themePreference === "dark"
  ) {
    out.themePreference = r.themePreference;
  }
  if (typeof r.onboarded === "boolean") out.onboarded = r.onboarded;
  if (typeof r.localOnly === "boolean") out.localOnly = r.localOnly;
  if (typeof r.demoMode === "boolean") out.demoMode = r.demoMode;
  return out;
}

export const useAppStore = create<AppState>()((set, get) => {
  /** Set state, then fire-and-forget persist of the non-PHI prefs subset. */
  const setAndPersist = (partial: Partial<AppState>) => {
    set(partial);
    void persistPrefs(prefsFrom(get()));
  };

  /** Set state, then persist the non-PHI pointers in the encrypted DB. */
  const setAndPersistPointers = (partial: Partial<AppState>) => {
    set(partial);
    const s = get();
    void persistSessionPointers({
      role: s.role,
      profileId: s.profileId,
      patientScopeId: s.patientScopeId,
    });
  };

  return {
    role: "guest",
    profileId: null,
    patientScopeId: null,
    ...DEFAULT_PREFS,
    engineState: "absent",
    modelId: null,
    professionalStatus: { status: "not_submitted" },
    locked: false,
    hydrated: false,

    setRole: (role) => setAndPersistPointers({ role }),
    setProfileId: (profileId) => setAndPersistPointers({ profileId }),
    setPatientScopeId: (patientScopeId) =>
      setAndPersistPointers({ patientScopeId }),
    setPatientScope: (patientScopeId) =>
      setAndPersistPointers({ patientScopeId }),
    setLocale: (locale) => setAndPersist({ locale }),
    setArabicEnabled: (arabicEnabled) => setAndPersist({ arabicEnabled }),
    setThemePreference: (themePreference) => setAndPersist({ themePreference }),
    setTheme: (themePreference) => setAndPersist({ themePreference }),
    setEngineState: (engineState) => set({ engineState }),
    setModelId: (modelId) => set({ modelId }),
    setOnboarded: (onboarded) => setAndPersist({ onboarded }),
    setLocalOnly: (localOnly) => setAndPersist({ localOnly }),
    setProfessionalStatus: (status) =>
      set({
        professionalStatus:
          typeof status === "string" ? { status } : status,
      }),
    setLocked: (locked) => set({ locked }),
    setDemoMode: (demoMode) => setAndPersist({ demoMode }),

    hydrate: async () => {
      try {
        if (await secureStoreAvailable()) {
          const prefsRaw = await SecureStore.getItemAsync(PREFS_STORAGE_KEY);
          if (prefsRaw) {
            const prefs = sanitizePrefs(JSON.parse(prefsRaw) as unknown);
            // Arabic stays gated by the i18n evaluation flag; a persisted
            // "ar" locale without arabicEnabled must not enable Arabic UI.
            if (prefs.locale === "ar" && !prefs.arabicEnabled) {
              prefs.locale = "en";
            }
            set(prefs);
          }
        }
      } catch {
        // Corrupt/unavailable prefs: fall back to defaults, stay usable.
      }
      // Rehydrate session pointers from the encrypted vault DB before
      // LockGate calls setActiveVaultId(role, profileId). Failure here must
      // not discard prefs above.
      try {
        const pointers = await loadSessionPointers();
        if (Object.keys(pointers).length > 0) {
          set(pointers);
        }
      } catch {
        // Encrypted DB unavailable/locked: keep defaults.
      } finally {
        set({ hydrated: true });
      }
    },

    resetSession: () => {
      set({
        role: "guest",
        profileId: null,
        patientScopeId: null,
        engineState: "absent",
        modelId: null,
        professionalStatus: { status: "not_submitted" },
        locked: false,
      });
      void persistSessionPointers({
        role: "guest",
        profileId: null,
        patientScopeId: null,
      });
    },
  };
});

export default useAppStore;
