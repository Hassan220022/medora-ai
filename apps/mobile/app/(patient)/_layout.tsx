import React from "react";
import { Tabs } from "expo-router";
import type { ColorValue } from "react-native";
import { useTranslation } from "react-i18next";
import { useTheme } from "../../src/theme/ThemeProvider";
import { GlassTabBar } from "../../src/ui/components";
import { Icon, type IconName } from "../../src/ui/icons";

/**
 * Patient navigator.
 *
 * iOS 26 Liquid Glass is rendered by `GlassTabBar` (native `GlassView` on
 * iOS 26+, frosted fallback elsewhere). Expo Router's `NativeTabs` is not
 * used here on purpose: hidden triggers are removed from the navigator and
 * focusing a hidden route redirects to the initial tab, which would break
 * the sub-routes below (`href: null` keeps them navigable via `router.push`).
 */
export default function PatientLayout() {
  const { theme } = useTheme();
  const { t } = useTranslation();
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
      <Tabs.Screen name="conversations" options={{ href: null }} />
      <Tabs.Screen name="scanner" options={{ href: null }} />
      <Tabs.Screen name="document-preview" options={{ href: null }} />
      <Tabs.Screen name="extraction-review" options={{ href: null }} />
      <Tabs.Screen name="lab-results" options={{ href: null }} />
      <Tabs.Screen name="timeline" options={{ href: null }} />
      <Tabs.Screen name="medications" options={{ href: null }} />
      <Tabs.Screen name="medication-reference" options={{ href: null }} />
      <Tabs.Screen name="visit-prep" options={{ href: null }} />
      <Tabs.Screen name="summary-export" options={{ href: null }} />
      <Tabs.Screen name="permissions" options={{ href: null }} />
    </Tabs>
  );
}
