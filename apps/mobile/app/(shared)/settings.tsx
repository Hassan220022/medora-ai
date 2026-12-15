import React, { useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, ListRow, Screen, SectionTitle, SegmentedControl, ToggleRow } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { newId, nowIso, repo, useApp, usePatientScope } from "../../src/features/hooks";
import { DemoSeedButton, EngineBanner } from "../../src/features/common";
import { titleCase } from "../../src/features/format";
import * as i18nModule from "../../src/i18n";

const i18n: any = i18nModule as any;
type ThemePref = "system" | "light" | "dark";

export default function Settings() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme, scheme } = useTheme();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const [error, setError] = useState<string | null>(null);
  const arabicGateOpen = i18n.ARABIC_EVALUATION_GATE === true || app.arabicEnabled;

  const setLocale = async (locale: "en" | "ar") => {
    app.set({ locale });
    try { if (typeof i18n.setLocale === "function") await i18n.setLocale(locale); } catch { /* defaults remain */ }
  };
  const setLocalOnly = async (value: boolean) => {
    app.set({ localOnly: value });
    try {
      await repo.recordConsent({ id: newId(), patientScope: scopeId, kind: "local_only_mode", granted: value, createdAt: nowIso() });
    } catch { setError(t("settings.consentError", "Choice applied, but the consent record could not be saved.")); }
  };

  const links = [
    { title: t("shared.modelManager", "Model manager"), subtitle: t("shared.modelManagerSub", "Download, verify, load or remove the on-device model"), route: "/(shared)/model-manager" },
    { title: t("shared.storage", "Storage"), subtitle: t("shared.storageSub", "Local vault usage and cleanup"), route: "/(shared)/storage" },
    { title: t("shared.security", "Security"), subtitle: t("shared.securitySub", "Biometric lock and vault keys"), route: "/(shared)/security" },
    { title: t("profile.export", "Export or delete data"), subtitle: t("profile.exportSub", "User-reviewed export and deletion"), route: "/(shared)/export-delete" },
    { title: t("shared.appointments", "Appointments"), subtitle: t("profile.appointmentsSub", "Visits and preparation"), route: "/(shared)/appointments" },
    { title: t("permissions.sharing", "Sharing"), subtitle: t("shared.sharingSub", "Consent-based sharing controls"), route: "/(shared)/sharing" },
    { title: t("shared.clinic", "Clinic membership"), subtitle: t("shared.clinicSub", "Organization and team access"), route: "/(shared)/clinic-membership" },
    { title: t("permissions.consentHistory", "Consent history"), subtitle: t("shared.consentSub", "Every consent you granted or withdrew"), route: "/(shared)/consent-history" },
    { title: t("shared.support", "Support"), subtitle: t("shared.supportSub", "Help, safety reporting, version"), route: "/(shared)/support" },
  ];

  return (
    <Screen title={t("profile.settings", "Settings")}
      subtitle={`${t("doctor.role", "Role")}: ${titleCase(app.role)} · ${t("settings.appearanceNow", "Appearance")}: ${titleCase(scheme)}`}>
      <EngineBanner compact />
      <SectionTitle title={t("settings.appearance", "Appearance")} />
      <SegmentedControl<ThemePref> accessibilityLabel={t("settings.appearance", "Appearance")}
        value={app.themePreference} onChange={(v) => app.set({ themePreference: v })}
        options={[
          { label: t("settings.system", "System"), value: "system" },
          { label: t("settings.light", "Light"), value: "light" },
          { label: t("settings.dark", "Dark"), value: "dark" },
        ]} />

      <SectionTitle title={t("language.title", "Choose your language")} />
      <SegmentedControl<"en" | "ar"> accessibilityLabel={t("language.title", "Language")}
        value={app.locale} onChange={(v) => { if (v === "en" || arabicGateOpen) setLocale(v); }}
        options={[{ label: "English", value: "en" }, { label: "العربية", value: "ar" }]} />
      {!arabicGateOpen ? (
        <Card>
          <Badge label={t("language.gated", "Arabic in evaluation")} tone="warning" />
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
            {t("language.gateBody", "Arabic strings ship with the app, but medical explanations in Arabic and Arabic OCR are disabled until they pass evaluation.")}
          </Text>
        </Card>
      ) : null}

      <SectionTitle title={t("settings.data", "Data")} />
      <ToggleRow title={t("localOnly.toggle", "Keep everything on this device")}
        subtitle={t("permissions.localOnlySub", "Local-only mode: no uploads, no cloud inference.")}
        value={app.localOnly} onValueChange={setLocalOnly} />
      {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.warning, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}

      <SectionTitle title={t("settings.manage", "Manage")} />
      {links.map((link) => (
        <ListRow key={link.route} title={link.title} subtitle={link.subtitle}
          onPress={() => router.push(link.route as any)} />
      ))}
      <Button label={t("settings.redoOnboarding", "Redo setup")} variant="ghost"
        onPress={() => router.push("/(onboarding)/welcome" as any)} />
      <DemoSeedButton />
    </Screen>
  );
}
