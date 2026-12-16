import React from "react";
import { Platform } from "react-native";
import { Stack } from "expo-router";
import { useTheme } from "../../src/theme/ThemeProvider";

/**
 * Patient navigator.
 *
 * The 4 tab screens live in `(patient)/(tabs)` (NativeTabs on iOS 26+).
 * Every sub-screen is a sibling pushed onto this native Stack, so swipe-back
 * works and the tab bar never conflicts with sub-route navigation.
 * Route groups do not change URLs: `/(patient)/scanner` etc. are unchanged.
 *
 * On iOS the Stack uses the real native iOS 26 transparent header so Apple
 * renders its circular Liquid Glass back button and progressive scroll-edge
 * blur over content; Android/web keep the JS header-less `Screen` chrome.
 */
export default function PatientLayout() {
  const { theme } = useTheme();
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
