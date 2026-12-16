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
 * Doctor tabs.
 *
 * Real iOS 26 Liquid Glass `NativeTabs` on iOS; JS tab navigator with
 * `GlassTabBar` on web/Android. Role gating stays in the parent `(doctor)`
 * layout so it wraps every tab and sub-screen.
 */
export default function DoctorTabsLayout() {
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
          <NativeTabs.Trigger.Icon sf={{ default: "stethoscope", selected: "stethoscope" }} />
          <NativeTabs.Trigger.Label>{t("tabs.home", "Home")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="patients">
          <NativeTabs.Trigger.Icon sf={{ default: "person.2", selected: "person.2.fill" }} />
          <NativeTabs.Trigger.Label>{t("tabs.patients", "Patients")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="workspace">
          <NativeTabs.Trigger.Icon sf={{ default: "sparkles", selected: "sparkles" }} />
          <NativeTabs.Trigger.Label>{t("tabs.workspace", "AI workspace")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="settings">
          <NativeTabs.Trigger.Icon sf={{ default: "gearshape", selected: "gearshape.fill" }} />
          <NativeTabs.Trigger.Label>{t("tabs.settings", "Settings")}</NativeTabs.Trigger.Label>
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
      <Tabs.Screen name="patients" options={tab(t("tabs.patients", "Patients"), "patients")} />
      <Tabs.Screen name="workspace" options={tab(t("tabs.workspace", "AI workspace"), "sparkle")} />
      <Tabs.Screen name="settings" options={tab(t("tabs.settings", "Settings"), "settings")} />
    </Tabs>
  );
}
