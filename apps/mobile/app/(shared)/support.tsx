import React, { useState } from "react";
import { Linking, Text } from "react-native";
import { useTranslation } from "react-i18next";
import Constants from "expo-constants";
import { POLICY_VERSION } from "@medora/medical-policy";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, ListRow, Screen, SectionTitle, TextField } from "../../src/ui/components";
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
    <Screen title={t("shared.support", "Support")}
      subtitle={t("support.subtitle", "Help, safety reporting and version information. Never include health records in support messages.")}>
      <ListRow title={t("support.version", "App version")} subtitle={String(version)} />
      <ListRow title={t("support.policy", "Medical policy version")} subtitle={POLICY_VERSION} />
      <ListRow title={t("model.state", "Engine state")} subtitle={engineStateLabel(state)} />
      <ListRow title={t("doctor.role", "Role")} subtitle={`${titleCase(app.role)}${app.localOnly ? " · Local-only" : ""}${app.demoMode ? " · SYNTHETIC DEMO" : ""}`} />

      <SectionTitle title={t("support.faq", "Common questions")} />
      {faqs.map((faq) => (
        <Card key={faq.q} onPress={() => setOpen(open === faq.q ? null : faq.q)} accessibilityLabel={faq.q}>
          <Text style={{ ...textStyles.title3, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>{faq.q}</Text>
          {open === faq.q ? (
            <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>{faq.a}</Text>
          ) : null}
        </Card>
      ))}

      <SectionTitle title={t("support.contact", "Contact support")} />
      <Card>
        <Badge label={t("support.noPhi", "Do not include health records")} tone="warning" />
        <TextField label={t("support.message", "Message")} value={message} onChangeText={setMessage} multiline
          placeholder={t("support.messagePlaceholder", "Describe the issue without names, reports or values")} />
        <Button label={t("support.send", "Email support")} disabled={!message.trim()}
          onPress={() => contact("Medora support")} />
        <Button label={t("support.safety", "Report a safety concern")} variant="secondary"
          onPress={() => contact("Medora safety concern")} />
      </Card>
    </Screen>
  );
}
