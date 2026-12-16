import React, { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Button, Card, EmptyState, InlineAlert, ListItem, Screen, SectionHeader,
} from "../../src/ui/components";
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
    <Screen
      title={t("permissions.sharing", "Sharing")}
      subtitle={t("sharing.subtitle", "Sharing is consent-based, scoped and revocable. Nothing is shared silently.")}
    >
      {app.localOnly ? (
        <Card variant="accent" padding="lg">
          <Badge label={t("localOnly.on", "Local-only on")} tone="success" icon="wifi-off" />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
            {t("sharing.localOnlyBody", "Connected sharing is off in local-only mode. You can still export a reviewed summary yourself and share it through a channel you trust.")}
          </Text>
          <Button
            label={t("export.summaryExport", "Summary export")}
            variant="secondary"
            icon="export"
            onPress={() => router.push("/(patient)/summary-export" as any)}
          />
        </Card>
      ) : (
        <>
          <SectionHeader
            title={t("sharing.grants", "Active sharing grants")}
            icon="share"
            count={consents.isSuccess ? grants.length : undefined}
          />
          {consents.isLoading ? <LoadingRows rows={2} />
            : consents.isError ? (
              <Card variant="warning" padding="lg">
                <Badge
                  label={isOfflineError(consents.error) ? t("common.offline", "Offline") : t("sharing.loadError", "Could not load grants")}
                  tone="warning"
                  icon={isOfflineError(consents.error) ? "wifi-off" : "warning"}
                />
                <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
                  {t("sharing.loadErrorBody", "Sharing grants live on the connected service and cannot be shown right now. Local records are unaffected.")}
                </Text>
                <Button label={t("common.retry", "Try again")} variant="secondary" icon="refresh" onPress={() => consents.refetch()} />
              </Card>
            ) : grants.length === 0 ? (
              <EmptyState
                icon="share"
                title={t("sharing.none", "Nothing is shared")}
                body={t("sharing.noneBody", "No consent grants exist for this account. Connected sharing arrives after governance approval; until then, use reviewed export.")}
              />
            ) : (
              <View style={{ gap: spacing[75] }}>
                {grants.map((grant: any) => (
                  <ListItem
                    key={grant.id}
                    icon="share"
                    iconTone={grant.revokedAt ? "neutral" : "accent"}
                    title={`${t("sharing.sharedWith", "Shared with")} ${grant.granteeId ?? t("sharing.recipient", "recipient")}`}
                    subtitle={(grant.scope ?? []).join(", ")}
                    meta={[
                      grant.createdAt ? formatDate(grant.createdAt) : null,
                      grant.expiresAt ? `${t("doctor.expires", "Expires")} ${formatDate(grant.expiresAt)}` : null,
                      grant.revokedAt ? t("sharing.revoked", "Sharing revoked.") : null,
                    ].filter(Boolean).join(" · ")}
                    badge={grant.revokedAt ? t("doctor.archived", "Revoked") : t("sharing.active", "Active")}
                    badgeTone={grant.revokedAt ? "neutral" : "success"}
                    right={!grant.revokedAt
                      ? <Button label={t("sharing.revoke", "Revoke")} variant="danger" size="sm" icon="close"
                        loading={busyId === grant.id} onPress={() => revoke(grant)} />
                      : null}
                  />
                ))}
              </View>
            )}
        </>
      )}
      {notice ? <Badge label={notice} tone="success" icon="check-circle" /> : null}
      {error ? <InlineAlert tone="danger" body={error} /> : null}

      <Card variant="muted" padding="lg">
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
          {t("sharing.note", "Revoking consent stops future connected access. It cannot erase information already exported or viewed on another device.")}
        </Text>
      </Card>
      <Button
        label={t("permissions.consentHistory", "Consent history")}
        variant="secondary"
        icon="checklist"
        onPress={() => router.push("/(shared)/consent-history" as any)}
      />
    </Screen>
  );
}
