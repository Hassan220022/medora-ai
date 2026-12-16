import React, { useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { spacing } from "@medora/design-system";
import { Badge, Banner, Button, ListItem, Screen, StepIndicator, ToggleRow, type Tone } from "../../src/ui/components";
import type { IconName } from "../../src/ui/icons";
import { newId, nowIso, repo, useApp, usePatientScope } from "../../src/features/hooks";
import { errorMessage } from "../../src/features/format";

const TOTAL_STEPS = 8;
const STEP = 3;

type Point = { icon: IconName; iconTone: Tone; title: string; body: string };

export default function Privacy() {
  const router = useRouter();
  const { t } = useTranslation();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const [accepted, setAccepted] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const points: Point[] = [
    {
      icon: "lock",
      iconTone: "accent",
      title: t("privacy.p1Title", "Encrypted local vault"),
      body: t("privacy.p1", "Records are stored in an encrypted local vault (SQLCipher) with keys in the platform key store. Records are never stored in SecureStore."),
    },
    {
      icon: "shield",
      iconTone: "accent",
      title: t("privacy.p2Title", "Nothing leaks into logs"),
      body: t("privacy.p2", "No health data in logs, URLs, crash reports or public caches."),
    },
    {
      icon: "cpu",
      iconTone: "accent",
      title: t("privacy.p3Title", "On-device AI only"),
      body: t("privacy.p3", "AI runs on this device. There is no silent cloud inference fallback."),
    },
    {
      icon: "scan",
      iconTone: "accent",
      title: t("privacy.p4Title", "You confirm OCR values"),
      body: t("privacy.p4", "OCR values must be confirmed by you before any explanation. Range checks use only the printed reference range."),
    },
    {
      icon: "database",
      iconTone: "warning",
      title: t("privacy.p5Title", "No cloud backup to recover from"),
      body: t("privacy.p5", "Local-only data cannot be recovered if this device is lost. Export an encrypted copy if you need a backup."),
    },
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
    <Screen
      title={t("privacy.title", "Privacy and terms")}
      subtitle={t("privacy.subtitle", "Medora is not an emergency service or a certified medical device by default.")}
      footer={
        <Button
          label={t("common.continue", "Continue")}
          icon="caret-right"
          iconPosition="trailing"
          disabled={!accepted}
          loading={busy}
          onPress={continueFlow}
        />
      }
    >
      <StepIndicator steps={TOTAL_STEPS} current={STEP} label={t("privacy.stepLabel", "Privacy")} />

      <View style={{ gap: spacing[100] }}>
        {points.map((point) => (
          <ListItem
            key={point.title}
            icon={point.icon}
            iconTone={point.iconTone}
            title={point.title}
            subtitle={point.body}
          />
        ))}
      </View>

      <View style={{ gap: spacing[100] }}>
        <ToggleRow
          icon="check-circle"
          title={t("privacy.accept", "I accept the privacy notice and terms")}
          subtitle={t("privacy.acceptSub", "Required to continue. Your consent is recorded locally and shown in consent history.")}
          value={accepted}
          onValueChange={setAccepted}
        />
        <ToggleRow
          icon="info"
          title={t("privacy.analytics", "Share anonymous usage analytics")}
          subtitle={t("privacy.analyticsSub", "Off by default. Never includes health content, prompts or report text.")}
          value={analytics}
          onValueChange={setAnalytics}
        />
      </View>

      {!accepted ? (
        <Badge label={t("privacy.required", "Acceptance required")} tone="warning" icon="warning" />
      ) : null}

      {error ? (
        <Banner
          tone="danger"
          title={t("privacy.errorTitle", "Consent not recorded")}
          body={error}
        />
      ) : null}
    </Screen>
  );
}
