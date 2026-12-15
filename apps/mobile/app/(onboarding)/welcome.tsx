import React from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { spacing, textStyles } from "@medora/design-system";
import { INTENDED_USE } from "@medora/medical-policy";
import { Badge, Button, Card, Screen, SectionTitle } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { DemoSeedButton } from "../../src/features/common";

export default function Welcome() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  return (
    <Screen title={t("welcome.title", "Understand your reports, privately")}
      subtitle={t("welcome.subtitle", "Medora AI explains existing reports in plain language, organizes your records on this device, and helps you prepare for clinician visits.")}>
      <Badge label={t("welcome.offline", "Offline-first · on-device AI · no silent cloud fallback")} tone="accent" />
      <Card>
        <SectionTitle title={t("welcome.canTitle", "What Medora can do")} />
        {INTENDED_USE.allowed.map((line) => (
          <Text key={line} style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>• {line}</Text>
        ))}
      </Card>
      <Card>
        <SectionTitle title={t("welcome.cannotTitle", "What Medora will not do")} />
        {INTENDED_USE.prohibited.map((line) => (
          <Text key={line} style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>• {line}</Text>
        ))}
      </Card>
      <View style={{ gap: spacing[100] }}>
        <Button label={t("welcome.start", "Get started")} onPress={() => router.push("/(onboarding)/language" as any)} />
        <Button label={t("welcome.guest", "Continue as guest")} variant="secondary"
          onPress={() => router.push("/(onboarding)/role" as any)} />
      </View>
      <DemoSeedButton />
    </Screen>
  );
}
