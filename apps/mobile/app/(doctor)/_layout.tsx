import React from "react";
import { Tabs } from "expo-router";
import type { ColorValue } from "react-native";
import { useTranslation } from "react-i18next";
import { can } from "@medora/medical-policy";
import { Screen, GlassTabBar } from "../../src/ui/components";
import { Icon, type IconName } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useApp } from "../../src/features/hooks";
import { RoleGate } from "../../src/features/common";

/**
 * Doctor navigator — same Liquid Glass tab bar as the patient navigator.
 * See `apps/mobile/app/(patient)/_layout.tsx` for why the JS tab navigator is
 * kept (NativeTabs hidden triggers break sub-route navigation).
 */
export default function DoctorLayout() {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const app = useApp();
  if (!can(app.role, "clinician_workspace")) {
    return (
      <Screen
        eyebrow={t("doctor.workspace", "Clinician workspace")}
        title={t("doctor.title", "Doctor workspace")}
        subtitle={t("doctor.gatedSub", "Guest and patient mode cannot enable doctor features.")}
      >
        <RoleGate capability="clinician_workspace"><></></RoleGate>
      </Screen>
    );
  }
  const tab = (title: string, icon: IconName) => ({
    title,
    tabBarAccessibilityLabel: title,
    tabBarIcon: ({ focused, color }: { focused: boolean; color: ColorValue | null }) => (
      <Icon
        name={icon}
        size={20}
        color={focused ? theme.accent : typeof color === "string" ? color : theme.textMuted}
      />
    ),
  });
  return (
    <Tabs
      tabBar={(props) => <GlassTabBar {...(props as any)} />}
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: theme.background },
      }}
    >
      <Tabs.Screen name="index" options={tab(t("tabs.home", "Home"), "home")} />
      <Tabs.Screen name="patients" options={tab(t("tabs.patients", "Patients"), "patients")} />
      <Tabs.Screen name="workspace" options={tab(t("tabs.workspace", "AI workspace"), "sparkle")} />
      <Tabs.Screen name="settings" options={tab(t("tabs.settings", "Settings"), "settings")} />
      <Tabs.Screen name="verified-profile" options={{ href: null }} />
      <Tabs.Screen name="patient-directory" options={{ href: null }} />
      <Tabs.Screen name="create-patient" options={{ href: null }} />
      <Tabs.Screen name="patient-context" options={{ href: null }} />
      <Tabs.Screen name="source-viewer" options={{ href: null }} />
      <Tabs.Screen name="review-queue" options={{ href: null }} />
      <Tabs.Screen name="consultation-draft" options={{ href: null }} />
      <Tabs.Screen name="soap-editor" options={{ href: null }} />
      <Tabs.Screen name="reference-library" options={{ href: null }} />
      <Tabs.Screen name="report-editor" options={{ href: null }} />
      <Tabs.Screen name="approval-export" options={{ href: null }} />
    </Tabs>
  );
}
