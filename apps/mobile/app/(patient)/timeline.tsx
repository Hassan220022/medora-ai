import React, { useMemo } from "react";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { flagObservation } from "@medora/contracts";
import { Badge, EmptyState, ErrorState, ListRow, Screen } from "../../src/ui/components";
import { useDocuments, useEncounters, useMedications, useObservations, usePatientScope } from "../../src/features/hooks";
import { LoadingRows } from "../../src/features/common";
import { documentKindLabel, errorMessage, flagLabel, flagTone, formatDate } from "../../src/features/format";

interface Item { id: string; date: string; title: string; subtitle: string; route?: string; params?: Record<string, string>; badge?: { label: string; tone: any }; }

export default function Timeline() {
  const router = useRouter();
  const { t } = useTranslation();
  const { scopeId } = usePatientScope();
  const documents = useDocuments(scopeId);
  const observations = useObservations(scopeId);
  const encounters = useEncounters(scopeId);
  const medications = useMedications(scopeId);
  const loading = documents.isLoading || observations.isLoading || encounters.isLoading || medications.isLoading;
  const failed = documents.error ?? observations.error ?? encounters.error ?? medications.error;

  const items = useMemo<Item[]>(() => {
    const list: Item[] = [];
    for (const d of documents.data ?? []) list.push({
      id: `doc-${d.id}`, date: d.importedAt, title: d.title,
      subtitle: `${documentKindLabel(d.kind)} · ${t("timeline.document", "Document")}`,
      route: "/(patient)/document-preview", params: { id: d.id },
    });
    for (const o of (observations.data ?? []).filter((x: any) => x.validationState === "confirmed")) list.push({
      id: `obs-${o.id}`, date: o.observedAt ?? "", title: `${o.name}: ${o.value} ${o.unit}`,
      subtitle: t("timeline.labValue", "Confirmed lab value"), route: "/(patient)/lab-results", params: { name: o.name },
      badge: { label: flagLabel(flagObservation(o)), tone: flagTone(flagObservation(o)) },
    });
    for (const e of encounters.data ?? []) list.push({
      id: `enc-${e.id}`, date: e.startsAt ?? e.createdAt, title: e.title,
      subtitle: [e.kind, e.clinicianName, e.location, e.status].filter(Boolean).join(" · "),
      route: "/(shared)/appointments",
    });
    for (const m of medications.data ?? []) list.push({
      id: `med-${m.id}`, date: m.startedAt ?? "", title: m.name,
      subtitle: [m.strength, m.form, m.scheduleText].filter(Boolean).join(" · ") || t("timeline.medication", "Medication"),
      route: "/(patient)/medications",
    });
    return list.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }, [documents.data, observations.data, encounters.data, medications.data, t]);

  return (
    <Screen title={t("timeline.title", "Health timeline")}
      subtitle={t("timeline.subtitle", "Documents, confirmed values, visits and medications in one local timeline.")}>
      {loading ? <LoadingRows rows={4} />
        : failed ? <ErrorState body={errorMessage(failed)} onRetry={() => { documents.refetch(); observations.refetch(); }} />
        : items.length === 0 ? (
          <EmptyState title={t("timeline.emptyTitle", "Nothing here yet")}
            body={t("timeline.emptyBody", "Import a report or add a medication and your timeline builds itself on this device.")}
            actionLabel={t("home.scan", "Scan a report")} onAction={() => router.push("/(patient)/scanner" as any)} />
        ) : items.map((item) => (
          <ListRow key={item.id} title={item.title} subtitle={item.subtitle}
            meta={item.date ? formatDate(item.date) : undefined}
            onPress={item.route ? () => router.push({ pathname: item.route, params: item.params } as any) : undefined}
            right={item.badge ? <Badge label={item.badge.label} tone={item.badge.tone} /> : undefined} />
        ))}
    </Screen>
  );
}
