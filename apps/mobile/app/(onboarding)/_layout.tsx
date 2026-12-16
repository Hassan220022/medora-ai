import React from "react";
import { Platform } from "react-native";
import { Stack } from "expo-router";
import { useTheme } from "../../src/theme/ThemeProvider";

/**
 * Onboarding navigator.
 *
 * `welcome` stays header-less (full-bleed first-run landing). Every later
 * onboarding step gets the native iOS 26 transparent Stack header on iOS so
 * Apple renders its circular Liquid Glass back button + scroll-edge blur.
 */
export default function OnboardingLayout() {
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
        animation: "fade",
        contentStyle: { backgroundColor: theme.background },
      }}
    >
      <Stack.Screen name="welcome" options={{ headerShown: false }} />
    </Stack>
  );
}
