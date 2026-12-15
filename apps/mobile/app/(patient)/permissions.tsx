import React, { useEffect, useState } from "react";
import { Linking, Text } from "react-native";
import { useRouter } from "expo-router";
import { useCameraPermissions } from "expo-camera";
import * as ImagePicker from "expo-image-picker";
import { useTranslation } from "react-i18next";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, ListRow, Screen, SectionTitle, ToggleRow } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { newId, nowIso, repo, useApp, usePatientScope } from "../../src/features/hooks";
import { errorMessage } from "../../src/features/format";

export default function Permissions() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const [camera, requestCamera] = useCameraPermissions();
  const [photos, setPhotos] = useState<string>("unknown");
  const [analytics, setAnalytics] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    ImagePicker.getMediaLibraryPermissionsAsync()
      .then((p) => setPhotos(p.granted ? "granted" : p.canAskAgain ? "not asked" : "denied"))
      .catch(() => setPhotos("unknown"));
  }, []);

  const recordToggle = async (kind: string, granted: boolean, apply: () => void) => {
    apply();
    try {
      await repo.recordConsent({ id: newId(), patientScope: scopeId, kind, granted, createdAt: nowIso() });
    } catch (err) { setError(errorMessage(err, "Could not record this permission choice.")); }
  };

  return (
    <Screen title={t("permissions.title", "Permissions")}
      subtitle={t("permissions.subtitle", "Medora asks only for what a feature needs, and records your data choices in consent history.")}>
      <SectionTitle title={t("permissions.device", "Device permissions")} />
      <ListRow title={t("permissions.camera", "Camera")}
        subtitle={camera?.granted ? t("permissions.granted", "Granted — used only to scan documents into your vault")
          : camera?.canAskAgain ? t("permissions.notGranted", "Not granted yet") : t("permissions.deniedSettings", "Denied — enable in system settings")}
        right={<Badge label={camera?.granted ? "On" : "Off"} tone={camera?.granted ? "success" : "neutral"} />} />
      {camera && !camera.granted && camera.canAskAgain ? (
        <Button label={t("scanner.allowCamera", "Allow camera")} variant="secondary" onPress={requestCamera} />
      ) : null}
      <ListRow title={t("permissions.photos", "Photo library")}
        subtitle={`${t("permissions.status", "Status")}: ${photos} — ${t("permissions.photosSub", "used only to import report photos you pick")}`}
        right={<Badge label={photos === "granted" ? "On" : "Off"} tone={photos === "granted" ? "success" : "neutral"} />} />
      <Button label={t("permissions.openSettings", "Open system settings")} variant="secondary"
        onPress={() => Linking.openSettings().catch(() => undefined)} />

      <SectionTitle title={t("permissions.data", "Data permissions")} />
      <ToggleRow title={t("localOnly.toggle", "Keep everything on this device")}
        subtitle={t("permissions.localOnlySub", "Local-only mode: no uploads, no cloud inference.")}
        value={app.localOnly}
        onValueChange={(v) => recordToggle("local_only_mode", v, () => app.set({ localOnly: v }))} />
      <ToggleRow title={t("privacy.analytics", "Share anonymous usage analytics")}
        subtitle={t("privacy.analyticsSub", "Off by default. Never includes health content.")}
        value={analytics}
        onValueChange={(v) => recordToggle("analytics", v, () => setAnalytics(v))} />
      {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
      <Card>
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
          {t("permissions.note", "Microphone, notifications and health-platform access are not requested in this version. If a future feature needs them, Medora will ask in context with a plain-language reason.")}
        </Text>
      </Card>
      <Button label={t("permissions.consentHistory", "Consent history")} variant="secondary"
        onPress={() => router.push("/(shared)/consent-history" as any)} />
      <Button label={t("permissions.sharing", "Sharing")} variant="secondary"
        onPress={() => router.push("/(shared)/sharing" as any)} />
    </Screen>
  );
}
