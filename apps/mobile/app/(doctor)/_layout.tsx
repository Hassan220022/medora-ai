import React from "react";
import { StyleSheet, Text, View, type ColorValue } from "react-native";
import { Tabs } from "expo-router";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { can } from "@medora/medical-policy";
import { radius, spacing } from "@medora/design-system";
import { Screen } from "../../src/ui/components";
import { Icon, type IconName } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useApp } from "../../src/features/hooks";
import { RoleGate } from "../../src/features/common";

export default function DoctorLayout() {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const app = useApp();
  const insets = useSafeAreaInsets();
  const bottomInset = Math.max(insets.bottom, spacing[100]);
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
    tabBarLabel: ({ focused, color, children }: { focused: boolean; color: ColorValue; children: string }) => (
      <Text
        numberOfLines={1}
        style={{
          fontFamily: focused ? "Manrope_600SemiBold" : "Manrope_500Medium",
          fontSize: 12, lineHeight: 16,
          color: typeof color === "string" ? color : theme.textMuted,
          textAlign: "center",
        }}
      >{children || title}</Text>
    ),
    tabBarIcon: ({ focused, color }: { focused: boolean; color: ColorValue }) => (
      <View style={{
        width: 44, height: 28, borderRadius: radius.full,
        alignItems: "center", justifyContent: "center",
        backgroundColor: focused ? theme.accentSoft : "transparent",
      }}>
        <Icon name={icon} size={20} color={focused ? theme.accent : (typeof color === "string" ? color : theme.textMuted)} />
      </View>
    ),
  });
  return (
    <Tabs screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: theme.accent, tabBarInactiveTintColor: theme.textMuted,
      tabBarStyle: {
        backgroundColor: theme.surface,
        borderTopColor: theme.border,
        borderTopWidth: StyleSheet.hairlineWidth,
        height: 60 + bottomInset,
        paddingTop: spacing[75],
        paddingBottom: bottomInset,
        elevation: 0,
        shadowOpacity: 0,
      },
      tabBarLabelStyle: { fontFamily: "Manrope_500Medium", fontSize: 12, lineHeight: 16 },
      tabBarHideOnKeyboard: true,
      sceneStyle: { backgroundColor: theme.background },
    }}>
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
