import * as SecureStore from "expo-secure-store";

import { getSessionPointerDatabase } from "../db/database";
import { PREFS_STORAGE_KEY, useAppStore } from "../state/store";

jest.mock("../db/database", () => ({
  getSessionPointerDatabase: jest.fn(),
}));

const secureStoreMap = (
  SecureStore as unknown as { __store: Map<string, string> }
).__store;

const pointerState: {
  row: {
    role: string;
    profile_id: string | null;
    patient_scope_id: string | null;
  } | null;
} = { row: null };

const pointerDb = {
  execAsync: jest.fn(async () => undefined),
  runAsync: jest.fn(
    async (sql: string, params?: (string | number | null)[]) => {
      if (sql.includes("INSERT INTO session_pointers") && params) {
        pointerState.row = {
          role: String(params[0]),
          profile_id: params[1] === null ? null : String(params[1]),
          patient_scope_id: params[2] === null ? null : String(params[2]),
        };
      }
      return { lastInsertRowId: 1, changes: 1 };
    },
  ),
  getAllAsync: jest.fn(async () => []),
  getFirstAsync: jest.fn(async () => pointerState.row),
  withTransactionAsync: jest.fn(async (task: () => Promise<void>) => task()),
  closeAsync: jest.fn(async () => undefined),
};

const flushAsync = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  secureStoreMap.clear();
  pointerState.row = null;
  (getSessionPointerDatabase as jest.Mock).mockResolvedValue(pointerDb);
  useAppStore.setState({
    role: "guest",
    profileId: null,
    patientScopeId: null,
    locale: "en",
    arabicEnabled: false,
    themePreference: "system",
    engineState: "absent",
    modelId: null,
    onboarded: false,
    localOnly: true,
    professionalStatus: { status: "not_submitted" },
    locked: false,
    demoMode: false,
    hydrated: false,
  });
});

describe("useAppStore setters", () => {
  it("starts as local-only guest with no model", () => {
    const s = useAppStore.getState();
    expect(s.role).toBe("guest");
    expect(s.localOnly).toBe(true);
    expect(s.engineState).toBe("absent");
    expect(s.professionalStatus.status).toBe("not_submitted");
  });

  it("applies session setters", () => {
    const s = useAppStore.getState();
    s.setRole("clinician");
    s.setProfileId("profile-1");
    s.setPatientScopeId("scope-1");
    s.setEngineState("ready");
    s.setModelId("medgemma-test");
    s.setLocked(true);
    const next = useAppStore.getState();
    expect(next.role).toBe("clinician");
    expect(next.profileId).toBe("profile-1");
    expect(next.patientScopeId).toBe("scope-1");
    expect(next.engineState).toBe("ready");
    expect(next.modelId).toBe("medgemma-test");
    expect(next.locked).toBe(true);
  });

  it("normalizes a professional-status string into the contracts object", () => {
    useAppStore.getState().setProfessionalStatus("verified");
    expect(useAppStore.getState().professionalStatus).toEqual({
      status: "verified",
    });
    useAppStore
      .getState()
      .setProfessionalStatus({ status: "pending", jurisdiction: "EG" });
    expect(useAppStore.getState().professionalStatus.jurisdiction).toBe("EG");
  });

  it("resetSession returns to guest without touching prefs", () => {
    const s = useAppStore.getState();
    s.setRole("patient");
    s.setProfileId("profile-1");
    s.setThemePreference("dark");
    s.resetSession();
    const next = useAppStore.getState();
    expect(next.role).toBe("guest");
    expect(next.profileId).toBeNull();
    expect(next.themePreference).toBe("dark");
  });
});

