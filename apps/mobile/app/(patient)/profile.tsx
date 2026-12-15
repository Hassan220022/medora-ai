import React, { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { spacing, textStyles } from "@medora/design-system";
import { Badge, Button, Card, ListRow, Screen, SectionTitle, TextField } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { nowIso, repo, useApp, usePatientScope } from "../../src/features/hooks";
import { confirmAction, DemoSeedButton } from "../../src/features/common";
import { errorMessage, initials, titleCase } from "../../src/features/format";
import * as authModule from "../../src/api/auth";

const auth: any = authModule as any;

export default function Profile() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId, current, scopes } = usePatientScope();
  const queryClient = useQueryClient();
  const [newScopeName, setNewScopeName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const profile = useQuery({
    queryKey: ["profile", app.profileId],
    queryFn: async () => (app.profileId ? repo.getProfile(app.profileId) : null),
    enabled: !!app.profileId,
  });
  const displayName = profile.data?.displayName ?? current?.displayName ?? t("profile.guest", "Guest");

  const createScope = async () => {
    const name = newScopeName.trim();
    if (!name) return;
    setBusy(true); setError(null);
    try {
      const scope = await repo.createPatientScope({
        ownerProfileId: app.profileId ?? "guest-local", displayName: name, createdAt: nowIso(),
      });
      if (scope?.id) app.set({ patientScopeId: scope.id });
      setNewScopeName("");
      await queryClient.invalidateQueries({ queryKey: ["patientScopes"] });
    } catch (err) { setError(errorMessage(err, "Could not create this profile.")); }
    finally { setBusy(false); }
  };

  const signOut = () => confirmAction(
    t("profile.signOutTitle", "Sign out?"),
    t("profile.signOutBody", "Local records stay encrypted on this device. Doctor features lock until you sign in and verify again."),
    t("profile.signOut", "Sign out"),
    async () => {
      try { if (typeof auth.signOut === "function") await auth.signOut(); } catch { /* local sign-out still applies */ }
      app.set({ role: "guest" as any, professionalStatus: null });
      router.replace("/(patient)" as any);
    });

  const links: { title: string; subtitle: string; route: string }[] = [
    { title: t("profile.medications", "Medications"), subtitle: t("profile.medicationsSub", "Your medication list and vetted references"), route: "/(patient)/medications" },
    { title: t("profile.labResults", "Lab results and trends"), subtitle: t("profile.labSub", "Confirmed values with printed-range checks"), route: "/(patient)/lab-results" },
    { title: t("profile.appointments", "Appointments"), subtitle: t("profile.appointmentsSub", "Visits and preparation"), route: "/(shared)/appointments" },
    { title: t("profile.permissions", "Permissions"), subtitle: t("profile.permissionsSub", "Camera, files and data permissions"), route: "/(patient)/permissions" },
    { title: t("profile.settings", "Settings"), subtitle: t("profile.settingsSub", "Theme, language, model, storage, security"), route: "/(shared)/settings" },
    { title: t("profile.export", "Export or delete data"), subtitle: t("profile.exportSub", "User-reviewed export and deletion"), route: "/(shared)/export-delete" },
  ];

  return (
    <Screen title={t("profile.title", "Profile")} subtitle={t("profile.subtitle", "Profiles are isolated: records never mix between people on this device.")}>
      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[200] }}>
          <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: theme.surfaceMuted, alignItems: "center", justifyContent: "center" }}>
            <Text style={{ ...textStyles.heading6, color: theme.accent, fontFamily: "Manrope_600SemiBold" }}>{initials(displayName)}</Text>
          </View>
          <View style={{ flex: 1, gap: spacing[50] }}>
            <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>{displayName}</Text>
            <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap" }}>
              <Badge label={titleCase(app.role)} tone="accent" />
              {app.localOnly ? <Badge label={t("localOnly.on", "Local-only on")} tone="success" /> : null}
              {app.demoMode ? <Badge label="SYNTHETIC DEMO" tone="warning" /> : null}
              {current?.synthetic ? <Badge label="SYNTHETIC" tone="warning" /> : null}
            </View>
          </View>
        </View>
      </Card>

      <SectionTitle title={t("profile.scopes", "People on this device")}
        subtitle={t("profile.scopesSub", "Switching changes which records every screen shows.")} />
      {(scopes ?? []).filter((s: any) => !s.archivedAt).map((s: any) => (
        <ListRow key={s.id} title={s.displayName}
          subtitle={s.synthetic ? "SYNTHETIC demo profile" : s.dateOfBirth ? `Born ${s.dateOfBirth}` : t("profile.localProfile", "Local profile")}
          onPress={() => app.set({ patientScopeId: s.id })}
          right={s.id === scopeId ? <Badge label={t("common.active", "Active")} tone="accent" /> : undefined} />
      ))}
      <TextField label={t("profile.newScope", "Add a family profile")} value={newScopeName} onChangeText={setNewScopeName}
        placeholder={t("profile.newScopePlaceholder", "Name")} autoCapitalize="words" />
      {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
      <Button label={t("profile.addScope", "Add profile")} variant="secondary" loading={busy}
        disabled={!newScopeName.trim()} onPress={createScope} />

      <SectionTitle title={t("profile.manage", "Manage")} />
      {links.map((link) => (
        <ListRow key={link.route} title={link.title} subtitle={link.subtitle}
          onPress={() => router.push(link.route as any)} />
      ))}
      {app.role === "clinician" ? (
        <Button label={t("profile.doctor", "Open doctor workspace")} onPress={() => router.replace("/(doctor)" as any)} />
      ) : (
        <Button label={t("profile.verify", "Clinician sign-in and verification")} variant="secondary"
          onPress={() => router.push("/(onboarding)/sign-in" as any)} />
      )}
      <Button label={t("profile.signOut", "Sign out")} variant="ghost" onPress={signOut} />
      <DemoSeedButton />
    </Screen>
  );
}
