import React from "react";
import { Platform } from "react-native";
import { Stack } from "expo-router";
import { useTranslation } from "react-i18next";
import { can } from "@medora/medical-policy";
import { Screen } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useApp } from "../../src/features/hooks";
import { RoleGate } from "../../src/features/common";

/**
 * Doctor navigator.
 *
 * Role gate wraps the whole Stack. The 4 tab screens live in `(doctor)/(tabs)`
 * (NativeTabs on iOS 26+); every sub-screen is a sibling pushed onto this
 * native Stack so swipe-back works and tab navigation stays intact.
 *
 * On iOS the Stack uses the real native iOS 26 transparent header (circular
 * Liquid Glass back button + progressive scroll-edge blur); Android/web keep
 * the JS header-less `Screen` chrome.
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
  const ios = Platform.OS === "ios";
  return (
    <Stack
      screenOptions={{
        headerShown: ios,
        headerTransparent: ios,
        headerTitle: "",
        headerBackButtonDisplayMode: "minimal",
        headerShadowVisible: false,
        headerTintColor: theme.accent,
        contentStyle: { backgroundColor: theme.background },
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="verified-profile" />
      <Stack.Screen name="patient-directory" />
      <Stack.Screen name="create-patient" />
      <Stack.Screen name="patient-context" />
      <Stack.Screen name="source-viewer" />
      <Stack.Screen name="review-queue" />
      <Stack.Screen name="consultation-draft" />
      <Stack.Screen name="soap-editor" />
      <Stack.Screen name="reference-library" />
      <Stack.Screen name="report-editor" />
      <Stack.Screen name="approval-export" />
    </Stack>
  );
}
