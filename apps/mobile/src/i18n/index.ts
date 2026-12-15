import { I18nManager } from "react-native";
import * as Localization from "expo-localization";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";

import { useAppStore, type Locale } from "../state/store";
import { ar } from "./ar";
import { en } from "./en";

/**
 * i18n (i18next + react-i18next + expo-localization).
 *
 * English first. Arabic resources ship in the bundle but stay GATED behind
 * ARABIC_EVALUATION_GATE until Arabic clinical-language + OCR evaluation
 * passes (AGENTS.md, PRD §5). While the gate is false:
 *   - setLocale("ar") is a no-op that warns and returns false;
 *   - device locale "ar" still resolves to English UI;
 *   - RTL is never forced.
 * Flipping the gate to true is a clinical-evaluation decision, not a
 * translation-completeness decision.
 *
 * RTL notes: React Native layout direction is decided at startup.
 * I18nManager.forceRTL() only takes effect after an app reload/restart, so
 * enabling Arabic (post-gate) must prompt the user to restart; do not expect
 * live mirroring. Screens should use logical styles (marginStart/End,
 * paddingStart/End, start/end) so mirroring works when it lands.
 *
 * Screens use: const { t } = useTranslation(); t("nav.home", "Home")
 */
export const ARABIC_EVALUATION_GATE = false;

export const supportedLocales: readonly Locale[] = ["en", "ar"];
export const resources = {
  en: { translation: en },
  ar: { translation: ar },
};

export function isRTL(locale: Locale): boolean {
  return locale === "ar";
}

function deviceLocale(): Locale {
  try {
    const code = Localization.getLocales?.()[0]?.languageCode;
    if (code === "ar" && ARABIC_EVALUATION_GATE) return "ar";
  } catch {
    // Localization unavailable (e.g. some web/test envs): default English.
  }
  return "en";
}

function resolveLocale(requested?: Locale): Locale {
  if (requested === "ar") return ARABIC_EVALUATION_GATE ? "ar" : "en";
  if (requested === "en") return "en";
  const stored = useAppStore.getState().locale;
  if (stored === "ar" && ARABIC_EVALUATION_GATE) return "ar";
  return deviceLocale();
}

let initialized = false;

/**
 * Initialize i18n synchronously (resources are bundled; no async backend).
 * Safe to call more than once; returns the shared i18n instance.
 * Call after store hydration in app/_layout.tsx so a persisted locale wins.
 */
export function initI18n(initialLocale?: Locale): typeof i18n {
  const locale = resolveLocale(initialLocale);
  if (!initialized) {
    void i18n.use(initReactI18next).init({
      resources,
      lng: locale,
      fallbackLng: "en",
      supportedLngs: [...supportedLocales],
      interpolation: { escapeValue: false },
      react: { useSuspense: false },
      returnNull: false,
    });
    initialized = true;
  } else if (i18n.language !== locale) {
    void i18n.changeLanguage(locale);
  }
  useAppStore.getState().setLocale(locale);
  useAppStore.getState().setArabicEnabled(locale === "ar");
  return i18n;
}

/**
 * Switch locale. Returns true if applied.
 * setLocale("ar") while ARABIC_EVALUATION_GATE is false: warns, no-ops,
 * returns false, UI stays English (documented gate behavior).
 */
export function setLocale(locale: Locale): boolean {
  if (locale === "ar" && !ARABIC_EVALUATION_GATE) {
    console.warn(
      "[i18n] Arabic is gated behind clinical language evaluation " +
        "(ARABIC_EVALUATION_GATE=false); staying on English.",
    );
    return false;
  }
  if (!initialized) initI18n(locale);
  void i18n.changeLanguage(locale);
  useAppStore.getState().setLocale(locale);
  useAppStore.getState().setArabicEnabled(locale === "ar");
  try {
    // Takes effect on next app reload — see RTL notes above. Only reached
    // for Arabic after the evaluation gate is opened.
    I18nManager.allowRTL(locale === "ar");
    I18nManager.forceRTL(locale === "ar");
  } catch {
    // I18nManager unavailable (web): direction handled by CSS `dir` there.
  }
  return true;
}

export function getCurrentLocale(): Locale {
  return i18n.language === "ar" && ARABIC_EVALUATION_GATE ? "ar" : "en";
}

/** Bound t for non-component callers; components should use useTranslation. */
export const t = i18n.t.bind(i18n);

export default i18n;
