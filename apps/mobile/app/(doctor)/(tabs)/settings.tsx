import React from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { spacing } from "@medora/design-system";
import {
  Badge, Banner, Button, ListItem, Screen, SectionHeader, SummaryBanner,
} from "../../../src/ui/components";
import type { IconName } from "../../../src/ui/icons";
import { useApp } from "../../../src/features/hooks";
import { confirmAction, DemoSeedButton, EngineBanner } from "../../../src/features/common";
import { titleCase } from "../../../src/features/format";
import * as authModule from "../../../src/api/auth";

const auth: any = authModule as any;

type LinkItem = { title: string; subtitle: string; route: string; icon: IconName; tone?: "accent" | "neutral" };

export default function DoctorSettings() {
  const router = useRouter();
  const { t } = useTranslation();
  const app = useApp();

  const accountLinks: LinkItem[] = [
    { title: t("doctor.verifiedProfile", "Verified profile"), subtitle: t("doctor.verifiedProfileSub", "Professional status, jurisdiction, expiry"), route: "/(doctor)/verified-profile", icon: "shield", tone: "accent" },
    { title: t("doctor.references", "Reference library"), subtitle: t("doctor.referencesSub", "Licensed packs, versions, expiry"), route: "/(doctor)/reference-library", icon: "book", tone: "accent" },
    { title: t("shared.clinic", "Clinic membership"), subtitle: t("shared.clinicSub", "Organization and team access"), route: "/(shared)/clinic-membership", icon: "building" },
  ];
  const appLinks: LinkItem[] = [
    { title: t("profile.settings", "App settings"), subtitle: t("profile.settingsSub", "Theme, language, model, storage, security"), route: "/(shared)/settings", icon: "settings" },
    { title: t("shared.modelManager", "Model manager"), subtitle: t("shared.modelManagerSub", "Download, verify, load or remove the on-device model"), route: "/(shared)/model-manager", icon: "cpu" },
    { title: t("shared.security", "Security"), subtitle: t("shared.securitySub", "Biometric lock and vault keys"), route: "/(shared)/security", icon: "lock" },
    { title: t("shared.support", "Support"), subtitle: t("shared.supportSub", "Help, safety reporting, version"), route: "/(shared)/support", icon: "info" },
  ];

  const signOut = () => confirmAction(
    t("profile.signOutTitle", "Sign out?"),
    t("profile.signOutBody", "Local records stay encrypted on this device. Doctor features lock until you sign in and verify again."),
    t("profile.signOut", "Sign out"),
    async () => {
      try { if (typeof auth.signOut === "function") await auth.signOut(); } catch { /* local sign-out still applies */ }
      app.set({ role: "guest" as any, professionalStatus: null });
      router.replace("/(patient)" as any);
    });

  return (
    <Screen>
      <SummaryBanner
        eyebrow={t("tabs.settings", "Settings")}
        title={t("doctor.settingsTitle", "Clinician account")}
        subtitle={t("doctor.settingsSub", "Clinician account and workspace settings.")}
        icon="settings"
        tone="accent"
        badge={`${t("doctor.role", "Role")}: ${titleCase(app.role)}${app.professionalStatus ? ` · ${titleCase(app.professionalStatus)}` : ""}`}
        badgeTone={app.professionalStatus === "verified" ? "success" : "accent"}
      />

      <EngineBanner compact />

      <SectionHeader title={t("doctor.account", "Account")} overline={t("doctor.credentials", "Credentials")} icon="shield" />
      <View style={{ gap: spacing[100] }}>
        {accountLinks.map((link) => (
          <ListItem
            key={link.route}
            icon={link.icon}
            iconTone={link.tone ?? "neutral"}
            title={link.title}
            subtitle={link.subtitle}
            onPress={() => router.push(link.route as any)}
          />
        ))}
      </View>

      <SectionHeader title={t("doctor.appSection", "App")} overline={t("doctor.device", "On this device")} icon="settings" />
      <View style={{ gap: spacing[100] }}>
        {appLinks.map((link) => (
          <ListItem
            key={link.route}
            icon={link.icon}
            iconTone={link.tone ?? "neutral"}
            title={link.title}
            subtitle={link.subtitle}
            onPress={() => router.push(link.route as any)}
          />
        ))}
      </View>

      <SectionHeader title={t("doctor.session", "Session")} icon="user" />
      {app.demoMode ? <Badge label="SYNTHETIC DEMO MODE" tone="warning" icon="warning" /> : null}
      <Banner
        tone="accent"
        icon="lock"
        title={t("doctor.localRecordsTitle", "Records stay encrypted on this device")}
        body={t("doctor.localRecordsBody", "Switching to patient mode or signing out never deletes the local vault. Doctor features require verification again.")}
      />
      <Button
        label={t("doctor.patientMode", "Switch to patient mode")}
        variant="secondary"
        icon="heart-pulse"
        onPress={() => router.replace("/(patient)" as any)}
      />
      <Button
        label={t("profile.signOut", "Sign out")}
        variant="ghost"
        icon="external-link"
        onPress={signOut}
      />
      <DemoSeedButton />
    </Screen>
  );
}
