import React from "react";
import { Platform } from "react-native";
import { Stack } from "expo-router";
import { useTheme } from "../../src/theme/ThemeProvider";

/**
 * Shared settings & account navigator.
 *
 * On iOS every pushed screen gets the native iOS 26 transparent Stack header
 * (circular Liquid Glass back button + progressive scroll-edge blur);
 * Android/web keep the JS header-less `Screen` chrome.
 */
export default function SharedLayout() {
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
    />
  );
}
