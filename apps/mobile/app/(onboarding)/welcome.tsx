import React from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { radius, spacing, textStyles } from "@medora/design-system";
import { INTENDED_USE } from "@medora/medical-policy";
import { Badge, Button, Card, Screen, SectionTitle } from "../../src/ui/components";
import { Icon } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import { DemoSeedButton } from "../../src/features/common";

export default function Welcome() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  return (
    <Screen
      showBack={false}
      title={t("welcome.title", "Understand your reports, privately")}
      subtitle={t("welcome.subtitle", "Plain-language explanations, on-device encrypted records, and visit prep — without sending your health data to the cloud.")}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75] }}>
        <Icon name="shield" size={16} color={theme.accent} />
        <Badge label={t("welcome.offline", "Offline-first · on-device AI · no cloud fallback")} tone="accent" />
      </View>
      <View style={{ gap: spacing[100] }}>
        <Button label={t("welcome.start", "Get started")} onPress={() => router.push("/(onboarding)/language" as any)} />
        <Button label={t("welcome.guest", "Continue as guest")} variant="secondary"
          onPress={() => router.push("/(onboarding)/role" as any)} />
      </View>
      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75] }}>
          <Icon name="sparkle" size={18} color={theme.accent} />
          <SectionTitle title={t("welcome.canTitle", "What Medora can do")} />
        </View>
        {INTENDED_USE.allowed.map((line) => (
          <View key={line} style={{ flexDirection: "row", gap: spacing[75], alignItems: "flex-start" }}>
            <Text style={{ ...textStyles.body6, color: theme.accent, fontFamily: "Manrope_600SemiBold" }}>•</Text>
            <Text style={{ flex: 1, ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>{line}</Text>
          </View>
        ))}
      </Card>
      <Card style={{ backgroundColor: theme.surfaceMuted }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75] }}>
          <Icon name="warning" size={18} color={theme.warning} />
          <SectionTitle title={t("welcome.cannotTitle", "What Medora will not do")} />
        </View>
        {INTENDED_USE.prohibited.map((line) => (
          <View key={line} style={{ flexDirection: "row", gap: spacing[75], alignItems: "flex-start" }}>
            <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_600SemiBold" }}>•</Text>
            <Text style={{ flex: 1, ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>{line}</Text>
          </View>
        ))}
      </Card>
      <DemoSeedButton />
    </Screen>
  );
}
