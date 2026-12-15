import * as SecureStore from "expo-secure-store";

import { PREFS_STORAGE_KEY, useAppStore } from "../state/store";

const secureStoreMap = (
  SecureStore as unknown as { __store: Map<string, string> }
).__store;

const flushAsync = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  secureStoreMap.clear();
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
