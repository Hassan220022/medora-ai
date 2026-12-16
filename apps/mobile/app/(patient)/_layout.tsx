import React from "react";
import { StyleSheet, Text, View, type ColorValue } from "react-native";
import { Tabs } from "expo-router";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { radius, spacing } from "@medora/design-system";
import { useTheme } from "../../src/theme/ThemeProvider";
import { Icon, type IconName } from "../../src/ui/icons";

export default function PatientLayout() {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const bottomInset = Math.max(insets.bottom, spacing[100]);
  const tab = (title: string, icon: IconName) => ({
    title,
    tabBarAccessibilityLabel: title,
    tabBarLabel: ({ focused, color, children }: { focused: boolean; color: ColorValue; children: string }) => (
      <Text
        numberOfLines={1}
        style={{
          fontFamily: focused ? "Manrope_600SemiBold" : "Manrope_500Medium",
          fontSize: 12, lineHeight: 16,
          color: typeof color === "string" ? color : theme.textMuted,
          textAlign: "center",
        }}
      >{children || title}</Text>
    ),
    tabBarIcon: ({ focused, color }: { focused: boolean; color: ColorValue }) => (
      <View style={{
        width: 44, height: 28, borderRadius: radius.full,
        alignItems: "center", justifyContent: "center",
        backgroundColor: focused ? theme.accentSoft : "transparent",
      }}>
        <Icon name={icon} size={20} color={focused ? theme.accent : (typeof color === "string" ? color : theme.textMuted)} />
      </View>
    ),
  });
  return (
    <Tabs screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: theme.accent, tabBarInactiveTintColor: theme.textMuted,
      tabBarStyle: {
        backgroundColor: theme.surface,
        borderTopColor: theme.border,
        borderTopWidth: StyleSheet.hairlineWidth,
        height: 60 + bottomInset,
        paddingTop: spacing[75],
        paddingBottom: bottomInset,
        elevation: 0,
        shadowOpacity: 0,
      },
      tabBarLabelStyle: { fontFamily: "Manrope_500Medium", fontSize: 12, lineHeight: 16 },
      tabBarHideOnKeyboard: true,
      sceneStyle: { backgroundColor: theme.background },
    }}>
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
