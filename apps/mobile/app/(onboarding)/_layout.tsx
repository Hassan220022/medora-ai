import React from "react";
import { Stack } from "expo-router";
import { useTheme } from "../../src/theme/ThemeProvider";

export default function OnboardingLayout() {
  const { theme } = useTheme();
  return (
    <Stack screenOptions={{
      headerShown: true, title: "Medora AI",
      headerStyle: { backgroundColor: theme.background },
      headerTintColor: theme.text, headerShadowVisible: false,
      contentStyle: { backgroundColor: theme.background },
    }} />
  );
}