describe("persistence (non-PHI prefs only)", () => {
  it("persists only the prefs subset — no identifiers or PHI fields", async () => {
    const s = useAppStore.getState();
    s.setProfileId("profile-secret-id");
    s.setPatientScopeId("scope-secret-id");
    s.setRole("clinician");
    s.setThemePreference("dark");
    s.setOnboarded(true);
    await flushAsync();

    const raw = secureStoreMap.get(PREFS_STORAGE_KEY);
    expect(raw).toBeDefined();
    const prefs = JSON.parse(raw as string) as Record<string, unknown>;
    expect(Object.keys(prefs).sort()).toEqual(
      [
        "arabicEnabled",
        "demoMode",
        "localOnly",
        "locale",
        "onboarded",
        "themePreference",
      ].sort(),
    );
    expect(raw).not.toContain("profile-secret-id");
    expect(raw).not.toContain("scope-secret-id");
    expect(prefs.themePreference).toBe("dark");
    expect(prefs.onboarded).toBe(true);
  });

  it("hydrate restores persisted prefs and marks hydrated", async () => {
    secureStoreMap.set(
      PREFS_STORAGE_KEY,
      JSON.stringify({
        locale: "en",
        arabicEnabled: false,
        themePreference: "light",
        onboarded: true,
        localOnly: false,
        demoMode: true,
      }),
    );
    await useAppStore.getState().hydrate();
    const s = useAppStore.getState();
    expect(s.hydrated).toBe(true);
    expect(s.themePreference).toBe("light");
    expect(s.onboarded).toBe(true);
    expect(s.localOnly).toBe(false);
    expect(s.demoMode).toBe(true);
  });

  it("hydrate never enables Arabic from a stale persisted locale alone", async () => {
    secureStoreMap.set(
      PREFS_STORAGE_KEY,
      JSON.stringify({ locale: "ar", arabicEnabled: false }),
    );
    await useAppStore.getState().hydrate();
    expect(useAppStore.getState().locale).toBe("en");
  });

  it("hydrate tolerates corrupt prefs", async () => {
    secureStoreMap.set(PREFS_STORAGE_KEY, "{not json");
    await expect(useAppStore.getState().hydrate()).resolves.toBeUndefined();
    expect(useAppStore.getState().hydrated).toBe(true);
  });
});

describe("encrypted session pointers (role / profileId / patientScopeId)", () => {
  it("persists pointers in the encrypted DB, not SecureStore", async () => {
    const s = useAppStore.getState();
    s.setRole("patient");
    s.setProfileId("patient-1234");
    s.setPatientScopeId("scope-1234");
    await flushAsync();
    await flushAsync();

    expect(pointerState.row).toEqual({
      role: "patient",
      profile_id: "patient-1234",
      patient_scope_id: "scope-1234",
    });
    const raw = secureStoreMap.get(PREFS_STORAGE_KEY) ?? "";
    expect(raw).not.toContain("patient-1234");
    expect(raw).not.toContain("scope-1234");
  });

  it("hydrate restores pointers before the app selects a vault", async () => {
    pointerState.row = {
      role: "clinician",
      profile_id: "profile-9",
      patient_scope_id: "scope-9",
    };
    await useAppStore.getState().hydrate();
    const s = useAppStore.getState();
    expect(s.hydrated).toBe(true);
    expect(s.role).toBe("clinician");
    expect(s.profileId).toBe("profile-9");
    expect(s.patientScopeId).toBe("scope-9");
  });

  it("resetSession clears persisted pointers to guest", async () => {
    pointerState.row = {
      role: "patient",
      profile_id: "profile-1",
      patient_scope_id: "scope-1",
    };
    useAppStore.getState().resetSession();
    await flushAsync();
    await flushAsync();
    expect(pointerState.row).toEqual({
      role: "guest",
      profile_id: null,
      patient_scope_id: null,
    });
  });

  it("hydrate tolerates an unavailable encrypted DB", async () => {
    (getSessionPointerDatabase as jest.Mock).mockResolvedValue(null);
    await useAppStore.getState().hydrate();
    const s = useAppStore.getState();
    expect(s.hydrated).toBe(true);
    expect(s.role).toBe("guest");
  });
});
