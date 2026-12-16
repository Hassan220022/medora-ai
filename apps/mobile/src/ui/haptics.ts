import { Platform } from "react-native";

/**
 * Native Apple haptics helper (expo-haptics), iOS-only and failure-proof.
 *
 * Every call is a no-op on web, Android, Jest, and any build where the native
 * Taptic Engine module is unavailable. Haptics are reserved for causal moments
 * (Apple `Designing Audio-Haptic Experiences`): selection changes, light
 * impact on press-down, and confirmation/notification on completion.
 */
type HapticsModule = {
  selectionAsync?: () => Promise<void>;
  impactAsync?: (style?: string) => Promise<void>;
  notificationAsync?: (type?: string) => Promise<void>;
  ImpactFeedbackStyle?: { Light?: string; Medium?: string; Heavy?: string; Soft?: string; Rigid?: string };
  NotificationFeedbackType?: { Success?: string; Warning?: string; Error?: string };
};

let cachedModule: HapticsModule | null | undefined;

function hapticsModule(): HapticsModule | null {
  if (cachedModule !== undefined) return cachedModule;
  cachedModule = null;
  if (Platform.OS !== "ios") return cachedModule;
  // Tests run under Jest with a mocked native layer: stay silent.
  try {
    if (typeof process !== "undefined" && process.env && process.env.JEST_WORKER_ID) return cachedModule;
  } catch { /* no process global: real device runtime */ }
  try {
    if (typeof require !== "function") return cachedModule;
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy native lookup: avoids crashing builds without the Taptic Engine module
    const mod = require("expo-haptics") as HapticsModule;
    if (mod && typeof mod === "object") cachedModule = mod;
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

function fire(invoke: (mod: HapticsModule) => Promise<void> | void): void {
  const mod = hapticsModule();
  if (!mod) return;
  try {
    const result = invoke(mod);
    if (result && typeof (result as Promise<void>).catch === "function") {
      (result as Promise<void>).catch(() => undefined);
    }
  } catch { /* haptics must never interrupt a press or throw */ }
}

/** Subtle selection click for chips, segments, and toggles. */
export function hapticSelection(): void {
  fire((mod) => (typeof mod.selectionAsync === "function" ? mod.selectionAsync() : undefined));
}

/** Light impact on press-down for buttons, cards, list rows, and back. */
export function hapticLight(): void {
  fire((mod) => {
    if (typeof mod.impactAsync !== "function") return undefined;
    const style = mod.ImpactFeedbackStyle?.Light ?? "light";
    return mod.impactAsync(style);
  });
}

/** Success notification (saved, confirmed, exported). */
export function hapticSuccess(): void {
  fire((mod) => {
    if (typeof mod.notificationAsync !== "function") return undefined;
    const type = mod.NotificationFeedbackType?.Success ?? "success";
    return mod.notificationAsync(type);
  });
}

/** Warning / destructive notification. */
export function hapticWarning(): void {
  fire((mod) => {
    if (typeof mod.notificationAsync !== "function") return undefined;
    const type = mod.NotificationFeedbackType?.Warning ?? "warning";
    return mod.notificationAsync(type);
  });
}
