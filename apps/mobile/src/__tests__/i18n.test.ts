import i18n, {
  ARABIC_EVALUATION_GATE,
  getCurrentLocale,
  initI18n,
  resources,
  setLocale,
} from "../i18n";
import { useAppStore } from "../state/store";

function collectKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === "object" && value !== null
      ? collectKeys(value as Record<string, unknown>, path)
      : [path];
  });
}

beforeAll(() => {
  initI18n("en");
});

describe("Arabic evaluation gate", () => {
  it("is closed until clinical language evaluation passes", () => {
    expect(ARABIC_EVALUATION_GATE).toBe(false);
  });

  it("setLocale('ar') no-ops with a warning and stays English", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    expect(setLocale("ar")).toBe(false);
    expect(warn).toHaveBeenCalled();
    expect(getCurrentLocale()).toBe("en");
    expect(useAppStore.getState().locale).toBe("en");
    expect(useAppStore.getState().arabicEnabled).toBe(false);
    warn.mockRestore();
  });

  it("setLocale('en') applies", () => {
    expect(setLocale("en")).toBe(true);
    expect(getCurrentLocale()).toBe("en");
  });
});

describe("resources", () => {
  it("Arabic has exactly the same core keys as English", () => {
    const enKeys = collectKeys(
      resources.en.translation as unknown as Record<string, unknown>,
    ).sort();
    const arKeys = collectKeys(
      resources.ar.translation as unknown as Record<string, unknown>,
    ).sort();
    expect(arKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThan(50);
  });

  it("resolves core keys and English defaults via t(key, default)", () => {
    expect(i18n.t("nav.home", "Home")).toBe("Home");
    expect(i18n.t("safety.disclaimer", "")).toMatch(/does not diagnose/i);
    expect(i18n.t("engine.engineUnavailable", "")).toMatch(/no cloud/i);
    expect(i18n.t("missing.key", "Fallback text")).toBe("Fallback text");
  });
});
