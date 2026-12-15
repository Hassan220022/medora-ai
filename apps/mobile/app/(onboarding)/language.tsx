import React, { useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, ListRow, Screen } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useApp } from "../../src/features/hooks";
import * as i18nModule from "../../src/i18n";

const i18n: any = i18nModule as any;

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
  return (
    <Screen title={t("language.title", "Choose your language")}
      subtitle={t("language.subtitle", "English is fully supported first. Arabic is included but stays gated until OCR, translation and clinical evaluation pass.")}>
      <ListRow title="English" subtitle="Fully supported" onPress={() => choose("en")}
        right={selected === "en" ? <Badge label={t("common.selected", "Selected")} tone="accent" /> : undefined} />
      <ListRow title="العربية (Arabic)" subtitle={arabicGateOpen ? "Evaluation build" : "Gated behind clinical evaluation — not yet available for medical explanations"}
        onPress={arabicGateOpen ? () => choose("ar") : undefined}
        right={selected === "ar" ? <Badge label={t("common.selected", "Selected")} tone="accent" /> : <Badge label={t("language.gated", "In evaluation")} tone="warning" />} />
      {!arabicGateOpen ? (
        <Card>
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
            {t("language.gateBody", "Arabic strings ship with the app, but medical explanations in Arabic and Arabic OCR are disabled until they pass evaluation. Choosing English now does not lock you in.")}
          </Text>
        </Card>
      ) : null}
      <Button label={t("common.continue", "Continue")} onPress={() => router.push("/(onboarding)/role" as any)} />
    </Screen>
  );
}
