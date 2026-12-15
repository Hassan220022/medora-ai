import React, { useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, Screen, ToggleRow } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { newId, nowIso, repo, useApp, usePatientScope } from "../../src/features/hooks";
import { errorMessage } from "../../src/features/format";

export default function LocalOnly() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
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
    <Screen title={t("localOnly.title", "Local-only mode")}
      subtitle={t("localOnly.subtitle", "Recommended. Everything — records, OCR, explanations — stays on this device.")}>
      <ToggleRow title={t("localOnly.toggle", "Keep everything on this device")}
        subtitle={t("localOnly.toggleSub", "No record uploads, no cloud OCR, no cloud speech, no remote inference. Network is used only for things you explicitly request, like model or reference downloads.")}
        value={localOnly} onValueChange={setLocalOnly} />
      <Card>
        <Badge label={localOnly ? t("localOnly.on", "Local-only on") : t("localOnly.off", "Connected features allowed")} tone={localOnly ? "success" : "warning"} />
        <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
          {localOnly
            ? t("localOnly.onBody", "Core features work in airplane mode once the model and references are installed. If this device is lost, local-only data cannot be recovered — export an encrypted copy if you need a backup.")
            : t("localOnly.offBody", "Connected features (account, verification, appointments, sharing) become available. Records are still never uploaded silently, and AI inference still runs on-device. Each connected action asks for consent.")}
        </Text>
      </Card>
      {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
      <Button label={t("common.continue", "Continue")} loading={busy} onPress={() => save("/(onboarding)/sign-in")} />
    </Screen>
  );
}
