import React, { useState } from "react";
import { Linking, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import Constants from "expo-constants";
import { POLICY_VERSION } from "@medora/medical-policy";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Banner, Button, Card, HeroHeader, ListItem, Screen, SectionHeader, TextField,
} from "../../src/ui/components";
import { Icon } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useApp, useEngineStatus } from "../../src/features/hooks";
import { engineStateLabel, titleCase } from "../../src/features/format";

export default function Support() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { state } = useEngineStatus();
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const version = Constants.expoConfig?.version ?? "development";

  const faqs = [
    { q: t("support.q1", "Why is AI unavailable?"),
      a: t("support.a1", "Explanations need the on-device model downloaded and verified on a supported device. Medora never substitutes a cloud model silently and never invents answers. Records, timeline and exports work without AI.") },
    { q: t("support.q2", "Why must I confirm every extracted value?"),
      a: t("support.a2", "OCR can misread digits and units. Mandatory per-value confirmation against the original report prevents a misread value from being explained as fact.") },
    { q: t("support.q3", "Does Medora diagnose or prescribe?"),
      a: t("support.a3", "No. Medora explains existing reports, organizes records and prepares visit questions. Diagnosis, prescribing and dose changes are prohibited and redirected to a qualified clinician.") },
    { q: t("support.q4", "Where are my records stored?"),
      a: t("support.a4", "In an encrypted local vault (SQLCipher) with keys in the platform key store. In local-only mode nothing is uploaded. Local-only data cannot be recovered if the device is lost.") },
    { q: t("support.q5", "What if this is an emergency?"),
      a: t("support.a5", "Medora is not an emergency service. Contact your local emergency number or go to the nearest emergency department. Red-flag guidance in the app runs in code, independent of the model.") },
  ];

  const contact = (subject: string) => {
    const body = encodeURIComponent(`${message}\n\n---\nApp version: ${version}\nRole: ${app.role}\nEngine: ${state}\nPolicy: ${POLICY_VERSION}\n(No health records are attached automatically.)`);
    Linking.openURL(`mailto:${(Constants.expoConfig?.extra?.supportEmail as string) || "support@medora.example"}?subject=${encodeURIComponent(subject)}&body=${body}`)
      .catch(() => undefined);
  };

  return (
    <Screen>
      <HeroHeader
        icon="info"
        title={t("shared.support", "Support")}
        subtitle={t("support.subtitle", "Help, safety reporting and version information. Never include health records in support messages.")}
        badge={String(version)}
        badgeTone="neutral"
      />

      <Banner
        tone="danger"
        icon="warning"
        title={t("support.emergencyTitle", "Medora is not an emergency service")}
        body={t("support.emergencyBody", "If this is an emergency, contact your local emergency number or go to the nearest emergency department. Medora cannot tell you that urgent care is unnecessary.")}
      />

      <SectionHeader title={t("support.about", "About this app")} icon="info" />
      <View style={{ gap: spacing[75] }}>
        <ListItem
          icon="info"
          iconTone="accent"
          title={t("support.version", "App version")}
          subtitle={String(version)}
          right={<Badge label={String(version)} tone="neutral" />}
        />
        <ListItem
          icon="shield"
          iconTone="accent"
          title={t("support.policy", "Medical policy version")}
          subtitle={POLICY_VERSION}
          right={<Badge label={POLICY_VERSION} tone="neutral" />}
        />
        <ListItem
          icon="cpu"
          iconTone={state === "ready" ? "success" : "warning"}
          title={t("model.state", "Engine state")}
          subtitle={engineStateLabel(state)}
          right={<Badge label={engineStateLabel(state)} tone={state === "ready" ? "success" : "warning"} />}
        />
        <ListItem
          icon="user"
          iconTone="accent"
          title={t("doctor.role", "Role")}
          subtitle={`${titleCase(app.role)}${app.localOnly ? " · Local-only" : ""}${app.demoMode ? " · SYNTHETIC DEMO" : ""}`}
          right={<Badge label={titleCase(app.role)} tone={app.demoMode ? "warning" : "neutral"} />}
        />
      </View>

      <SectionHeader title={t("support.faq", "Common questions")} icon="book" />
      <View style={{ gap: spacing[75] }}>
        {faqs.map((faq) => (
          <Card key={faq.q} onPress={() => setOpen(open === faq.q ? null : faq.q)} accessibilityLabel={faq.q} padding="lg">
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[100] }}>
              <Text style={{ ...textStyles.title3, fontWeight: "600", color: theme.text, fontFamily: fontFace.semibold, flex: 1 }}>
                {faq.q}
              </Text>
              <Icon name={open === faq.q ? "chevron-down" : "caret-right"} size={18} color={theme.textMuted} />
            </View>
            {open === faq.q ? (
              <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>{faq.a}</Text>
            ) : null}
          </Card>
        ))}
      </View>

      <SectionHeader title={t("support.contact", "Contact support")} icon="send" />
      <Card padding="lg">
        <Badge label={t("support.noPhi", "Do not include health records")} tone="warning" icon="warning" />
        <TextField
          label={t("support.message", "Message")}
          value={message}
          onChangeText={setMessage}
          multiline
          icon="note"
          placeholder={t("support.messagePlaceholder", "Describe the issue without names, reports or values")}
        />
        <Button
          label={t("support.send", "Email support")}
          icon="send"
          disabled={!message.trim()}
          onPress={() => contact("Medora support")}
        />
        <Button
          label={t("support.safety", "Report a safety concern")}
          variant="secondary"
          icon="warning"
          onPress={() => contact("Medora safety concern")}
        />
      </Card>
    </Screen>
  );
}
