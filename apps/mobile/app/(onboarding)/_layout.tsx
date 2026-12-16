import React from "react";
import { Stack } from "expo-router";
import { useTheme } from "../../src/theme/ThemeProvider";

export default function OnboardingLayout() {
  const { theme } = useTheme();
  return (
    <Stack screenOptions={{
      headerShown: false,
      animation: "fade",
      contentStyle: { backgroundColor: theme.background },
    }} />
  );
}
