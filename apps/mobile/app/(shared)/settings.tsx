import React, { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Button, Card, InlineAlert, ListItem, Screen, SectionHeader, SegmentedControl, ToggleRow,
} from "../../src/ui/components";
import type { IconName } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import { newId, nowIso, repo, useApp, usePatientScope } from "../../src/features/hooks";
import { DemoSeedButton, EngineBanner } from "../../src/features/common";
import { titleCase } from "../../src/features/format";
import * as i18nModule from "../../src/i18n";

const i18n: any = i18nModule as any;
type ThemePref = "system" | "light" | "dark";

type SettingsLink = {
  title: string;
  subtitle: string;
  route: string;
  icon: IconName;
  iconTone?: "accent" | "danger";
};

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

  const privacyLinks: SettingsLink[] = [
    { title: t("shared.security", "Security"), subtitle: t("shared.securitySub", "Biometric lock and vault keys"), route: "/(shared)/security", icon: "shield" },
    { title: t("shared.storage", "Storage"), subtitle: t("shared.storageSub", "Local vault usage and cleanup"), route: "/(shared)/storage", icon: "database" },
    { title: t("permissions.sharing", "Sharing"), subtitle: t("shared.sharingSub", "Consent-based sharing controls"), route: "/(shared)/sharing", icon: "share" },
    { title: t("permissions.consentHistory", "Consent history"), subtitle: t("shared.consentSub", "Every consent you granted or withdrew"), route: "/(shared)/consent-history", icon: "checklist" },
  ];

  const careLinks: SettingsLink[] = [
    { title: t("shared.appointments", "Appointments"), subtitle: t("profile.appointmentsSub", "Visits and preparation"), route: "/(shared)/appointments", icon: "calendar" },
    { title: t("shared.clinic", "Clinic membership"), subtitle: t("shared.clinicSub", "Organization and team access"), route: "/(shared)/clinic-membership", icon: "building" },
    { title: t("shared.modelManager", "Model manager"), subtitle: t("shared.modelManagerSub", "Download, verify, load or remove the on-device model"), route: "/(shared)/model-manager", icon: "cpu" },
  ];

  const rightsLinks: SettingsLink[] = [
    { title: t("profile.export", "Export or delete data"), subtitle: t("profile.exportSub", "User-reviewed export and deletion"), route: "/(shared)/export-delete", icon: "export", iconTone: "danger" },
    { title: t("shared.support", "Support"), subtitle: t("shared.supportSub", "Help, safety reporting, version"), route: "/(shared)/support", icon: "info" },
  ];

  const renderGroup = (heading: string, icon: IconName, links: SettingsLink[]) => (
    <View style={{ gap: spacing[100] }}>
      <SectionHeader title={heading} icon={icon} />
      <View style={{ gap: spacing[75] }}>
        {links.map((link) => (
          <ListItem
            key={link.route}
            title={link.title}
            subtitle={link.subtitle}
            icon={link.icon}
            iconTone={link.iconTone ?? "accent"}
            onPress={() => router.push(link.route as any)}
          />
        ))}
      </View>
    </View>
  );

  return (
    <Screen
      title={t("profile.settings", "Settings")}
      subtitle={`${t("doctor.role", "Role")}: ${titleCase(app.role)} · ${t("settings.appearanceNow", "Appearance")}: ${titleCase(scheme)}`}
    >
      <EngineBanner compact />

      <SectionHeader title={t("settings.appearance", "Appearance")} icon="eye" />
      <Card padding="lg">
        <SegmentedControl<ThemePref>
          accessibilityLabel={t("settings.appearance", "Appearance")}
          value={app.themePreference}
          onChange={(v) => app.set({ themePreference: v })}
          options={[
            { label: t("settings.system", "System"), value: "system" },
            { label: t("settings.light", "Light"), value: "light" },
            { label: t("settings.dark", "Dark"), value: "dark" },
          ]}
        />
      </Card>

      <SectionHeader title={t("language.title", "Choose your language")} icon="globe" />
      <Card padding="lg">
        <SegmentedControl<"en" | "ar">
          accessibilityLabel={t("language.title", "Language")}
          value={app.locale}
          onChange={(v) => { if (v === "en" || arabicGateOpen) setLocale(v); }}
          options={[{ label: "English", value: "en" }, { label: "العربية", value: "ar" }]}
        />
        {!arabicGateOpen ? (
          <>
            <Badge label={t("language.gated", "Arabic in evaluation")} tone="warning" icon="warning" />
            <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
              {t("language.gateBody", "Arabic strings ship with the app, but medical explanations in Arabic and Arabic OCR are disabled until they pass evaluation.")}
            </Text>
          </>
        ) : null}
      </Card>

      <SectionHeader title={t("settings.data", "Data")} icon="database" />
      <ToggleRow
        title={t("localOnly.toggle", "Keep everything on this device")}
        subtitle={t("permissions.localOnlySub", "Local-only mode: no uploads, no cloud inference.")}
        value={app.localOnly}
        onValueChange={setLocalOnly}
        icon="wifi-off"
      />
      {error ? <InlineAlert tone="warning" body={error} /> : null}

      <SectionHeader title={t("settings.manage", "Manage")} icon="settings" />
      {renderGroup(t("settings.privacyGroup", "Privacy & data"), "shield", privacyLinks)}
      {renderGroup(t("settings.careGroup", "Care & device"), "stethoscope", careLinks)}
      {renderGroup(t("settings.rightsGroup", "Data rights & help"), "export", rightsLinks)}

      <Button
        label={t("settings.redoOnboarding", "Redo setup")}
        variant="secondary"
        icon="refresh"
        onPress={() => router.push("/(onboarding)/welcome" as any)}
      />
      <DemoSeedButton />
    </Screen>
  );
}
