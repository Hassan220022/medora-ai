import React, { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, radius, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Button, Card, ListItem, Screen, SectionHeader, TextField,
} from "../../../src/ui/components";
import type { IconName } from "../../../src/ui/icons";
import { useTheme } from "../../../src/theme/ThemeProvider";
import { nowIso, repo, useApp, usePatientScope } from "../../../src/features/hooks";
import { confirmAction, DemoSeedButton } from "../../../src/features/common";
import { errorMessage, initials, titleCase } from "../../../src/features/format";
import * as authModule from "../../../src/api/auth";

const auth: any = authModule as any;

interface NavLink {
  title: string;
  subtitle: string;
  route: string;
  icon: IconName;
}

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

  const healthLinks: NavLink[] = [
    {
      title: t("profile.medications", "Medications"),
      subtitle: t("profile.medicationsSub", "Your medication list and vetted references"),
      route: "/(patient)/medications",
      icon: "pill",
    },
    {
      title: t("profile.labResults", "Lab results and trends"),
      subtitle: t("profile.labSub", "Confirmed values with printed-range checks"),
      route: "/(patient)/lab-results",
      icon: "lab",
    },
    {
      title: t("profile.appointments", "Appointments"),
      subtitle: t("profile.appointmentsSub", "Visits and preparation"),
      route: "/(shared)/appointments",
      icon: "calendar",
    },
  ];

  const privacyLinks: NavLink[] = [
    {
      title: t("profile.permissions", "Permissions"),
      subtitle: t("profile.permissionsSub", "Camera, files and data permissions"),
      route: "/(patient)/permissions",
      icon: "shield",
    },
    {
      title: t("profile.sharing", "Sharing"),
      subtitle: t("profile.sharingSub", "Consent grants and who can see your records"),
      route: "/(shared)/sharing",
      icon: "share",
    },
    {
      title: t("profile.security", "Security"),
      subtitle: t("profile.securitySub", "Vault lock, biometrics and local encryption"),
      route: "/(shared)/security",
      icon: "lock",
    },
  ];

  const deviceLinks: NavLink[] = [
    {
      title: t("profile.storage", "Storage"),
      subtitle: t("profile.storageSub", "What is stored on this device and its size"),
      route: "/(shared)/storage",
      icon: "database",
    },
    {
      title: t("profile.modelManager", "Model Manager"),
      subtitle: t("profile.modelManagerSub", "On-device AI models, downloaded and verified locally"),
      route: "/(shared)/model-manager",
      icon: "cpu",
    },
    {
      title: t("profile.settings", "Settings"),
      subtitle: t("profile.settingsSub", "Theme, language, model, storage, security"),
      route: "/(shared)/settings",
      icon: "settings",
    },
    {
      title: t("profile.export", "Export or delete data"),
      subtitle: t("profile.exportSub", "User-reviewed export and deletion"),
      route: "/(shared)/export-delete",
      icon: "export",
    },
  ];

  const supportLinks: NavLink[] = [
    {
      title: t("profile.support", "Support"),
      subtitle: t("profile.supportSub", "Help, limitations and how to reach us"),
      route: "/(shared)/support",
      icon: "info",
    },
  ];

  const renderLinks = (links: NavLink[]) => links.map((link) => (
    <ListItem
      key={link.route}
      icon={link.icon}
      title={link.title}
      subtitle={link.subtitle}
      onPress={() => router.push(link.route as any)}
    />
  ));

  const activeScopes: any[] = (scopes ?? []).filter((s: any) => !s.archivedAt);

  return (
    <Screen
      title={t("profile.title", "Profile")}
      subtitle={t("profile.subtitle", "Profiles are isolated: records never mix between people on this device.")}
    >
      <Card variant="elevated" padding="lg">
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[200] }}>
          <View style={{
            flexShrink: 0, width: 64, height: 64, borderRadius: radius.full, backgroundColor: theme.accentSoft,
            alignItems: "center", justifyContent: "center",
          }}>
            <Text style={{ ...textStyles.heading5, color: theme.accent, fontFamily: fontFace.semibold }}>
              {initials(displayName)}
            </Text>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: spacing[75] }}>
            <Text style={{ ...textStyles.heading6, color: theme.text, fontFamily: fontFace.semibold }}>
              {displayName}
            </Text>
            <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap" }}>
              <Badge label={titleCase(app.role)} tone="accent" icon="user" />
              <Badge
                label={app.localOnly ? t("localOnly.on", "Local-only on") : t("localOnly.off", "Local-only off")}
                tone={app.localOnly ? "success" : "neutral"}
                icon={app.localOnly ? "lock" : "globe"}
              />
              {app.demoMode ? <Badge label="SYNTHETIC DEMO" tone="warning" icon="database" /> : null}
              {current?.synthetic ? <Badge label="SYNTHETIC" tone="warning" icon="database" /> : null}
            </View>
          </View>
        </View>
        <View style={{
          flexDirection: "row", flexWrap: "wrap", gap: spacing[75],
          borderTopWidth: 1, borderTopColor: theme.border, paddingTop: spacing[100],
        }}>
          <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {t("profile.vaultMeta", "Vault: encrypted on this device")}
          </Text>
          <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
            ·
          </Text>
          <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {`${t("profile.scopesCount", "Profiles")}: ${activeScopes.length}`}
          </Text>
        </View>
      </Card>

      <SectionHeader
        title={t("profile.scopes", "People on this device")}
        subtitle={t("profile.scopesSub", "Switching changes which records every screen shows.")}
        icon="users"
        count={activeScopes.length}
      />
      {activeScopes.map((s: any) => (
        <ListItem
          key={s.id}
          icon="user"
          iconTone={s.id === scopeId ? "accent" : "neutral"}
          title={s.displayName}
          subtitle={s.synthetic ? "SYNTHETIC demo profile" : s.dateOfBirth ? `Born ${s.dateOfBirth}` : t("profile.localProfile", "Local profile")}
          onPress={() => app.set({ patientScopeId: s.id })}
          right={s.id === scopeId ? <Badge label={t("common.active", "Active")} tone="accent" icon="check-circle" /> : undefined}
        />
      ))}
      <Card>
        <TextField
          label={t("profile.newScope", "Add a family profile")}
          value={newScopeName}
          onChangeText={setNewScopeName}
          placeholder={t("profile.newScopePlaceholder", "Name")}
          autoCapitalize="words"
          icon="plus"
        />
        {error ? (
          <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: fontFace.regular }}>
            {error}
          </Text>
        ) : null}
        <Button
          label={t("profile.addScope", "Add profile")}
          variant="secondary"
          icon="plus"
          loading={busy}
          disabled={!newScopeName.trim()}
          onPress={createScope}
        />
      </Card>

      <SectionHeader title={t("profile.groupHealth", "Health records")} icon="heart-pulse" />
      {renderLinks(healthLinks)}

      <SectionHeader title={t("profile.groupPrivacy", "Privacy & access")} icon="shield" />
      {renderLinks(privacyLinks)}

      <SectionHeader title={t("profile.groupDevice", "Device & data")} icon="database" />
      {renderLinks(deviceLinks)}

      <SectionHeader title={t("profile.groupSupport", "Help")} icon="info" />
      {renderLinks(supportLinks)}

      <SectionHeader title={t("profile.manage", "Manage")} />
      {app.role === "clinician" ? (
        <Button
          label={t("profile.doctor", "Open doctor workspace")}
          icon="stethoscope"
          onPress={() => router.replace("/(doctor)" as any)}
        />
      ) : (
        <Button
          label={t("profile.verify", "Clinician sign-in and verification")}
          variant="secondary"
          icon="shield"
          onPress={() => router.push("/(onboarding)/sign-in" as any)}
        />
      )}
      <Button label={t("profile.signOut", "Sign out")} variant="ghost" icon="caret-right" onPress={signOut} />
      <DemoSeedButton />
    </Screen>
  );
}
