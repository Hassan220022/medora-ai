import React, { useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, EmptyState, ListRow, Screen, SectionTitle } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useApp } from "../../src/features/hooks";
import { confirmAction, LoadingRows } from "../../src/features/common";
import { errorMessage, formatDate, isOfflineError } from "../../src/features/format";
import { api } from "../../src/api/client";

export default function Sharing() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const consents = useQuery({
    queryKey: ["remoteConsents"],
    queryFn: async () => (api as any).listConsents(),
    enabled: !app.localOnly,
    retry: false,
  });
  const grants: any[] = Array.isArray(consents.data) ? consents.data : consents.data?.consents ?? [];

  const revoke = (grant: any) => confirmAction(
    t("sharing.revokeTitle", "Revoke sharing?"),
    t("sharing.revokeBody", "The recipient loses connected access going forward. Anything already exported cannot be recalled."),
    t("sharing.revoke", "Revoke"),
    async () => {
      setBusyId(grant.id); setError(null);
      try {
        await (api as any).revokeConsent(grant.id);
        setNotice(t("sharing.revoked", "Sharing revoked."));
        await queryClient.invalidateQueries({ queryKey: ["remoteConsents"] });
      } catch (err) {
        setError(isOfflineError(err)
          ? "You are offline. Revocation needs a connection and has not been applied on the service yet."
          : errorMessage(err, "Revocation failed."));
      } finally { setBusyId(null); }
    }, true);

  return (
    <Screen title={t("permissions.sharing", "Sharing")}
      subtitle={t("sharing.subtitle", "Sharing is consent-based, scoped and revocable. Nothing is shared silently.")}>
      {app.localOnly ? (
        <Card>
          <Badge label={t("localOnly.on", "Local-only on")} tone="success" />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
            {t("sharing.localOnlyBody", "Connected sharing is off in local-only mode. You can still export a reviewed summary yourself and share it through a channel you trust.")}
          </Text>
          <Button label={t("export.summaryExport", "Summary export")} variant="secondary"
            onPress={() => router.push("/(patient)/summary-export" as any)} />
        </Card>
      ) : (
        <>
          <SectionTitle title={t("sharing.grants", "Active sharing grants")} />
          {consents.isLoading ? <LoadingRows rows={2} />
            : consents.isError ? (
              <Card>
                <Badge label={isOfflineError(consents.error) ? t("common.offline", "Offline") : t("sharing.loadError", "Could not load grants")} tone="warning" />
                <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
                  {t("sharing.loadErrorBody", "Sharing grants live on the connected service and cannot be shown right now. Local records are unaffected.")}
                </Text>
                <Button label={t("common.retry", "Try again")} variant="secondary" onPress={() => consents.refetch()} />
              </Card>
            ) : grants.length === 0 ? (
              <EmptyState title={t("sharing.none", "Nothing is shared")}
                body={t("sharing.noneBody", "No consent grants exist for this account. Connected sharing arrives after governance approval; until then, use reviewed export.")} />
            ) : grants.map((grant: any) => (
              <ListRow key={grant.id}
                title={`${t("sharing.sharedWith", "Shared with")} ${grant.granteeId ?? t("sharing.recipient", "recipient")}`}
                subtitle={(grant.scope ?? []).join(", ")}
                meta={[grant.createdAt ? formatDate(grant.createdAt) : null,
                  grant.expiresAt ? `${t("doctor.expires", "Expires")} ${formatDate(grant.expiresAt)}` : null,
                  grant.revokedAt ? t("sharing.revoked", "Sharing revoked.") : null].filter(Boolean).join(" · ")}
                right={!grant.revokedAt
                  ? <Button label={t("sharing.revoke", "Revoke")} variant="danger" loading={busyId === grant.id} onPress={() => revoke(grant)} />
                  : <Badge label={t("doctor.archived", "Revoked")} tone="neutral" />} />
            ))}
        </>
      )}
      {notice ? <Badge label={notice} tone="success" /> : null}
      {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
      <Card>
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
          {t("sharing.note", "Revoking consent stops future connected access. It cannot erase information already exported or viewed on another device.")}
        </Text>
      </Card>
      <Button label={t("permissions.consentHistory", "Consent history")} variant="secondary"
        onPress={() => router.push("/(shared)/consent-history" as any)} />
    </Screen>
  );
}
