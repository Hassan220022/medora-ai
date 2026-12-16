import React, { useMemo } from "react";
import { View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { spacing } from "@medora/design-system";
import {
  Badge, EmptyState, ErrorState, ListItem, Screen, SectionHeader,
} from "../../src/ui/components";
import { repo, useConsent, usePatientScope } from "../../src/features/hooks";
import { LoadingRows } from "../../src/features/common";
import { errorMessage, formatDateTime, titleCase } from "../../src/features/format";

export default function ConsentHistory() {
  const { t } = useTranslation();
  const { scopeId, current } = usePatientScope();
  const consent = useConsent(scopeId);
  const audit = useQuery({
    queryKey: ["audit"],
    queryFn: async () => (await repo.listAudit(50)) ?? [],
  });
  const events = useMemo(() => [...(consent.data ?? [])]
    .sort((a: any, b: any) => String(b.createdAt).localeCompare(String(a.createdAt))),
  [consent.data]);

  return (
    <Screen
      title={t("permissions.consentHistory", "Consent history")}
      subtitle={`${current ? `${current.displayName} · ` : ""}${t("consent.subtitle", "Every consent granted or withdrawn on this device, newest first.")}`}
    >
      {consent.isError ? <ErrorState body={errorMessage(consent.error)} onRetry={() => consent.refetch()} />
        : consent.isLoading ? <LoadingRows rows={3} />
        : events.length === 0 ? (
          <EmptyState
            icon="checklist"
            title={t("consent.emptyTitle", "No consent events yet")}
            body={t("consent.emptyBody", "Privacy acceptance, local-only mode and sharing choices are recorded here as you make them.")}
          />
        ) : (
          <View style={{ gap: spacing[75] }}>
            {events.map((event: any) => (
              <ListItem
                key={event.id}
                icon={event.granted ? "check-circle" : "close"}
                iconTone={event.granted ? "success" : "warning"}
                title={titleCase(event.kind)}
                subtitle={event.detail ?? (event.granted ? t("consent.granted", "Granted") : t("consent.withdrawn", "Withdrawn"))}
                meta={formatDateTime(event.createdAt)}
                right={
                  <Badge
                    label={event.granted ? t("consent.granted", "Granted") : t("consent.withdrawn", "Withdrawn")}
                    tone={event.granted ? "success" : "warning"}
                    icon={event.granted ? "check-circle" : "close"}
                  />
                }
              />
            ))}
          </View>
        )}

      <SectionHeader
        title={t("consent.audit", "Local audit log")}
        subtitle={t("consent.auditSub", "Security-relevant actions on this device. No health content is logged.")}
        icon="clipboard"
      />
      {audit.isLoading ? <LoadingRows rows={2} />
        : (audit.data ?? []).length === 0 ? (
          <EmptyState
            icon="clipboard"
            title={t("consent.auditEmpty", "No audit events")}
            body={t("consent.auditEmptyBody", "Exports, approvals and privacy actions appear here.")}
          />
        ) : (
          <View style={{ gap: spacing[75] }}>
            {(audit.data ?? []).map((event: any) => (
              <ListItem
                key={event.id}
                icon="clipboard"
                iconTone="neutral"
                title={titleCase(event.action)}
                subtitle={[titleCase(event.actorRole), event.entity].filter(Boolean).join(" · ")}
                meta={`${formatDateTime(event.createdAt)}${event.id ? ` · ${String(event.id)}` : ""}`}
                selectableMeta
              />
            ))}
          </View>
        )}
    </Screen>
  );
}
