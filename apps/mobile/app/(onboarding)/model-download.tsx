import React, { useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, ListRow, ProgressBar, Screen, ToggleRow } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useApp, useEngineStatus, useModelInstallations } from "../../src/features/hooks";
import { LoadingRows } from "../../src/features/common";
import { errorMessage, formatBytes, isOfflineError } from "../../src/features/format";
import { api } from "../../src/api/client";
import * as engineModule from "../../src/ai/engine";

const engine: any = engineModule as any;

export default function ModelDownload() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const queryClient = useQueryClient();
  const { state, available, download, capabilities } = useEngineStatus();
  const installations = useModelInstallations();
  const [wifiOnly, setWifiOnly] = useState(true);
  const [licenseAccepted, setLicenseAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const manifest = useQuery({
    queryKey: ["modelManifest"],
    queryFn: async () => (api as any).getModelManifest(),
    retry: false,
  });
  const m: any = manifest.data;
  const installed = (installations.data ?? [])[0];
  const unsupported = capabilities?.certifiedProfile === "unsupported";
  const notEnoughStorage = !!m && !!capabilities && capabilities.freeStorageBytes < m.downloadBytes * 1.2;

  const install = async () => {
    if (!m?.modelId) return;
    setBusy(true); setError(null);
    try {
      const native = typeof engine.getEngine === "function" ? engine.getEngine() : null;
      if (!native?.install) throw new Error("The native on-device engine is not available in this build, so the model cannot be downloaded here.");
      const result = await native.install(m.modelId);
      app.set({ modelId: m.modelId, engineState: "ready" as any });
      if (result?.modelId) await queryClient.invalidateQueries({ queryKey: ["modelInstallations"] });
      router.push("/(onboarding)/local-only" as any);
    } catch (err) {
      setError(errorMessage(err, "Model download failed. Nothing was installed; you can retry or continue without AI."));
    } finally { setBusy(false); }
  };

  return (
    <Screen title={t("model.title", "On-device model")}
      subtitle={t("model.subtitle", "The model runs entirely on this device. Download only with your consent, after a storage check. No cloud inference fallback.")}>
      {available || installed ? (
        <Card>
          <Badge label={t("model.installed", "Model installed")} tone="success" />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
            {installed ? `${installed.modelId} · revision ${installed.revision} · ${formatBytes(installed.bytes)}` : t("engine.ready", "On-device AI ready")}
          </Text>
        </Card>
      ) : null}
      {manifest.isLoading ? <LoadingRows rows={2} /> : manifest.isError ? (
        <Card>
          <Badge label={isOfflineError(manifest.error) ? t("common.offline", "Offline") : t("model.manifestError", "Manifest unavailable")} tone="warning" />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
            {t("model.manifestErrorBody", "The signed model manifest could not be fetched. Medora will not download model weights without verifying the manifest, hashes and license. You can continue without AI and download later from the model manager.")}
          </Text>
          <Button label={t("common.retry", "Try again")} variant="secondary" onPress={() => manifest.refetch()} />
        </Card>
      ) : m ? (
        <>
          <ListRow title={String(m.modelId)} subtitle={`Revision ${m.revision} · ${formatBytes(m.downloadBytes)} download`} />
          <ListRow title={t("model.features", "Supported features")} subtitle={(m.supportedFeatures ?? []).join(", ") || "Text"} />
          <Card>
            <Text style={{ ...textStyles.title3, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>{t("model.license", "License notice")}</Text>
            <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>{m.licenseNotice}</Text>
          </Card>
          {unsupported ? <Badge label={t("capability.unsupported", "Unsupported for on-device AI")} tone="danger" /> : null}
          {notEnoughStorage ? (
            <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>
              {t("model.storage", "Not enough free storage for the model plus verification space. Free up space or continue without AI.")}
            </Text>
          ) : null}
          <ToggleRow title={t("model.wifiOnly", "Download on Wi-Fi only")}
            subtitle={t("model.wifiOnlySub", "Recommended for a multi-gigabyte download.")}
            value={wifiOnly} onValueChange={setWifiOnly} />
          <ToggleRow title={t("model.acceptLicense", "I accept the model license")}
            subtitle={t("model.acceptLicenseSub", "Required before any weights are downloaded.")}
            value={licenseAccepted} onValueChange={setLicenseAccepted} />
          {download ? <ProgressBar value={download.totalBytes ? download.receivedBytes / download.totalBytes : 0}
            label={`${formatBytes(download.receivedBytes)} of ${formatBytes(download.totalBytes)}`} /> : null}
          {busy && !download ? <ProgressBar value={0} label={t("model.downloading", "Downloading and verifying")} /> : null}
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
            {t("model.state", "Engine state")}: {state}
          </Text>
          {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
          <Button label={t("model.download", "Download model")} loading={busy}
            disabled={!licenseAccepted || unsupported || notEnoughStorage} onPress={install} />
        </>
      ) : null}
      <Button label={t("common.continue", "Continue")} variant="secondary"
        onPress={() => router.push("/(onboarding)/local-only" as any)} />
      <Button label={t("model.later", "Download later")} variant="ghost"
        onPress={() => router.push("/(onboarding)/local-only" as any)} />
    </Screen>
  );
}
