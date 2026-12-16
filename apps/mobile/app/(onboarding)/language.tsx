import React, { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { fontFace, radius, spacing, textStyles } from "@medora/design-system";
import { Badge, Banner, Button, Card, Screen, StepIndicator } from "../../src/ui/components";
import { Icon, type IconName } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useApp } from "../../src/features/hooks";
import * as i18nModule from "../../src/i18n";

const i18n: any = i18nModule as any;

const TOTAL_STEPS = 8;
const STEP = 1;

export default function Language() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const [selected, setSelected] = useState<"en" | "ar">(app.locale);
  const arabicGateOpen = i18n.ARABIC_EVALUATION_GATE === true || app.arabicEnabled;
  const choose = async (locale: "en" | "ar") => {
    setSelected(locale);
    app.set({ locale });
    try { if (typeof i18n.setLocale === "function") await i18n.setLocale(locale); } catch { /* defaults remain */ }
  };

  const options: {
    value: "en" | "ar";
    title: string;
    body: string;
    icon: IconName;
    enabled: boolean;
  }[] = [
    {
      value: "en",
      title: "English",
      body: t("language.enBody", "Fully supported: explanations, OCR review and exports."),
      icon: "globe",
      enabled: true,
    },
    {
      value: "ar",
      title: "العربية (Arabic)",
      body: arabicGateOpen
        ? t("language.arBodyOpen", "Evaluation build. Arabic explanations stay under review.")
        : t("language.arBodyGated", "Gated behind clinical evaluation. Not yet available for medical explanations."),
      icon: "globe",
      enabled: arabicGateOpen,
    },
  ];

  return (
    <Screen
      title={t("language.title", "Choose your language")}
      subtitle={t(
        "language.subtitle",
        "English is fully supported first. Arabic is included but stays gated until OCR, translation and clinical evaluation pass.",
      )}
      footer={
        <Button
          label={t("common.continue", "Continue")}
          icon="caret-right"
          iconPosition="trailing"
          onPress={() => router.push("/(onboarding)/role" as any)}
        />
      }
    >
      <StepIndicator steps={TOTAL_STEPS} current={STEP} label={t("language.stepLabel", "Language")} />

      <View style={{ gap: spacing[100] }}>
        {options.map((opt) => {
          const isSelected = selected === opt.value;
          const muted = !opt.enabled;
          return (
            <Card
              key={opt.value}
              onPress={opt.enabled ? () => choose(opt.value) : undefined}
              accessibilityLabel={opt.title}
              variant={isSelected ? "accent" : "default"}
              padding="md"
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[100] }}>
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: radius.md,
                    backgroundColor: isSelected ? theme.surface : theme.surfaceMuted,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon
                    name={opt.icon}
                    size={20}
                    color={isSelected ? theme.accent : muted ? theme.textMuted : theme.text}
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: spacing[25] }}>
                  <Text
                    style={{
                      ...textStyles.title3,
                      color: muted ? theme.textMuted : theme.text,
                      fontFamily: fontFace.semibold,
                    }}
                  >
                    {opt.title}
                  </Text>
                  <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
                    {opt.body}
                  </Text>
                </View>
                {isSelected ? (
                  <Badge label={t("common.selected", "Selected")} tone="accent" icon="check" />
                ) : !opt.enabled ? (
                  <Badge label={t("language.gated", "In evaluation")} tone="warning" icon="lock" />
                ) : null}
              </View>
            </Card>
          );
        })}
      </View>

      {!arabicGateOpen ? (
        <Banner
          tone="warning"
          icon="info"
          title={t("language.gateTitle", "Arabic is in evaluation")}
          body={t(
            "language.gateBody",
            "Arabic strings ship with the app, but medical explanations in Arabic and Arabic OCR are disabled until they pass evaluation. Choosing English now does not lock you in.",
          )}
        />
      ) : null}
    </Screen>
  );
}
