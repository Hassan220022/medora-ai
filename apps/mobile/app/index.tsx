import React, { useEffect, useState } from "react";
import { Redirect } from "expo-router";
import { Text, View } from "react-native";
import { contentMaxWidth, fontFace, radius, spacing, textStyles } from "@medora/design-system";
import { Skeleton } from "../src/ui/components";
import { Icon } from "../src/ui/icons";
import { useTheme } from "../src/theme/ThemeProvider";
import { useApp } from "../src/features/hooks";

export default function Index() {
  const app = useApp();
  const { theme } = useTheme();
  const [hydrationTimedOut, setHydrationTimedOut] = useState(false);
  useEffect(() => {
    if (app.hydrated) return;
    // Fallback: never trap the user on a splash if hydration stalls.
    const id = setTimeout(() => setHydrationTimedOut(true), 1500);
    return () => clearTimeout(id);
  }, [app.hydrated]);
  const hydrated = app.hydrated || hydrationTimedOut;
  if (!hydrated) {
    return (
      <View
        accessibilityLabel="Loading Medora"
        style={{
          flex: 1,
          backgroundColor: theme.background,
          justifyContent: "center",
          alignItems: "center",
          padding: spacing[300],
        }}
      >
        <View style={{ width: "100%", maxWidth: contentMaxWidth, gap: spacing[200] }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[100] }}>
            <View
              style={{
                width: 48,
                height: 48,
                borderRadius: radius.lg,
                backgroundColor: theme.accentSoft,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon name="shield" size={24} color={theme.accent} />
            </View>
            <View style={{ flex: 1, gap: spacing[25] }}>
              <Text style={{ ...textStyles.heading6, color: theme.text, fontFamily: fontFace.semibold }}>Medora</Text>
              <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
                Local-first medical AI
              </Text>
            </View>
          </View>
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
            Opening your encrypted local vault.
          </Text>
          <Skeleton height={18} width="70%" label="Loading your session" />
          <Skeleton height={14} width="90%" />
          <Skeleton height={14} width="55%" />
          <Skeleton height={48} radius={radius.md} />
        </View>
      </View>
    );
  }
  if (!app.onboarded) return <Redirect href={"/(onboarding)/welcome" as any} />;
  if (app.role === "clinician") return <Redirect href={"/(doctor)" as any} />;
  return <Redirect href={"/(patient)" as any} />;
}
