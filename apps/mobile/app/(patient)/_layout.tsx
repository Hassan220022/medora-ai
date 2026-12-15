import React from "react";
import { Text } from "react-native";
import { Tabs } from "expo-router";
import { useTranslation } from "react-i18next";
import { useTheme } from "../../src/theme/ThemeProvider";

function TabGlyph({ glyph, color }: { glyph: string; color: string }) {
  return <Text style={{ color, fontSize: 18, lineHeight: 22, fontFamily: "Manrope_600SemiBold" }}>{glyph}</Text>;
}

export default function PatientLayout() {
  const { theme } = useTheme();
  const { t } = useTranslation();
  const tab = (title: string, glyph: string) => ({
    title,
    tabBarIcon: ({ color }: { color: unknown }) => <TabGlyph glyph={glyph} color={typeof color === "string" ? color : theme.textMuted} />,
    tabBarAccessibilityLabel: title,
  });
  return (
    <Tabs screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: theme.accent, tabBarInactiveTintColor: theme.textMuted,
      tabBarStyle: { backgroundColor: theme.surface, borderTopColor: theme.border, minHeight: 56 },
      tabBarLabelStyle: { fontFamily: "Manrope_500Medium", fontSize: 12 },
      sceneStyle: { backgroundColor: theme.background },
    }}>
      <Tabs.Screen name="index" options={tab(t("tabs.home", "Home"), "⌂")} />
      <Tabs.Screen name="chat" options={tab(t("tabs.chat", "Chat"), "◐")} />
      <Tabs.Screen name="records" options={tab(t("tabs.records", "Records"), "▤")} />
      <Tabs.Screen name="profile" options={tab(t("tabs.profile", "Profile"), "◉")} />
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
