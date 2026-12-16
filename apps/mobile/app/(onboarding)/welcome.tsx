import React from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import { INTENDED_USE } from "@medora/medical-policy";
import {
  Button,
  Card,
  HeroHeader,
  ListItem,
  Screen,
  SectionHeader,
  StepIndicator,
} from "../../src/ui/components";
import type { IconName } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import { DemoSeedButton } from "../../src/features/common";

const TOTAL_STEPS = 8;
const STEP = 0;

type Pillar = {
  icon: IconName;
  iconTone: "accent" | "success" | "warning";
  title: string;
  body: string;
};

export default function Welcome() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();

  const pillars: Pillar[] = [
    {
      icon: "lock",
      iconTone: "accent",
      title: t("welcome.pillarVaultTitle", "Encrypted local vault"),
      body: t(
        "welcome.pillarVaultBody",
        "Records live in an SQLCipher vault on this device. Keys stay in the platform key store.",
      ),
    },
    {
      icon: "wifi-off",
      iconTone: "success",
      title: t("welcome.pillarOfflineTitle", "Works offline"),
      body: t(
        "welcome.pillarOfflineBody",
        "Records, timeline and exports keep working in airplane mode, with no silent cloud fallback.",
      ),
    },
    {
      icon: "cpu",
      iconTone: "accent",
      title: t("welcome.pillarAiTitle", "On-device explanations"),
      body: t(
        "welcome.pillarAiBody",
        "AI runs on this device once a supported model is installed. When it cannot answer, it says so.",
      ),
    },
    {
      icon: "shield",
      iconTone: "warning",
      title: t("welcome.pillarTrustTitle", "Clinical transparency"),
      body: t(
        "welcome.pillarTrustBody",
        "You confirm OCR values first. Range checks only compare against the printed reference range.",
      ),
    },
  ];

  return (
    <Screen
      showBack={false}
      scroll
      footer={
        <>
          <Button
            label={t("welcome.start", "Get started")}
            icon="caret-right"
            iconPosition="trailing"
            onPress={() => router.push("/(onboarding)/language" as any)}
          />
          <Button
            label={t("welcome.guest", "Continue as guest")}
            variant="secondary"
            onPress={() => router.push("/(onboarding)/role" as any)}
          />
        </>
      }
    >
      <StepIndicator
        steps={TOTAL_STEPS}
        current={STEP}
        label={t("welcome.stepLabel", "Welcome")}
      />
      <HeroHeader
        illustration={require("../../assets/illustrations/welcome-hero.png")}
        icon="shield"
        eyebrow={t("welcome.eyebrow", "Medora AI")}
        title={t("welcome.title", "Understand your reports, privately")}
        subtitle={t(
          "welcome.subtitle",
          "Plain-language explanations, on-device encrypted records, and visit prep without sending your health data to the cloud.",
        )}
        badge={t("welcome.offlineBadge", "Offline-first · On-device AI")}
        badgeTone="accent"
      />

      <View style={{ gap: spacing[100] }}>
        {pillars.map((pillar) => (
          <ListItem
            key={pillar.title}
            icon={pillar.icon}
            iconTone={pillar.iconTone}
            title={pillar.title}
            subtitle={pillar.body}
          />
        ))}
      </View>

      <Card padding="lg">
        <SectionHeader
          icon="sparkle"
          title={t("welcome.canTitle", "What Medora can do")}
        />
        {INTENDED_USE.allowed.map((line) => (
          <View key={line} style={{ flexDirection: "row", gap: spacing[75], alignItems: "flex-start" }}>
            <Text
              style={{
                ...textStyles.body6,
                color: theme.accent,
                fontFamily: fontFace.semibold,
                lineHeight: 20,
              }}
            >
              •
            </Text>
            <Text style={{ flex: 1, ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
              {line}
            </Text>
          </View>
        ))}
      </Card>

      <Card padding="lg" variant="muted">
        <SectionHeader
          icon="warning"
          title={t("welcome.cannotTitle", "What Medora will not do")}
        />
        {INTENDED_USE.prohibited.map((line) => (
          <View key={line} style={{ flexDirection: "row", gap: spacing[75], alignItems: "flex-start" }}>
            <Text
              style={{
                ...textStyles.body6,
                color: theme.textMuted,
                fontFamily: fontFace.semibold,
                lineHeight: 20,
              }}
            >
              •
            </Text>
            <Text style={{ flex: 1, ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
              {line}
            </Text>
          </View>
        ))}
      </Card>

      <DemoSeedButton />
    </Screen>
  );
}
