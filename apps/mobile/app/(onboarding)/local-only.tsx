import React, { useState } from "react";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Banner, Button, Screen, StepIndicator, ToggleRow } from "../../src/ui/components";
import { newId, nowIso, repo, useApp, usePatientScope } from "../../src/features/hooks";
import { errorMessage } from "../../src/features/format";

const TOTAL_STEPS = 8;
const STEP = 6;

export default function LocalOnly() {
  const router = useRouter();
  const { t } = useTranslation();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const [localOnly, setLocalOnly] = useState(app.localOnly);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (next: string) => {
    setBusy(true); setError(null);
    try {
      app.set({ localOnly });
      await repo.recordConsent({
        id: newId(), patientScope: scopeId, kind: "local_only_mode", granted: localOnly,
        detail: localOnly ? "Local-only mode on: no records uploaded, no cloud inference" : "Connected features allowed with consent",
        createdAt: nowIso(),
      });
      router.push(next as any);
    } catch (err) {
      setError(errorMessage(err, "Could not save this choice."));
    } finally { setBusy(false); }
  };

  return (
    <Screen
      title={t("localOnly.title", "Local-only mode")}
      subtitle={t("localOnly.subtitle", "Recommended. Everything, from records and OCR to explanations, stays on this device.")}
      footer={
        <Button
          label={t("common.continue", "Continue")}
          icon="caret-right"
          iconPosition="trailing"
          loading={busy}
          onPress={() => save("/(onboarding)/sign-in")}
        />
      }
    >
      <StepIndicator steps={TOTAL_STEPS} current={STEP} label={t("localOnly.stepLabel", "Local-only mode")} />

      <ToggleRow
        icon="wifi-off"
        title={t("localOnly.toggle", "Keep everything on this device")}
        subtitle={t("localOnly.toggleSub", "No record uploads, no cloud OCR, no cloud speech, no remote inference. Network is used only for things you explicitly request, like model or reference downloads.")}
        value={localOnly}
        onValueChange={setLocalOnly}
      />

      <Banner
        tone={localOnly ? "success" : "warning"}
        icon={localOnly ? "lock" : "globe"}
        title={localOnly ? t("localOnly.on", "Local-only on") : t("localOnly.off", "Connected features allowed")}
        body={
          localOnly
            ? t("localOnly.onBody", "Core features work in airplane mode once the model and references are installed. If this device is lost, local-only data cannot be recovered. Export an encrypted copy if you need a backup.")
            : t("localOnly.offBody", "Connected features (account, verification, appointments, sharing) become available. Records are still never uploaded silently, and AI inference still runs on-device. Each connected action asks for consent.")
        }
      />

      {error ? (
        <Banner
          tone="danger"
          title={t("localOnly.errorTitle", "Choice not saved")}
          body={error}
        />
      ) : null}
    </Screen>
  );
}
