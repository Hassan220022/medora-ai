import React from "react";
import { Stack } from "expo-router";
import { useTheme } from "../../src/theme/ThemeProvider";

/**
 * Patient navigator.
 *
 * The 4 tab screens live in `(patient)/(tabs)` (NativeTabs on iOS 26+).
 * Every sub-screen is a sibling pushed onto this native Stack, so swipe-back
 * works and the tab bar never conflicts with sub-route navigation.
 * Route groups do not change URLs: `/(patient)/scanner` etc. are unchanged.
 */
export default function PatientLayout() {
  const { theme } = useTheme();
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.background } }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="scanner" />
      <Stack.Screen name="lab-results" />
      <Stack.Screen name="medications" />
      <Stack.Screen name="medication-reference" />
      <Stack.Screen name="timeline" />
      <Stack.Screen name="summary-export" />
      <Stack.Screen name="permissions" />
      <Stack.Screen name="conversations" />
      <Stack.Screen name="document-preview" />
      <Stack.Screen name="extraction-review" />
      <Stack.Screen name="visit-prep" />
    </Stack>
  );
}
