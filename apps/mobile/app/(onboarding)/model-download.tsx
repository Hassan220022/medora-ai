import React, { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge,
  Banner,
  Button,
  Card,
  ListItem,
  ProgressBar,
  Screen,
  SectionHeader,
  SkeletonCard,
  StepIndicator,
  SummaryBanner,
  ToggleRow,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useApp, useEngineStatus, useModelInstallations } from "../../src/features/hooks";
import { errorMessage, formatBytes, isOfflineError } from "../../src/features/format";
import { api } from "../../src/api/client";
import * as engineModule from "../../src/ai/engine";

const engine: any = engineModule as any;

const TOTAL_STEPS = 8;
const STEP = 5;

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

  const supportedFeatures: string[] = (m?.supportedFeatures ?? []).map((f: unknown) => String(f));

  return (
    <Screen
      title={t("model.title", "On-device model")}
      subtitle={t("model.subtitle", "The model runs entirely on this device. Download only with your consent, after a storage check. No cloud inference fallback.")}
      footer={
        <>
          <Button
            label={t("common.continue", "Continue")}
            variant="secondary"
            icon="caret-right"
            iconPosition="trailing"
            onPress={() => router.push("/(onboarding)/local-only" as any)}
          />
          <Button
            label={t("model.later", "Download later")}
            variant="ghost"
            onPress={() => router.push("/(onboarding)/local-only" as any)}
          />
        </>
      }
    >
      <StepIndicator steps={TOTAL_STEPS} current={STEP} label={t("model.stepLabel", "On-device model")} />

      {available || installed ? (
        <Banner
          tone="success"
          icon="check-circle"
          title={t("model.installed", "Model installed")}
          body={
            installed
              ? `${installed.modelId} · revision ${installed.revision} · ${formatBytes(installed.bytes)}`
              : t("engine.ready", "On-device AI ready")
          }
        />
      ) : null}

      {manifest.isLoading ? (
        <View style={{ gap: spacing[100] }}>
          <SkeletonCard lines={1} icon />
          <SkeletonCard lines={2} />
        </View>
      ) : manifest.isError ? (
        <Banner
          tone="warning"
          icon="alert-circle"
          title={
            isOfflineError(manifest.error)
              ? t("common.offline", "Offline")
              : t("model.manifestError", "Manifest unavailable")
          }
          body={t(
            "model.manifestErrorBody",
            "The signed model manifest could not be fetched. Medora will not download model weights without verifying the manifest, hashes and license. You can continue without AI and download later from the model manager.",
          )}
        >
          <Button
            label={t("common.retry", "Try again")}
            variant="secondary"
            size="sm"
            icon="refresh"
            onPress={() => manifest.refetch()}
          />
        </Banner>
      ) : m ? (
        <>
          <SummaryBanner
            icon="download"
            tone={unsupported ? "danger" : "accent"}
            eyebrow={t("model.manifestEyebrow", "Signed model manifest")}
            title={String(m.modelId)}
            subtitle={`${t("model.revision", "Revision")} ${m.revision} · ${formatBytes(m.downloadBytes)} ${t("model.downloadSize", "download")}`}
            badge={unsupported ? t("capability.unsupported", "Unsupported for on-device AI") : undefined}
            badgeTone="danger"
          />

          <ListItem
            icon="checklist"
            iconTone="neutral"
            title={t("model.features", "Supported features")}
            subtitle={supportedFeatures.join(", ") || t("model.featuresText", "Text")}
          />

          <Card variant="muted" padding="lg">
            <SectionHeader icon="document" title={t("model.license", "License notice")} />
            <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
              {m.licenseNotice}
            </Text>
          </Card>

          {notEnoughStorage ? (
            <Banner
              tone="danger"
              icon="warning"
              title={t("model.storageTitle", "Not enough free storage")}
              body={t("model.storage", "Not enough free storage for the model plus verification space. Free up space or continue without AI.")}
            />
          ) : null}

          <View style={{ gap: spacing[100] }}>
            <ToggleRow
              icon="wifi-off"
              title={t("model.wifiOnly", "Download on Wi-Fi only")}
              subtitle={t("model.wifiOnlySub", "Recommended for a multi-gigabyte download.")}
              value={wifiOnly}
              onValueChange={setWifiOnly}
            />
            <ToggleRow
              icon="check-circle"
              title={t("model.acceptLicense", "I accept the model license")}
              subtitle={t("model.acceptLicenseSub", "Required before any weights are downloaded.")}
              value={licenseAccepted}
              onValueChange={setLicenseAccepted}
            />
          </View>

          {download ? (
            <Card padding="md">
              <ProgressBar
                value={download.totalBytes ? download.receivedBytes / download.totalBytes : 0}
                label={`${formatBytes(download.receivedBytes)} of ${formatBytes(download.totalBytes)}`}
              />
            </Card>
          ) : null}
          {busy && !download ? (
            <Card padding="md">
              <ProgressBar value={0} label={t("model.downloading", "Downloading and verifying")} />
            </Card>
          ) : null}

          <ListItem
            icon="cpu"
            iconTone="neutral"
            title={t("model.state", "Engine state")}
            right={
              <Badge
                label={String(state)}
                tone={state === "ready" ? "success" : state === "unsupported" ? "danger" : "neutral"}
              />
            }
          />

          {error ? (
            <Banner
              tone="danger"
              icon="alert-circle"
              title={t("model.errorTitle", "Download did not finish")}
              body={error}
            />
          ) : null}

          <Button
            label={t("model.download", "Download model")}
            icon="download"
            loading={busy}
            disabled={!licenseAccepted || unsupported || notEnoughStorage}
            onPress={install}
          />
        </>
      ) : null}
    </Screen>
  );
}
