import React, { useState } from "react";
import { Text, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Button, Card, EmptyState, HeroHeader, InlineAlert, ListItem, ProgressBar, Screen,
  SectionHeader, ToggleRow,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { repo, useApp, useEngineStatus, useModelInstallations } from "../../src/features/hooks";
import { confirmAction, EngineBanner, LoadingRows } from "../../src/features/common";
import { engineStateLabel, errorMessage, formatBytes, formatDate, isOfflineError } from "../../src/features/format";
import { api } from "../../src/api/client";
import * as engineModule from "../../src/ai/engine";

const engine: any = engineModule as any;

export default function ModelManager() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const queryClient = useQueryClient();
  const { state, available, download, capabilities } = useEngineStatus();
  const installations = useModelInstallations();
  const [licenseAccepted, setLicenseAccepted] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const manifest = useQuery({
    queryKey: ["modelManifest"],
    queryFn: async () => (api as any).getModelManifest(),
    retry: false,
  });
  const m: any = manifest.data;
  const installedIds = new Set((installations.data ?? []).map((i: any) => i.modelId));

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label); setError(null); setNotice(null);
    try { await fn(); await queryClient.invalidateQueries({ queryKey: ["modelInstallations"] }); }
    catch (err) { setError(errorMessage(err, "Model operation failed.")); }
    finally { setBusy(null); }
  };

  const install = () => run("install", async () => {
    const native = typeof engine.getEngine === "function" ? engine.getEngine() : null;
    if (!native?.install) throw new Error("The native on-device engine is not available in this build, so weights cannot be downloaded here.");
    if (!m?.modelId) throw new Error("No verified model manifest is available.");
    await native.install(m.modelId);
    app.set({ modelId: m.modelId, engineState: "ready" as any });
    setNotice(t("model.installedNotice", "Model downloaded and verified on this device."));
  });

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
      const native = typeof engine.getEngine === "function" ? engine.getEngine() : null;
      if (native?.remove) await native.remove(modelId);
      await repo.deleteModelInstallation(modelId);
      if (app.modelId === modelId) app.set({ modelId: null, engineState: "absent" as any });
      setNotice(t("model.removedNotice", "Model removed. Records unchanged."));
    }), true);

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

      <EngineBanner compact />

      {download ? (
        <Card padding="lg">
          <ProgressBar
            value={download.totalBytes ? download.receivedBytes / download.totalBytes : 0}
            label={`${formatBytes(download.receivedBytes)} of ${formatBytes(download.totalBytes)}`}
          />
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
                <View style={{ flex: 1, gap: spacing[25] }}>
                  <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: fontFace.semibold }}>
                    {inst.modelId}
                  </Text>
                  <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
                    {`Revision ${inst.revision} · ${formatBytes(inst.bytes)} · ${formatDate(inst.installedAt)}`}
                  </Text>
                  <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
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
              disabled={!licenseAccepted || !!m.revoked}
              onPress={install}
            />
          </Card>
        ) : null}
    </Screen>
  );
}
