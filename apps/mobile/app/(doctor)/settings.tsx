import React from "react";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Badge, Button, ListRow, Screen, SectionTitle } from "../../src/ui/components";
import { useApp } from "../../src/features/hooks";
import { confirmAction, DemoSeedButton, EngineBanner } from "../../src/features/common";
import { titleCase } from "../../src/features/format";
import * as authModule from "../../src/api/auth";

const auth: any = authModule as any;

export default function DoctorSettings() {
  const router = useRouter();
  const { t } = useTranslation();
  const app = useApp();
  const links = [
    { title: t("doctor.verifiedProfile", "Verified profile"), subtitle: t("doctor.verifiedProfileSub", "Professional status, jurisdiction, expiry"), route: "/(doctor)/verified-profile" },
    { title: t("doctor.references", "Reference library"), subtitle: t("doctor.referencesSub", "Licensed packs, versions, expiry"), route: "/(doctor)/reference-library" },
    { title: t("profile.settings", "App settings"), subtitle: t("profile.settingsSub", "Theme, language, model, storage, security"), route: "/(shared)/settings" },
    { title: t("shared.modelManager", "Model manager"), subtitle: t("shared.modelManagerSub", "Download, verify, load or remove the on-device model"), route: "/(shared)/model-manager" },
    { title: t("shared.security", "Security"), subtitle: t("shared.securitySub", "Biometric lock and vault keys"), route: "/(shared)/security" },
    { title: t("shared.clinic", "Clinic membership"), subtitle: t("shared.clinicSub", "Organization and team access"), route: "/(shared)/clinic-membership" },
    { title: t("shared.support", "Support"), subtitle: t("shared.supportSub", "Help, safety reporting, version"), route: "/(shared)/support" },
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
    <Screen title={t("tabs.settings", "Settings")} subtitle={t("doctor.settingsSub", "Clinician account and workspace settings.")}>
      <Badge label={`${t("doctor.role", "Role")}: ${titleCase(app.role)}${app.professionalStatus ? ` · ${titleCase(app.professionalStatus)}` : ""}`} tone="accent" />
      <EngineBanner compact />
      <SectionTitle title={t("doctor.account", "Account")} />
      {links.map((link) => (
        <ListRow key={link.route} title={link.title} subtitle={link.subtitle}
          onPress={() => router.push(link.route as any)} />
      ))}
      <Button label={t("doctor.patientMode", "Switch to patient mode")} variant="secondary"
        onPress={() => router.replace("/(patient)" as any)} />
      <Button label={t("profile.signOut", "Sign out")} variant="ghost" onPress={signOut} />
      <DemoSeedButton />
    </Screen>
  );
}
