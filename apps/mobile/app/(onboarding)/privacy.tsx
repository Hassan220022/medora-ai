import React, { useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, Screen, ToggleRow } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { newId, nowIso, repo, useApp, usePatientScope } from "../../src/features/hooks";
import { errorMessage } from "../../src/features/format";

export default function Privacy() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const [accepted, setAccepted] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const points = [
    t("privacy.p1", "Records are stored in an encrypted local vault (SQLCipher) with keys in the platform key store. Records are never stored in SecureStore."),
    t("privacy.p2", "No health data in logs, URLs, crash reports or public caches."),
    t("privacy.p3", "AI runs on this device. There is no silent cloud inference fallback."),
    t("privacy.p4", "OCR values must be confirmed by you before any explanation. Range checks use only the printed reference range."),
    t("privacy.p5", "Local-only data cannot be recovered if this device is lost. Export an encrypted copy if you need a backup."),
  ];

  const continueFlow = async () => {
    if (!accepted) return;
    setBusy(true); setError(null);
    try {
      await repo.recordConsent({ id: newId(), patientScope: scopeId, kind: "privacy_terms", granted: true, detail: "Accepted during onboarding", createdAt: nowIso() });
      await repo.recordConsent({ id: newId(), patientScope: scopeId, kind: "analytics", granted: analytics, detail: analytics ? "Opted in" : "Opted out (default)", createdAt: nowIso() });
      await repo.recordAudit({ id: newId(), actorRole: app.role, action: "privacy_accepted", createdAt: nowIso() });
      router.push("/(onboarding)/capability" as any);
    } catch (err) {
      setError(errorMessage(err, "Could not record your consent on this device."));
    } finally { setBusy(false); }
  };

  return (
    <Screen title={t("privacy.title", "Privacy and terms")}
      subtitle={t("privacy.subtitle", "Medora is not an emergency service or a certified medical device by default.")}>
      <Card>
        {points.map((p) => (
          <Text key={p} style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>• {p}</Text>
        ))}
      </Card>
      <ToggleRow title={t("privacy.accept", "I accept the privacy notice and terms")}
        subtitle={t("privacy.acceptSub", "Required to continue. Your consent is recorded locally and shown in consent history.")}
        value={accepted} onValueChange={setAccepted} />
      <ToggleRow title={t("privacy.analytics", "Share anonymous usage analytics")}
        subtitle={t("privacy.analyticsSub", "Off by default. Never includes health content, prompts or report text.")}
        value={analytics} onValueChange={setAnalytics} />
      {!accepted ? <Badge label={t("privacy.required", "Acceptance required")} tone="warning" /> : null}
      {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
      <Button label={t("common.continue", "Continue")} disabled={!accepted} loading={busy} onPress={continueFlow} />
    </Screen>
  );
}
