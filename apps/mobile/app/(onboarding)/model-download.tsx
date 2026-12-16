import React, { useRef, useState } from "react";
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
import { confirmAction } from "../../src/features/common";
import { errorMessage, formatBytes, isOfflineError } from "../../src/features/format";
import { api } from "../../src/api/client";
import * as engineModule from "../../src/ai/engine";
import {
  MODEL_RUNTIME_VERSION,
  cancelModelDownload,
  downloadAndInstallModel,
  getDownloaderDiagnostics,
  pauseModelDownload,
  removeDownloadedModel,
  resumeModelDownload,
  type ModelDownloadProgress,
  type ModelManifest,
} from "../../src/ai/modelDownload";

const engine: any = engineModule as any;

const TOTAL_STEPS = 8;
const STEP = 5;

function isCancelledError(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === "cancelled";
}

export default function ModelDownload() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const queryClient = useQueryClient();
  const { state, available, capabilities } = useEngineStatus();
  const installations = useModelInstallations();
  const [wifiOnly, setWifiOnly] = useState(true);
  const [licenseAccepted, setLicenseAccepted] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [controlling, setControlling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeModelId, setActiveModelId] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState<ModelDownloadProgress | null>(null);
  const pausedRef = useRef(false);
  const cancelledRef = useRef(false);

  const manifest = useQuery({
    queryKey: ["modelManifest"],
    queryFn: async () => (api as any).getModelManifest(),
    retry: false,
  });
  const diagnostics = useQuery({
    queryKey: ["modelDownloaderDiagnostics"],
    queryFn: getDownloaderDiagnostics,
    staleTime: 10_000,
  });
  const diag = diagnostics.data;
  const downloadBlocked = !!diag && (!diag.nativeDownloaderAvailable || !diag.releaseKeyConfigured);
  const m: any = manifest.data;
  const installed = (installations.data ?? [])[0];
  const unsupported = capabilities?.certifiedProfile === "unsupported";
  const notEnoughStorage = !!m && !!capabilities && capabilities.freeStorageBytes < m.downloadBytes * 1.2;
  const verifying = !!progress && progress.totalBytes > 0 && progress.receivedBytes >= progress.totalBytes;

  const releaseKeySubtitle = diag?.releaseKeyConfigured
    ? diag.releaseKeyFingerprint
      ? `SHA-256 ${diag.releaseKeyFingerprint.slice(0, 16)}…`
      : t("model.releaseKeyConfiguredBody", "A release public key is embedded in native code.")
    : diag?.nativeDownloaderAvailable
      ? t("model.releaseKeyPlaceholderBody", "REPLACE_BEFORE_RELEASE placeholder. Embed the real Ed25519 release public key in native ManifestVerifier.swift and ManifestVerifier.kt, then host a signed manifest before weights can verify.")
      : t("model.releaseKeyUnknownBody", "Key status cannot be read until the native download module is available.");
  const releaseKeyBadge = diag?.releaseKeyConfigured
    ? t("model.keyConfigured", "Configured")
    : diag?.nativeDownloaderAvailable
      ? t("model.keyPlaceholder", "Placeholder")
      : t("model.unknown", "Unknown");

  const handleFailure = (err: unknown, modelId: string): boolean => {
    if (pausedRef.current && isCancelledError(err)) {
      setPaused(true);
      setActiveModelId(modelId);
      setNotice(t("model.pausedNotice", "Download paused. Verified chunks are kept so you can resume."));
      return true;
    }
    if (cancelledRef.current && isCancelledError(err)) {
      setNotice(t("model.cancelledNotice", "Download cancelled. Staged chunks are kept; resume later or remove the model to reclaim space."));
      return false;
    }
    setError(errorMessage(err, "Model download failed. Nothing was installed; you can retry or continue without AI."));
    return false;
  };

  const install = async () => {
    if (!m?.modelId) return;
    setError(null); setNotice(null);
    pausedRef.current = false; cancelledRef.current = false;
    setPaused(false);
    setActiveModelId(String(m.modelId));
    setProgress({ modelId: String(m.modelId), receivedBytes: 0, totalBytes: Number(m.downloadBytes) || 0 });
    setBusy("install");
    let keepPaused = false;
    try {
      const outcome = await downloadAndInstallModel({
        manifest: m as ModelManifest,
        wifiOnly,
        licenseAccepted,
        onProgress: (p) => setProgress(p),
      });
      app.set({ modelId: outcome.installed.modelId, engineState: "ready" as any });
      setNotice(t("model.installedNotice", "Model downloaded and verified on this device."));
      await queryClient.invalidateQueries({ queryKey: ["modelInstallations"] });
      router.push("/(onboarding)/local-only" as any);
    } catch (err) {
      keepPaused = handleFailure(err, String(m.modelId));
    } finally {
      setBusy(null);
      if (!keepPaused) { setProgress(null); setActiveModelId(null); setPaused(false); }
    }
  };

  const resumeActive = async () => {
    const modelId = activeModelId;
    if (!modelId) return;
    setError(null); setNotice(null);
    pausedRef.current = false; cancelledRef.current = false;
    setPaused(false);
    setBusy("install");
    let keepPaused = false;
    try {
      const outcome = await resumeModelDownload(modelId, {
        wifiOnly,
        onProgress: (p) => setProgress(p),
      });
      app.set({ modelId: outcome.installed.modelId, engineState: "ready" as any });
      await queryClient.invalidateQueries({ queryKey: ["modelInstallations"] });
      router.push("/(onboarding)/local-only" as any);
    } catch (err) {
      keepPaused = handleFailure(err, modelId);
    } finally {
      setBusy(null);
      if (!keepPaused) { setProgress(null); setActiveModelId(null); setPaused(false); }
    }
  };

  const pauseActive = async () => {
    const modelId = activeModelId;
    if (!modelId || controlling) return;
    setControlling(true); setError(null);
    pausedRef.current = true;
    try { await pauseModelDownload(modelId); }
    catch (err) {
      pausedRef.current = false;
      setError(errorMessage(err, "Could not pause the download. It may still be running."));
    }
    finally { setControlling(false); }
  };

  const cancelActive = async () => {
    const modelId = activeModelId;
    if (!modelId || controlling) return;
    setControlling(true); setError(null);
    pausedRef.current = false;
    cancelledRef.current = true;
    try { await cancelModelDownload(modelId); }
    catch (err) {
      cancelledRef.current = false;
      setError(errorMessage(err, "Could not cancel the download."));
    }
    finally { setControlling(false); }
  };

  const loadInstalled = async () => {
    if (!installed) return;
    setBusy("load"); setError(null); setNotice(null);
    try {
      const ok = typeof engine.ensureEngineLoaded === "function" ? await engine.ensureEngineLoaded(installed.modelId) : false;
      if (!ok) throw new Error("The model could not be loaded. Check memory and thermal state, then retry.");
      app.set({ modelId: installed.modelId, engineState: "ready" as any });
      setNotice(t("model.loadedNotice", "Model loaded and ready for on-device explanations."));
    } catch (err) {
      setError(errorMessage(err, "The model could not be loaded."));
    } finally { setBusy(null); }
  };

  const removeInstalled = () => {
    if (!installed) return;
    confirmAction(
      t("model.removeTitle", "Remove model?"),
      t("model.removeBody", "Weights are deleted from this device. Your records are not touched. AI explanations become unavailable until you download again."),
      t("common.delete", "Delete"),
      async () => {
        setBusy("remove"); setError(null); setNotice(null);
        try {
          await removeDownloadedModel(installed.modelId);
          await queryClient.invalidateQueries({ queryKey: ["modelInstallations"] });
          if (app.modelId === installed.modelId) app.set({ modelId: null, engineState: "absent" as any });
          setNotice(t("model.removedNotice", "Model removed. Records unchanged."));
        } catch (err) {
          setError(errorMessage(err, "The model could not be removed."));
        } finally { setBusy(null); }
      },
      true,
    );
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

      <Card padding="lg">
        <SectionHeader
          icon="shield"
          title={t("model.readinessTitle", "Download readiness")}
          subtitle={t("model.readinessSub", "Honest status of the pieces required before signed model weights can verify.")}
        />
        <ListItem
          icon="download"
          iconTone={diag?.nativeDownloaderAvailable ? "success" : "warning"}
          title={t("model.nativeDownloaderLabel", "Native downloader")}
          subtitle="MedoraModelDownload"
          right={
            <Badge
              label={diag?.nativeDownloaderAvailable ? t("model.ready", "Ready") : t("model.unavailable", "Unavailable")}
              tone={diag?.nativeDownloaderAvailable ? "success" : "danger"}
              icon={diag?.nativeDownloaderAvailable ? "check-circle" : "alert-circle"}
            />
          }
        />
        <ListItem
          icon="cpu"
          iconTone={available ? "success" : "warning"}
          title={t("model.runtimeLabel", "On-device runtime")}
          subtitle={`Medgemma · LiteRT-LM ${MODEL_RUNTIME_VERSION}`}
          right={
            <Badge
              label={available ? t("model.ready", "Ready") : t("model.unavailable", "Unavailable")}
              tone={available ? "success" : "warning"}
              icon={available ? "check-circle" : "cpu"}
            />
          }
        />
        <ListItem
          icon="key"
          iconTone={diag?.releaseKeyConfigured ? "success" : diag?.nativeDownloaderAvailable ? "warning" : "neutral"}
          title={t("model.releaseKeyLabel", "Release signing key (Ed25519)")}
          subtitle={releaseKeySubtitle}
          right={
            <Badge
              label={releaseKeyBadge}
              tone={diag?.releaseKeyConfigured ? "success" : diag?.nativeDownloaderAvailable ? "warning" : "neutral"}
              icon={diag?.releaseKeyConfigured ? "shield" : "key"}
            />
          }
        />
        <ListItem
          icon="globe"
          iconTone={diag?.apiBaseUrlConfigured ? "success" : "neutral"}
          title={t("model.manifestSourceLabel", "Manifest source")}
          subtitle={
            diag?.apiBaseUrlConfigured
              ? diag.apiBaseUrl ?? "EXPO_PUBLIC_API_URL"
              : t("model.manifestSourceNoneManager", "EXPO_PUBLIC_API_URL is not configured. Use the model manager's custom manifest URL option or continue without AI.")
          }
          right={
            <Badge
              label={diag?.apiBaseUrlConfigured ? t("model.apiConfigured", "API configured") : t("model.notConfigured", "Not configured")}
              tone={diag?.apiBaseUrlConfigured ? "success" : "neutral"}
              icon="globe"
            />
          }
        />
        {diag?.reason ? (
          <Banner
            tone={diag.nativeDownloaderAvailable ? "warning" : "danger"}
            icon={diag.nativeDownloaderAvailable ? "warning" : "alert-circle"}
            title={t("model.readinessBlockerTitle", "Download is blocked")}
            body={diag.reason}
          />
        ) : null}
      </Card>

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

      {installed ? (
        <Card padding="lg">
          <SectionHeader icon="database" title={t("model.installedTitle", "Installed models")} />
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {`${installed.modelId} · revision ${installed.revision} · ${formatBytes(installed.bytes)}`}
          </Text>
          <View style={{ flexDirection: "row", gap: spacing[100], flexWrap: "wrap" }}>
            <Button
              label={t("model.load", "Load model")}
              variant="secondary"
              icon="download"
              loading={busy === "load"}
              disabled={!!busy && busy !== "load"}
              onPress={loadInstalled}
            />
            <Button
              label={t("model.remove", "Remove model")}
              variant="danger"
              icon="trash"
              loading={busy === "remove"}
              disabled={!!busy && busy !== "remove"}
              onPress={removeInstalled}
            />
          </View>
        </Card>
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

          {activeModelId && busy === "install" && !paused ? (
            <Card padding="lg">
              <SectionHeader icon="download" title={t("model.downloading", "Downloading and verifying")} />
              <ProgressBar
                value={progress?.totalBytes ? progress.receivedBytes / progress.totalBytes : 0}
                label={progress ? `${formatBytes(progress.receivedBytes)} of ${formatBytes(progress.totalBytes)}` : undefined}
              />
              <Badge
                label={verifying ? t("model.verifyingState", "Verifying and installing") : t("model.downloadingState", "Downloading")}
                tone="accent"
                icon={verifying ? "shield" : "download"}
              />
              <View style={{ flexDirection: "row", gap: spacing[100], flexWrap: "wrap" }}>
                <Button
                  label={t("model.pause", "Pause")}
                  variant="secondary"
                  icon="clock"
                  loading={controlling}
                  onPress={pauseActive}
                />
                <Button
                  label={t("model.cancel", "Cancel")}
                  variant="ghost"
                  icon="close"
                  disabled={controlling}
                  onPress={cancelActive}
                />
              </View>
            </Card>
          ) : null}

          {paused && activeModelId ? (
            <Card padding="lg">
              <SectionHeader icon="clock" title={t("engine.suspended", "Model paused.")} />
              <ProgressBar
                value={progress?.totalBytes ? progress.receivedBytes / progress.totalBytes : 0}
                label={progress ? `${formatBytes(progress.receivedBytes)} of ${formatBytes(progress.totalBytes)}` : undefined}
              />
              <Badge
                label={t("model.pausedBadge", "Paused — verified chunks kept")}
                tone="warning"
                icon="clock"
              />
              <View style={{ flexDirection: "row", gap: spacing[100], flexWrap: "wrap" }}>
                <Button
                  label={t("model.resume", "Resume")}
                  icon="download"
                  loading={busy === "install"}
                  onPress={resumeActive}
                />
                <Button
                  label={t("model.cancel", "Cancel")}
                  variant="ghost"
                  icon="close"
                  disabled={busy === "install" || controlling}
                  onPress={cancelActive}
                />
              </View>
            </Card>
          ) : null}

          {notice ? <Banner tone="info" icon="info" title={notice} /> : null}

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
            loading={busy === "install" && !paused}
            disabled={
              !licenseAccepted ||
              unsupported ||
              notEnoughStorage ||
              !!m.revoked ||
              downloadBlocked ||
              activeModelId !== null ||
              (!!busy && busy !== "install")
            }
            onPress={install}
          />
        </>
      ) : null}
    </Screen>
  );
}
