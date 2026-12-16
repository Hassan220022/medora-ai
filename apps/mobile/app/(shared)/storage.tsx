import React, { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Button, Card, ErrorState, InlineAlert, MetricRow, ProgressBar, Screen, SectionHeader,
} from "../../src/ui/components";
import { Icon } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useModelInstallations } from "../../src/features/hooks";
import { confirmAction, LoadingRows } from "../../src/features/common";
import { errorMessage, formatBytes } from "../../src/features/format";
import * as dbModule from "../../src/db/database";

const db: any = dbModule as any;

export default function Storage() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const queryClient = useQueryClient();
  const installations = useModelInstallations();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wiped, setWiped] = useState(false);

  const stats = useQuery({
    queryKey: ["storageStats"],
    queryFn: async () => (typeof db.getStorageStats === "function"
      ? db.getStorageStats()
      : { documents: 0, observations: 0, conversations: 0, dbAvailable: false }),
  });
  const modelBytes = (installations.data ?? []).reduce((sum: number, i: any) => sum + (i.bytes ?? 0), 0);
  const canStoreRealRecords = stats.data?.canStoreRealRecords === true;
  const vaultLabel = typeof stats.data?.label === "string" ? stats.data.label : null;
  // Utilization is only drawn when the service reports a real capacity.
  // No denominator is invented for the bar.
  const reportedQuota = (stats.data as any)?.quotaBytes;
  const quotaBytes = typeof reportedQuota === "number" && reportedQuota > 0 ? reportedQuota : null;

  const wipe = () => confirmAction(
    t("storage.wipeTitle", "Delete all local data?"),
    t("storage.wipeBody", "All records, documents, conversations and consent history in the local vault are permanently deleted from this device. Export first if you need a copy."),
    t("storage.wipe", "Delete everything"),
    () => confirmAction(
      t("storage.wipeConfirmTitle", "Are you absolutely sure?"),
      t("storage.wipeConfirmBody", "This cannot be undone and local-only data cannot be recovered."),
      t("storage.wipe", "Delete everything"),
      async () => {
        setBusy(true); setError(null);
        try {
          await db.deleteAllLocalData();
          setWiped(true);
          await queryClient.invalidateQueries();
        } catch (err) { setError(errorMessage(err, "Deletion failed. Some local data may remain — retry.")); }
        finally { setBusy(false); }
      }, true), true);

  return (
    <Screen
      title={t("shared.storage", "Storage")}
      subtitle={t("storage.subtitle", "Encrypted local vault (SQLCipher). Model weights are stored separately from records.")}
    >
      {stats.isLoading ? <LoadingRows rows={3} />
        : stats.isError ? <ErrorState body={errorMessage(stats.error)} onRetry={() => stats.refetch()} />
        : (
          <>
            <Card variant={canStoreRealRecords ? "default" : "warning"} padding="lg">
              <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75] }}>
                <Icon name={canStoreRealRecords ? "database" : "warning"} size={20}
                  color={canStoreRealRecords ? theme.accent : theme.warning} />
                <Badge
                  label={canStoreRealRecords ? t("storage.vaultReady", "Encrypted vault available") : (vaultLabel ?? t("storage.vaultUnavailable", "Encrypted database unavailable in this build"))}
                  tone={canStoreRealRecords ? "success" : "warning"}
                  icon={canStoreRealRecords ? "lock" : "warning"}
                />
              </View>
              {!canStoreRealRecords ? (
                <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
                  {t("storage.vaultUnavailableBody", "Real records cannot be stored in this build: the native encrypted vault/SQLCipher database is unavailable, so only synthetic demo data is held in memory and lost on restart. Use a device build for real records.")}
                </Text>
              ) : null}
            </Card>

            <MetricRow
              items={[
                { label: t("tabs.records", "Documents"), value: stats.data?.documents ?? 0, icon: "document" },
                { label: t("storage.values", "Lab values"), value: stats.data?.observations ?? 0, icon: "lab" },
                { label: t("conversations.title", "Conversations"), value: stats.data?.conversations ?? 0, icon: "chat" },
              ]}
            />
            <MetricRow
              items={[{
                label: t("storage.modelWeights", "Model weights"),
                value: formatBytes(modelBytes),
                icon: "cpu",
                hint: t("storage.modelWeightsHint", "Stored separately from records"),
                onPress: () => router.push("/(shared)/model-manager" as any),
              }]}
            />
            {quotaBytes && modelBytes > 0 ? (
              <Card padding="lg">
                <ProgressBar
                  value={Math.min(1, modelBytes / quotaBytes)}
                  label={`${t("storage.modelWeights", "Model weights")} · ${formatBytes(modelBytes)} / ${formatBytes(quotaBytes)}`}
                />
              </Card>
            ) : null}
          </>
        )}

      <SectionHeader title={t("storage.cleanup", "Cleanup")} icon="refresh" />
      <Card padding="lg">
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
          {t("storage.cleanupBody", "Remove derived data or export a reviewed copy before deleting anything from this device.")}
        </Text>
        <Button
          label={t("storage.exportFirst", "Export before deleting")}
          variant="secondary"
          icon="export"
          onPress={() => router.push("/(shared)/export-delete" as any)}
        />
      </Card>
      {wiped ? <Badge label={t("storage.wiped", "Local data deleted")} tone="success" icon="check-circle" /> : null}
      {error ? <InlineAlert tone="danger" body={error} /> : null}

      <SectionHeader title={t("storage.danger", "Danger zone")} icon="warning" />
      <Card variant="danger" padding="lg">
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75] }}>
          <Icon name="trash" size={20} color={theme.danger} />
          <Text style={{ ...textStyles.title3, fontWeight: "600", color: theme.danger, fontFamily: fontFace.semibold, flex: 1 }}>
            {t("storage.wipe", "Delete all local data")}
          </Text>
        </View>
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
          {t("storage.dangerBody", "Deleting local data does not delete a connected account. Account deletion is separate, in Export or delete data.")}
        </Text>
        <Button label={t("storage.wipe", "Delete all local data")} variant="danger" icon="trash" loading={busy} onPress={wipe} />
      </Card>
    </Screen>
  );
}
