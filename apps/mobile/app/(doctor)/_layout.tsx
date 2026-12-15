import React from "react";
import { Text } from "react-native";
import { Tabs } from "expo-router";
import { useTranslation } from "react-i18next";
import { can } from "@medora/medical-policy";
import { Screen } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useApp } from "../../src/features/hooks";
import { RoleGate } from "../../src/features/common";

function TabGlyph({ glyph, color }: { glyph: string; color: string }) {
  return <Text style={{ color, fontSize: 18, lineHeight: 22, fontFamily: "Manrope_600SemiBold" }}>{glyph}</Text>;
}

export default function DoctorLayout() {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const app = useApp();
  if (!can(app.role, "clinician_workspace")) {
    return (
      <Screen title={t("doctor.title", "Doctor workspace")}
        subtitle={t("doctor.gatedSub", "Guest and patient mode cannot enable doctor features.")}>
        <RoleGate capability="clinician_workspace"><></></RoleGate>
      </Screen>
    );
  }
  const tab = (title: string, glyph: string) => ({
    title,
    tabBarIcon: ({ color }: { color: unknown }) => <TabGlyph glyph={glyph} color={typeof color === "string" ? color : theme.textMuted} />,
    tabBarAccessibilityLabel: title,
  });
  return (
    <Tabs screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: theme.accent, tabBarInactiveTintColor: theme.textMuted,
      tabBarStyle: { backgroundColor: theme.surface, borderTopColor: theme.border, minHeight: 56 },
      tabBarLabelStyle: { fontFamily: "Manrope_500Medium", fontSize: 12 },
      sceneStyle: { backgroundColor: theme.background },
    }}>
      <Tabs.Screen name="index" options={tab(t("tabs.home", "Home"), "⌂")} />
      <Tabs.Screen name="patients" options={tab(t("tabs.patients", "Patients"), "◉")} />
      <Tabs.Screen name="workspace" options={tab(t("tabs.workspace", "AI workspace"), "◐")} />
      <Tabs.Screen name="settings" options={tab(t("tabs.settings", "Settings"), "≡")} />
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
