import React from "react";
import { DynamicColorIOS, Platform, type ColorValue } from "react-native";
import { Tabs } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { useTranslation } from "react-i18next";
import { darkTheme, lightTheme } from "@medora/design-system";
import { useTheme } from "../../../src/theme/ThemeProvider";
import { GlassTabBar } from "../../../src/ui/components";
import { Icon, type IconName } from "../../../src/ui/icons";

/**
 * Patient tabs.
 *
 * On iOS this renders the real Apple iOS 26 Liquid Glass `UITabBarController`
 * via Expo Router `NativeTabs` (native magnifying lens, fluid tab drag,
 * minimize-on-scroll, SF Symbols). Sub-screens live in the parent `(patient)`
 * Stack, so they push natively without ever conflicting with the tab bar.
 * Web/Android keep the JS tab navigator with the `GlassTabBar` fallback.
 */
export default function PatientTabsLayout() {
  const { theme } = useTheme();
  const { t } = useTranslation();

  if (Platform.OS === "ios") {
    const adaptiveAccent: ColorValue = DynamicColorIOS({
      light: lightTheme.accent,
      dark: darkTheme.accent,
    });
    return (
      <NativeTabs minimizeBehavior="onScrollDown" tintColor={adaptiveAccent}>
        <NativeTabs.Trigger name="index">
          <NativeTabs.Trigger.Icon sf={{ default: "house", selected: "house.fill" }} />
          <NativeTabs.Trigger.Label>{t("tabs.home", "Home")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="chat">
          <NativeTabs.Trigger.Icon sf={{ default: "bubble.left.and.bubble.right", selected: "bubble.left.and.bubble.right.fill" }} />
          <NativeTabs.Trigger.Label>{t("tabs.chat", "Chat")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="records">
          <NativeTabs.Trigger.Icon sf={{ default: "folder", selected: "folder.fill" }} />
          <NativeTabs.Trigger.Label>{t("tabs.records", "Records")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="profile">
          <NativeTabs.Trigger.Icon sf={{ default: "person.crop.circle", selected: "person.crop.circle.fill" }} />
          <NativeTabs.Trigger.Label>{t("tabs.profile", "Profile")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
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
      <Tabs.Screen name="chat" options={tab(t("tabs.chat", "Chat"), "chat")} />
      <Tabs.Screen name="records" options={tab(t("tabs.records", "Records"), "records")} />
      <Tabs.Screen name="profile" options={tab(t("tabs.profile", "Profile"), "profile")} />
    </Tabs>
  );
}
