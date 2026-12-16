import React, { useRef, useState } from "react";
import { Text, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge,
  Button,
  Card,
  HeroHeader,
  InlineAlert,
  ListItem,
  ProgressBar,
  Screen,
  SectionHeader,
  TextField,
  ToggleRow,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useApp, useEngineStatus, useModelInstallations } from "../../src/features/hooks";
import { confirmAction } from "../../src/features/common";
import { engineStateLabel, errorMessage, formatBytes, formatDate } from "../../src/features/format";
import { api } from "../../src/api/client";
import * as engineModule from "../../src/ai/engine";
import {
  MODEL_RUNTIME_VERSION,
  cancelModelDownload,
  downloadAndInstallModel,
  fetchManifestFromUrl,
  getDownloaderDiagnostics,
  pauseModelDownload,
  removeDownloadedModel,
  resumeModelDownload,
  type ModelDownloadProgress,
  type ModelManifest,
} from "../../src/ai/modelDownload";

const engine: any = engineModule as any;

function isCancelledError(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === "cancelled";
}

const numeric = { fontVariant: ["tabular-nums"] as const };

export default function ModelManager() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const queryClient = useQueryClient();
  const { state, available, capabilities } = useEngineStatus();
  const installations = useModelInstallations();
  const [wifiOnly, setWifiOnly] = useState(true);
  const [licenseAccepted, setLicenseAccepted] = useState(false);
  const [licensePrompt, setLicensePrompt] = useState(false);
  const [manifestMissing, setManifestMissing] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [controlling, setControlling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeModelId, setActiveModelId] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState<ModelDownloadProgress | null>(null);
  const pausedRef = useRef(false);
  const cancelledRef = useRef(false);
  const [customUrl, setCustomUrl] = useState("");
  const [customManifest, setCustomManifest] = useState<ModelManifest | null>(null);
  const [customError, setCustomError] = useState<string | null>(null);
  const [fetchingCustom, setFetchingCustom] = useState(false);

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
  const m: any = manifest.data;
  const installedList = (installations.data ?? []) as any[];
  const activeManifest: ModelManifest | null = customManifest ?? (m as ModelManifest) ?? null;
  const targetId = activeManifest?.modelId ?? installedList[0]?.modelId ?? null;
  const primaryInstall = targetId ? installedList.find((i) => i.modelId === targetId) ?? installedList[0] : installedList[0];
  const readyOnDevice = !!primaryInstall && available && (state === "ready" || state === "running");
  const verifying = !!progress && progress.totalBytes > 0 && progress.receivedBytes >= progress.totalBytes;
  const downloading = !!activeModelId && busy === "install" && !paused;

  const releaseKeyBadge = diag?.releaseKeyConfigured
    ? t("model.keyConfigured", "Configured")
    : diag?.nativeDownloaderAvailable
      ? t("model.keyPlaceholder", "Placeholder")
      : t("model.unknown", "Unknown");

  const releaseKeySubtitle = diag?.releaseKeyConfigured
    ? diag.releaseKeyFingerprint
      ? `SHA-256 ${diag.releaseKeyFingerprint.slice(0, 16)}…`
      : t("model.releaseKeyConfiguredBody", "A release public key is embedded in native code.")
    : diag?.nativeDownloaderAvailable
      ? t(
          "model.releaseKeyPlaceholderBody",
          "REPLACE_BEFORE_RELEASE placeholder. Embed the real Ed25519 release public key in native ManifestVerifier.swift and ManifestVerifier.kt, then host a signed manifest before weights can verify.",
        )
      : t("model.releaseKeyUnknownBody", "Key status cannot be read until the native download module is available.");

  const refreshInstallations = async () => {
    await queryClient.invalidateQueries({ queryKey: ["modelInstallations"] });
    if (typeof diagnostics.refetch === "function") void diagnostics.refetch();
  };

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      await fn();
      await refreshInstallations();
    } catch (err) {
      setError(errorMessage(err, "Model operation failed."));
    } finally {
      setBusy(null);
    }
  };

  /** Load the installed model so the user can use it without a second tap. */
  const activateModel = async (modelId: string): Promise<boolean> => {
    let loaded = false;
    try {
      loaded = typeof engine.ensureEngineLoaded === "function" ? await engine.ensureEngineLoaded(modelId) : false;
    } catch {
      loaded = false;
    }
    if (loaded) app.set({ modelId, engineState: "ready" as any });
    return loaded;
  };

  const handleDownloadFailure = (err: unknown, modelId: string): boolean => {
    if (pausedRef.current && isCancelledError(err)) {
      setPaused(true);
      setActiveModelId(modelId);
      setNotice(t("model.pausedNotice", "Download paused. Verified chunks are kept so you can resume."));
      return true;
    }
    if (cancelledRef.current && isCancelledError(err)) {
      setNotice(t("model.cancelledNotice", "Download cancelled. Staged chunks are kept."));
      return false;
    }
    setError(errorMessage(err, "Model download did not finish. Nothing was installed."));
    return false;
  };

  const finishInstall = async (modelId: string, outcome: { installed: { modelId: string } }) => {
    const installedId = outcome?.installed?.modelId ?? modelId;
    const loaded = await activateModel(installedId);
    if (!loaded) app.set({ modelId: installedId, engineState: state === "unsupported" ? ("unsupported" as any) : ("absent" as any) });
    setNotice(
      loaded
        ? t("model.installedAndReadyNotice", "MedGemma is downloaded, verified and ready on this device.")
        : t("model.installedNoticePlain", "MedGemma is downloaded and verified. Tap Activate MedGemma to load it."),
    );
  };

  const runDownload = async (manifestData: ModelManifest, accepted: boolean) => {
    setError(null);
    setNotice(null);
    pausedRef.current = false;
    cancelledRef.current = false;
    setPaused(false);
    setActiveModelId(manifestData.modelId);
    setProgress({ modelId: manifestData.modelId, receivedBytes: 0, totalBytes: manifestData.downloadBytes });
    setBusy("install");
    let keepPaused = false;
    try {
      const outcome = await downloadAndInstallModel({
        manifest: manifestData,
        wifiOnly,
        licenseAccepted: accepted,
        onProgress: (p) => setProgress(p),
      });
      await finishInstall(manifestData.modelId, outcome);
      await refreshInstallations();
    } catch (err) {
      keepPaused = handleDownloadFailure(err, manifestData.modelId);
    } finally {
      setBusy(null);
      if (!keepPaused) {
        setProgress(null);
        setActiveModelId(null);
        setPaused(false);
      }
    }
  };

  const resumeActive = async () => {
    const modelId = activeModelId;
    if (!modelId) return;
    setError(null);
    setNotice(null);
    pausedRef.current = false;
    cancelledRef.current = false;
    setPaused(false);
    setBusy("install");
    let keepPaused = false;
    try {
      const outcome = await resumeModelDownload(modelId, {
        wifiOnly,
        onProgress: (p) => setProgress(p),
      });
      await finishInstall(modelId, outcome);
      await refreshInstallations();
    } catch (err) {
      keepPaused = handleDownloadFailure(err, modelId);
    } finally {
      setBusy(null);
      if (!keepPaused) {
        setProgress(null);
        setActiveModelId(null);
        setPaused(false);
      }
    }
  };

  const pauseActive = async () => {
    const modelId = activeModelId;
    if (!modelId || controlling) return;
    setControlling(true);
    setError(null);
    pausedRef.current = true;
    try {
      await pauseModelDownload(modelId);
    } catch (err) {
      pausedRef.current = false;
      setError(errorMessage(err, "Could not pause the download. It may still be running."));
    } finally {
      setControlling(false);
    }
  };

  const cancelActive = async () => {
    const modelId = activeModelId;
    if (!modelId || controlling) return;
    setControlling(true);
    setError(null);
    pausedRef.current = false;
    cancelledRef.current = true;
    try {
      await cancelModelDownload(modelId);
    } catch (err) {
      cancelledRef.current = false;
      setError(errorMessage(err, "Could not cancel the download."));
    } finally {
      setControlling(false);
    }
  };

  const startPrimaryDownload = async () => {
    setError(null);
    setNotice(null);
    setManifestMissing(false);
    if (!licenseAccepted) {
      setLicensePrompt(true);
      return;
    }
    setLicensePrompt(false);
    let manifestData: ModelManifest | null = activeManifest;
    if (!manifestData) {
      const refetched = await manifest.refetch();
      manifestData = (refetched.data as ModelManifest | undefined) ?? null;
    }
    if (!manifestData) {
      setManifestMissing(true);
      setAdvancedOpen(true);
      return;
    }
    if (manifestData.revoked) {
      setError(t("model.revoked", "This model revision is revoked"));
      return;
    }
    await runDownload(manifestData, true);
  };

  const fetchCustomManifest = async () => {
    setCustomError(null);
    setFetchingCustom(true);
    setManifestMissing(false);
    try {
      const fetched = await fetchManifestFromUrl(customUrl);
      setCustomManifest(fetched);
      setLicenseAccepted(false);
      setLicensePrompt(false);
    } catch (err) {
      setCustomManifest(null);
      setCustomError(errorMessage(err, "The manifest could not be fetched or failed validation."));
    } finally {
      setFetchingCustom(false);
    }
  };

  const load = (modelId: string) =>
    run(`load-${modelId}`, async () => {
      const ok = await activateModel(modelId);
      if (!ok) throw new Error("The model could not be loaded. Check memory and thermal state, then retry.");
      setNotice(t("model.loadedNotice", "Model loaded and ready for on-device explanations."));
    });

  const remove = (modelId: string) =>
    confirmAction(
      t("model.removeTitle", "Remove model?"),
      t("model.removeBody", "Weights are deleted from this device. Your records are not touched. AI explanations become unavailable until you download again."),
      t("common.delete", "Delete"),
      () =>
        run(`remove-${modelId}`, async () => {
          await removeDownloadedModel(modelId);
          if (app.modelId === modelId) app.set({ modelId: null, engineState: "absent" as any });
          setNotice(t("model.removedNotice", "Model removed. Records unchanged."));
        }),
      true,
    );

  const sizeLabel = activeManifest ? formatBytes(activeManifest.downloadBytes) : "~4.7 GB";
  const extraInstallations = installedList.filter((i) => i.modelId !== primaryInstall?.modelId);

  const footer = downloading ? (
    <View style={{ flexDirection: "row", gap: spacing[100] }}>
      <Button
        label={t("model.pause", "Pause")}
        variant="secondary"
        icon="clock"
        loading={controlling}
        onPress={pauseActive}
        style={{ flex: 1 }}
      />
      <Button
        label={t("model.cancel", "Cancel")}
        variant="ghost"
        icon="close"
        disabled={controlling}
        onPress={cancelActive}
        style={{ flex: 1 }}
      />
    </View>
  ) : paused && activeModelId ? (
    <View style={{ flexDirection: "row", gap: spacing[100] }}>
      <Button
        label={t("model.resumeDownload", "Resume download")}
        icon="download"
        loading={busy === "install"}
        onPress={resumeActive}
        style={{ flex: 1 }}
      />
      <Button
        label={t("model.cancel", "Cancel")}
        variant="ghost"
        icon="close"
        disabled={busy === "install" || controlling}
        onPress={cancelActive}
        style={{ flex: 1 }}
      />
    </View>
  ) : primaryInstall ? (
    readyOnDevice ? undefined : (
      <Button
        label={t("model.activate", "Activate MedGemma")}
        icon="cpu"
        loading={busy === `load-${primaryInstall.modelId}`}
        onPress={() => load(String(primaryInstall.modelId))}
      />
    )
  ) : (
    <Button
      label={t("model.downloadMedgemma", "Download MedGemma")}
      icon="download"
      loading={manifest.isFetching}
      onPress={startPrimaryDownload}
    />
  );

  return (
    <Screen footer={footer}>
      <HeroHeader
        icon="cpu"
        tone={readyOnDevice ? "success" : "accent"}
        eyebrow={t("model.state", "Engine state")}
        title={t("shared.modelManager", "Model manager")}
        subtitle={t("model.managerSub", "Weights live in private app storage, excluded from backups. Removing the model never deletes records.")}
        badge={engineStateLabel(state)}
        badgeTone={readyOnDevice ? "success" : "warning"}
        meta={
          capabilities
            ? [
                { label: t("capability.platform", "Platform"), value: String(capabilities.platform) },
                { label: t("capability.ram", "Memory"), value: formatBytes(capabilities.totalRamBytes) },
                { label: t("capability.storage", "Free storage"), value: formatBytes(capabilities.freeStorageBytes) },
                { label: t("capability.profile", "Profile"), value: String(capabilities.certifiedProfile) },
              ]
            : [t("capability.unknownBody", "Device capabilities could not be reported in this build.")]
        }
      />

      {notice ? <InlineAlert tone="success" body={notice} /> : null}
      {error ? <InlineAlert tone="danger" body={error} /> : null}

      {downloading ? (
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
        </Card>
      ) : null}

      {paused && activeModelId ? (
        <Card padding="lg">
          <SectionHeader icon="clock" title={t("engine.suspended", "Model paused.")} />
          <ProgressBar
            value={progress?.totalBytes ? progress.receivedBytes / progress.totalBytes : 0}
            label={progress ? `${formatBytes(progress.receivedBytes)} of ${formatBytes(progress.totalBytes)}` : undefined}
          />
          <Badge label={t("model.pausedBadge", "Paused, verified chunks kept")} tone="warning" icon="clock" />
        </Card>
      ) : null}

      <Card padding="lg">
        <SectionHeader
          icon="cpu"
          title={t("model.overviewTitle", "MedGemma 2 E4B")}
          subtitle={t("model.overviewSub", "Runs completely offline on this device")}
        />
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[100], flexWrap: "wrap" }}>
          <Badge label={sizeLabel} tone="neutral" icon="database" />
          {readyOnDevice ? (
            <Badge label={t("model.readyOnDevice", "Ready on this device")} tone="success" icon="check-circle" />
          ) : primaryInstall ? (
            <Badge label={t("model.installedBadge", "Installed")} tone="neutral" icon="database" />
          ) : null}
        </View>
        <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular, ...numeric }}>
          {t("model.storageNote", "Private storage, excluded from backups")}
        </Text>

        <ToggleRow
          icon="wifi-off"
          title={t("model.wifiOnly", "Download on Wi-Fi only")}
          subtitle={t("model.wifiOnlySub", "Recommended for a multi-gigabyte download.")}
          value={wifiOnly}
          onValueChange={setWifiOnly}
        />
        <ToggleRow
          icon="shield"
          title={t("model.acceptLicenseTerms", "Accept model license terms")}
          subtitle={t("model.acceptLicenseSub", "Required before downloading starts.")}
          value={licenseAccepted}
          onValueChange={(next) => {
            setLicenseAccepted(next);
            if (next) setLicensePrompt(false);
          }}
        />

        {licensePrompt && !licenseAccepted ? (
          <InlineAlert
            tone="warning"
            body={t("model.acceptLicensePrompt", "Accept the model license terms above to start downloading.")}
          />
        ) : null}

        {manifestMissing ? (
          <InlineAlert
            tone="warning"
            title={t("model.noReleaseTitle", "No signed model release connected yet")}
            body={t(
              "model.noReleaseBody",
              "Medora could not find a signed model release to download. Open Advanced & developer details below to paste a custom signed manifest URL, or continue without AI.",
            )}
          />
        ) : null}

        {activeManifest?.revoked ? (
          <Badge label={t("model.revoked", "This model revision is revoked")} tone="danger" icon="alert-circle" />
        ) : null}

        {primaryInstall ? (
          <Button
            label={t("model.remove", "Remove model")}
            variant="secondary"
            icon="trash"
            loading={busy === `remove-${primaryInstall.modelId}`}
            onPress={() => remove(String(primaryInstall.modelId))}
          />
        ) : null}
      </Card>

      {extraInstallations.length > 0 ? (
        <>
          <SectionHeader title={t("model.installedTitle", "Installed models")} icon="database" />
          {extraInstallations.map((inst: any) => (
            <Card key={inst.modelId} padding="lg">
              <ListItem
                icon="database"
                iconTone={app.modelId === inst.modelId && available ? "success" : "neutral"}
                title={String(inst.modelId)}
                subtitle={`Revision ${inst.revision} · ${formatBytes(inst.bytes)} · ${formatDate(inst.installedAt)}`}
                meta={`SHA-256 ${String(inst.sha256 ?? "").slice(0, 16)}… · ${engineStateLabel(inst.state)}`}
                selectableMeta
                right={
                  <Badge
                    label={app.modelId === inst.modelId && available ? t("common.active", "Active") : engineStateLabel(inst.state)}
                    tone={app.modelId === inst.modelId && available ? "success" : "neutral"}
                    icon={app.modelId === inst.modelId && available ? "check-circle" : "cpu"}
                  />
                }
              />
              <View style={{ flexDirection: "row", gap: spacing[100], flexWrap: "wrap" }}>
                <Button
                  label={t("model.load", "Activate")}
                  variant="secondary"
                  size="sm"
                  icon="cpu"
                  loading={busy === `load-${inst.modelId}`}
                  onPress={() => load(String(inst.modelId))}
                />
                <Button
                  label={t("model.remove", "Remove model")}
                  variant="danger"
                  size="sm"
                  icon="trash"
                  loading={busy === `remove-${inst.modelId}`}
                  onPress={() => remove(String(inst.modelId))}
                />
              </View>
            </Card>
          ))}
        </>
      ) : null}

      <ListItem
        icon="settings"
        iconTone="neutral"
        title={t("model.advancedTitle", "Advanced & developer details")}
        subtitle={
          advancedOpen
            ? t("model.advancedHide", "Tap to hide downloader, runtime, signing key and manifest source.")
            : t("model.advancedShow", "Downloader, runtime, signing key and manifest source.")
        }
        onPress={() => setAdvancedOpen((v) => !v)}
      />

      {advancedOpen ? (
        <Card padding="lg">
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
                : t("model.manifestSourceNone", "No manifest source is configured in this build.")
            }
            right={
              <Badge
                label={
                  diag?.apiBaseUrlConfigured
                    ? t("model.apiConfigured", "API configured")
                    : t("model.notConfigured", "Not configured")
                }
                tone={diag?.apiBaseUrlConfigured ? "success" : "neutral"}
                icon="globe"
              />
            }
          />
          {diag?.reason ? (
            <InlineAlert
              tone={diag.nativeDownloaderAvailable ? "warning" : "danger"}
              title={t("model.readinessBlockerTitle", "Download is blocked")}
              body={diag.reason}
            />
          ) : null}

          <SectionHeader
            icon="globe"
            title={t("model.customManifestTitle", "Custom signed manifest URL")}
            subtitle={t("model.customManifestSub", "Paste a hosted signed manifest JSON URL. HTTPS is required (localhost HTTP is allowed only in development builds).")}
          />
          <TextField
            label={t("model.customManifestUrl", "Manifest URL")}
            value={customUrl}
            onChangeText={setCustomUrl}
            placeholder="https://"
            autoCapitalize="none"
            icon="globe"
            helper={t("model.customManifestHelper", "No PHI or credentials. The manifest is signature-verified in native before any download starts.")}
          />
          <Button
            label={t("model.fetchManifest", "Fetch manifest")}
            variant="secondary"
            icon="refresh"
            loading={fetchingCustom}
            disabled={!customUrl.trim()}
            onPress={fetchCustomManifest}
          />
          {customError ? <InlineAlert tone="danger" body={customError} /> : null}
          {customManifest ? (
            <>
              <ListItem
                icon="shield"
                iconTone="success"
                title={customManifest.modelId}
                subtitle={`Revision ${customManifest.revision} · ${formatBytes(customManifest.downloadBytes)}`}
              />
              <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
                {customManifest.licenseNotice}
              </Text>
              {customManifest.revoked ? (
                <Badge label={t("model.revoked", "This model revision is revoked")} tone="danger" icon="alert-circle" />
              ) : null}
            </>
          ) : null}
        </Card>
      ) : null}
    </Screen>
  );
}
