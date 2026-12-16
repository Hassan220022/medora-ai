import React, { useRef, useState } from "react";
import { Text, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Button, Card, EmptyState, HeroHeader, InlineAlert, ListItem, ProgressBar, Screen,
  SectionHeader, TextField, ToggleRow,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useApp, useEngineStatus, useModelInstallations } from "../../src/features/hooks";
import { confirmAction, EngineBanner, LoadingRows } from "../../src/features/common";
import { engineStateLabel, errorMessage, formatBytes, formatDate, isOfflineError } from "../../src/features/format";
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

export default function ModelManager() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const queryClient = useQueryClient();
  const { state, available, capabilities } = useEngineStatus();
  const installations = useModelInstallations();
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
  const [customUrl, setCustomUrl] = useState("");
  const [customManifest, setCustomManifest] = useState<ModelManifest | null>(null);
  const [customLicenseAccepted, setCustomLicenseAccepted] = useState(false);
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
  const downloadBlocked = !!diag && (!diag.nativeDownloaderAvailable || !diag.releaseKeyConfigured);
  const m: any = manifest.data;
  const installedIds = new Set((installations.data ?? []).map((i: any) => i.modelId));
  const isDev = typeof __DEV__ !== "undefined" && __DEV__;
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

  const refreshInstallations = async () => {
    await queryClient.invalidateQueries({ queryKey: ["modelInstallations"] });
    if (typeof diagnostics.refetch === "function") void diagnostics.refetch();
  };

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label); setError(null); setNotice(null);
    try { await fn(); await refreshInstallations(); }
    catch (err) { setError(errorMessage(err, "Model operation failed.")); }
    finally { setBusy(null); }
  };

  const handleDownloadFailure = (err: unknown, modelId: string): boolean => {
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
    setError(errorMessage(err, "Model download did not finish. Nothing was installed."));
    return false;
  };

  const runDownload = async (manifestData: ModelManifest, accepted: boolean) => {
    setError(null); setNotice(null);
    pausedRef.current = false; cancelledRef.current = false;
    setPaused(false);
    setActiveModelId(manifestData.modelId);
    setProgress({ modelId: manifestData.modelId, receivedBytes: 0, totalBytes: manifestData.downloadBytes });
    setBusy("install");
    let keepPaused = false;
    try {
      const outcome = await downloadAndInstallModel({
        manifest: manifestData,
        wifiOnly: true,
        licenseAccepted: accepted,
        onProgress: (p) => setProgress(p),
      });
      app.set({ modelId: outcome.installed.modelId, engineState: "ready" as any });
      setNotice(t("model.installedNotice", "Model downloaded and verified on this device."));
      await refreshInstallations();
    } catch (err) {
      keepPaused = handleDownloadFailure(err, manifestData.modelId);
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
        wifiOnly: true,
        onProgress: (p) => setProgress(p),
      });
      app.set({ modelId: outcome.installed.modelId, engineState: "ready" as any });
      setNotice(t("model.installedNotice", "Model downloaded and verified on this device."));
      await refreshInstallations();
    } catch (err) {
      keepPaused = handleDownloadFailure(err, modelId);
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

  const fetchCustomManifest = async () => {
    setCustomError(null); setFetchingCustom(true);
    try {
      const fetched = await fetchManifestFromUrl(customUrl);
      setCustomManifest(fetched);
      setCustomLicenseAccepted(false);
    } catch (err) {
      setCustomManifest(null);
      setCustomError(errorMessage(err, "The manifest could not be fetched or failed validation."));
    } finally { setFetchingCustom(false); }
  };

  const load = (modelId: string) => run(`load-${modelId}`, async () => {
    const ok = typeof engine.ensureEngineLoaded === "function" ? await engine.ensureEngineLoaded(modelId) : false;
    if (!ok) throw new Error("The model could not be loaded. Check memory and thermal state, then retry.");
    app.set({ modelId, engineState: "ready" as any });
    setNotice(t("model.loadedNotice", "Model loaded and ready for on-device explanations."));
  });

  const remove = (modelId: string) => confirmAction(
    t("model.removeTitle", "Remove model?"),
    t("model.removeBody", "Weights are deleted from this device. Your records are not touched. AI explanations become unavailable until you download again."),
    t("common.delete", "Delete"),
    () => run(`remove-${modelId}`, async () => {
      await removeDownloadedModel(modelId);
      if (app.modelId === modelId) app.set({ modelId: null, engineState: "absent" as any });
      setNotice(t("model.removedNotice", "Model removed. Records unchanged."));
    }), true);

  const showCustomCard = isDev || manifest.isError || !m;

  return (
    <Screen>
      <HeroHeader
        icon="cpu"
        tone={available ? "success" : "warning"}
        eyebrow={t("model.state", "Engine state")}
        title={t("shared.modelManager", "Model manager")}
        subtitle={t("model.managerSub", "Weights live in private app storage, excluded from backups. Removing the model never deletes records.")}
        badge={engineStateLabel(state)}
        badgeTone={available ? "success" : "warning"}
        meta={capabilities ? [
          { label: t("capability.platform", "Platform"), value: String(capabilities.platform) },
          { label: t("capability.ram", "Memory"), value: formatBytes(capabilities.totalRamBytes) },
          { label: t("capability.storage", "Free storage"), value: formatBytes(capabilities.freeStorageBytes) },
          { label: t("capability.profile", "Profile"), value: String(capabilities.certifiedProfile) },
        ] : [t("capability.unknownBody", "Device capabilities could not be reported in this build.")]}
      />

      <EngineBanner compact hideAction />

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
              : t("model.manifestSourceNone", "EXPO_PUBLIC_API_URL is not configured. Fetch a custom signed manifest URL below or continue without AI.")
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
          <InlineAlert
            tone={diag.nativeDownloaderAvailable ? "warning" : "danger"}
            title={t("model.readinessBlockerTitle", "Download is blocked")}
            body={diag.reason}
          />
        ) : null}
      </Card>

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
            label={t("model.pausedBadge", "Paused, verified chunks kept")}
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

      {notice ? <Badge label={notice} tone="success" icon="check-circle" /> : null}
      {error ? <InlineAlert tone="danger" body={error} /> : null}

      <SectionHeader title={t("model.installedTitle", "Installed models")} icon="database"
        count={(installations.data ?? []).length || undefined} />
      {installations.isLoading ? <LoadingRows rows={2} />
        : (installations.data ?? []).length === 0 ? (
          <EmptyState
            icon="cpu"
            title={t("model.noneInstalled", "No model installed")}
            body={t("model.noneInstalledBody", "AI explanations show an honest unavailable state until a model is downloaded and verified. Records work without it.")}
          />
        ) : (installations.data ?? []).map((inst: any) => {
          const active = app.modelId === inst.modelId && available;
          const sha = String(inst.sha256 ?? "");
          return (
            <Card key={inst.modelId} padding="lg">
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: spacing[100] }}>
                <View style={{ flex: 1, minWidth: 0, gap: spacing[25] }}>
                  <Text selectable style={{ ...textStyles.title2, color: theme.text, fontFamily: fontFace.semibold }}>
                    {inst.modelId}
                  </Text>
                  <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
                    {`Revision ${inst.revision} · ${formatBytes(inst.bytes)} · ${formatDate(inst.installedAt)}`}
                  </Text>
                  <Text selectable style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
                    {`SHA-256 ${sha.slice(0, 16)}… · ${engineStateLabel(inst.state)}`}
                  </Text>
                </View>
                <Badge
                  label={active ? t("common.active", "Active") : engineStateLabel(inst.state)}
                  tone={active ? "success" : "neutral"}
                  icon={active ? "check-circle" : "cpu"}
                />
              </View>
              <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap" }}>
                <Badge label={formatBytes(inst.bytes)} tone="neutral" icon="database" />
                {inst.quantization ? <Badge label={String(inst.quantization)} tone="neutral" icon="cpu" /> : null}
                <Badge label={`SHA-256 ${sha.slice(0, 8)}`} tone="neutral" icon="shield" />
              </View>
              <Button
                label={t("model.load", "Load model")}
                variant="secondary"
                icon="download"
                loading={busy === `load-${inst.modelId}`}
                onPress={() => load(inst.modelId)}
              />
              <Button
                label={t("model.remove", "Remove model")}
                variant="danger"
                icon="trash"
                loading={busy === `remove-${inst.modelId}`}
                onPress={() => remove(inst.modelId)}
              />
            </Card>
          );
        })}

      <SectionHeader title={t("model.availableTitle", "Available download")} icon="download" />
      {manifest.isLoading ? <LoadingRows rows={2} />
        : manifest.isError ? (
          <Card variant="warning" padding="lg">
            <Badge
              label={isOfflineError(manifest.error) ? t("common.offline", "Offline") : t("model.manifestError", "Manifest unavailable")}
              tone="warning"
              icon={isOfflineError(manifest.error) ? "wifi-off" : "warning"}
            />
            <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
              {t("model.manifestErrorBody", "The signed model manifest could not be fetched. Medora will not download weights without verifying the manifest, hashes and license.")}
            </Text>
            <Button label={t("common.retry", "Try again")} variant="secondary" icon="refresh" onPress={() => manifest.refetch()} />
          </Card>
        ) : m ? (
          <Card padding="lg">
            <ListItem
              icon="cpu"
              iconTone="accent"
              title={String(m.modelId)}
              subtitle={`Revision ${m.revision} · ${formatBytes(m.downloadBytes)}`}
              meta={(m.supportedFeatures ?? []).join(", ")}
              style={{ backgroundColor: theme.surfaceMuted }}
            />
            <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
              {m.licenseNotice}
            </Text>
            {m.revoked ? <Badge label={t("model.revoked", "This model revision is revoked")} tone="danger" icon="alert-circle" /> : null}
            <ToggleRow
              title={t("model.acceptLicense", "I accept the model license")}
              value={licenseAccepted}
              onValueChange={setLicenseAccepted}
              icon="shield"
            />
            <Button
              label={installedIds.has(m.modelId) ? t("model.reinstall", "Re-download and verify") : t("model.download", "Download model")}
              icon="download"
              loading={busy === "install"}
              disabled={!licenseAccepted || !!m.revoked || downloadBlocked || (busy === "install" && activeModelId === m.modelId)}
              onPress={() => runDownload(m as ModelManifest, licenseAccepted)}
            />
          </Card>
        ) : null}

      {showCustomCard ? (
        <Card padding="lg">
          <SectionHeader
            icon="globe"
            title={t("model.customManifestTitle", "Custom manifest URL")}
            subtitle={t("model.customManifestSub", "Paste a hosted signed manifest JSON URL to fetch and verify without redeploying the API. HTTPS is required (localhost HTTP is allowed only in development builds).")}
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
                meta={(customManifest.supportedFeatures ?? []).join(", ")}
                style={{ backgroundColor: theme.surfaceMuted }}
              />
              <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
                {customManifest.licenseNotice}
              </Text>
              {customManifest.revoked ? (
                <Badge label={t("model.revoked", "This model revision is revoked")} tone="danger" icon="alert-circle" />
              ) : null}
              <ToggleRow
                title={t("model.acceptLicense", "I accept the model license")}
                value={customLicenseAccepted}
                onValueChange={setCustomLicenseAccepted}
                icon="shield"
              />
              <Button
                label={installedIds.has(customManifest.modelId) ? t("model.reinstall", "Re-download and verify") : t("model.download", "Download model")}
                icon="download"
                loading={busy === "install" && activeModelId === customManifest.modelId}
                disabled={
                  !customLicenseAccepted ||
                  customManifest.revoked ||
                  downloadBlocked ||
                  (busy === "install" && activeModelId === customManifest.modelId)
                }
                onPress={() => runDownload(customManifest, customLicenseAccepted)}
              />
            </>
          ) : null}
        </Card>
      ) : null}
    </Screen>
  );
}
