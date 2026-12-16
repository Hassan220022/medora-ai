import React, { useMemo, useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { flagObservation } from "@medora/contracts";
import { radius, spacing } from "@medora/design-system";
import {
  Badge, EmptyState, ErrorState, FilterChips, ListItem, MetricRow, Screen, SectionHeader,
} from "../../src/ui/components";
import type { IconName } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useDocuments, useEncounters, useMedications, useObservations, usePatientScope } from "../../src/features/hooks";
import { LoadingRows } from "../../src/features/common";
import { documentKindLabel, errorMessage, flagLabel, flagTone, formatDate } from "../../src/features/format";

type Category = "document" | "lab" | "visit" | "medication";

interface Item {
  id: string;
  date: string;
  category: Category;
  title: string;
  subtitle: string;
  route?: string;
  params?: Record<string, string>;
  badge?: { label: string; tone: any };
}

const CATEGORY_ICON: Record<Category, IconName> = {
  document: "document",
  lab: "lab",
  visit: "stethoscope",
  medication: "pill",
};

const CATEGORY_TONE: Record<Category, "accent" | "info" | "success" | "warning"> = {
  document: "info",
  lab: "success",
  visit: "accent",
  medication: "warning",
};

export default function Timeline() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const { scopeId } = usePatientScope();
  const documents = useDocuments(scopeId);
  const observations = useObservations(scopeId);
  const encounters = useEncounters(scopeId);
  const medications = useMedications(scopeId);
  const [category, setCategory] = useState<"all" | Category>("all");
  const loading = documents.isLoading || observations.isLoading || encounters.isLoading || medications.isLoading;
  const failed = documents.error ?? observations.error ?? encounters.error ?? medications.error;

  const items = useMemo<Item[]>(() => {
    const list: Item[] = [];
    for (const d of documents.data ?? []) list.push({
      id: `doc-${d.id}`, date: d.importedAt, category: "document", title: d.title,
      subtitle: `${documentKindLabel(d.kind)} · ${t("timeline.document", "Document")}`,
      route: "/(patient)/document-preview", params: { id: d.id },
    });
    for (const o of (observations.data ?? []).filter((x: any) => x.validationState === "confirmed")) list.push({
      id: `obs-${o.id}`, date: o.observedAt ?? "", category: "lab", title: `${o.name}: ${o.value} ${o.unit}`,
      subtitle: t("timeline.labValue", "Confirmed lab value"), route: "/(patient)/lab-results", params: { name: o.name },
      badge: { label: flagLabel(flagObservation(o)), tone: flagTone(flagObservation(o)) },
    });
    for (const e of encounters.data ?? []) list.push({
      id: `enc-${e.id}`, date: e.startsAt ?? e.createdAt, category: "visit", title: e.title,
      subtitle: [e.kind, e.clinicianName, e.location, e.status].filter(Boolean).join(" · "),
      route: "/(shared)/appointments",
    });
    for (const m of medications.data ?? []) list.push({
      id: `med-${m.id}`, date: m.startedAt ?? "", category: "medication", title: m.name,
      subtitle: [m.strength, m.form, m.scheduleText].filter(Boolean).join(" · ") || t("timeline.medication", "Medication"),
      route: "/(patient)/medications",
    });
    return list.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }, [documents.data, observations.data, encounters.data, medications.data, t]);

  const counts = useMemo(() => ({
    document: items.filter((i) => i.category === "document").length,
    lab: items.filter((i) => i.category === "lab").length,
    visit: items.filter((i) => i.category === "visit").length,
    medication: items.filter((i) => i.category === "medication").length,
  }), [items]);

  const visible = useMemo(
    () => (category === "all" ? items : items.filter((i) => i.category === category)),
    [items, category],
  );

  const groups = useMemo(() => {
    const out: { label: string; items: Item[] }[] = [];
    for (const item of visible) {
      const label = item.date ? formatDate(item.date) : t("timeline.undated", "No date recorded");
      const last = out[out.length - 1];
      if (last && last.label === label) last.items.push(item);
      else out.push({ label, items: [item] });
    }
    return out;
  }, [visible, t]);

  const hasAny = items.length > 0;

  return (
    <Screen
      title={t("timeline.title", "Health timeline")}
      subtitle={t("timeline.subtitle", "Documents, confirmed values, visits and medications in one local timeline.")}
    >
      {loading ? <LoadingRows rows={4} />
        : failed ? <ErrorState body={errorMessage(failed)} onRetry={() => { documents.refetch(); observations.refetch(); }} />
        : !hasAny ? (
          <EmptyState
            title={t("timeline.emptyTitle", "Nothing here yet")}
            body={t("timeline.emptyBody", "Import a report or add a medication and your timeline builds itself on this device.")}
            icon="timeline"
            actionLabel={t("home.scan", "Scan a report")}
            onAction={() => router.push("/(patient)/scanner" as any)}
          />
        ) : (
          <>
            <MetricRow
              items={[
                { label: t("timeline.metricEvents", "Events"), value: items.length, icon: "timeline" },
                { label: t("timeline.metricLabs", "Lab values"), value: counts.lab, tone: counts.lab > 0 ? "success" : "neutral", icon: "lab" },
                { label: t("timeline.metricVisits", "Visits"), value: counts.visit, icon: "stethoscope" },
              ]}
            />

            <FilterChips
              accessibilityLabel={t("timeline.filter", "Filter timeline by category")}
              options={[
                { label: t("timeline.all", "All"), value: "all", count: items.length, icon: "timeline" },
                { label: t("timeline.documents", "Documents"), value: "document", count: counts.document, icon: "document" },
                { label: t("timeline.labs", "Lab values"), value: "lab", count: counts.lab, icon: "lab" },
                { label: t("timeline.visits", "Visits"), value: "visit", count: counts.visit, icon: "stethoscope" },
                { label: t("timeline.medications", "Medications"), value: "medication", count: counts.medication, icon: "pill" },
              ]}
              value={category}
              onChange={setCategory}
            />

            {visible.length === 0 ? (
              <EmptyState
                title={t("timeline.noFilterTitle", "Nothing in this category")}
                body={t("timeline.noFilterBody", "Pick another category or add a record to see it here.")}
                icon="filter"
              />
            ) : groups.map((group) => (
              <View key={group.label} style={{ gap: spacing[100] }}>
                <SectionHeader title={group.label} count={group.items.length} icon="calendar" />
                <View>
                  {group.items.map((item, index) => (
                    <View
                      key={item.id}
                      style={{ flexDirection: "row", gap: spacing[100], alignItems: "stretch" }}
                    >
                      <View style={{ width: 16, alignItems: "center" }}>
                        <View
                          style={{
                            width: 10, height: 10, borderRadius: radius.full,
                            backgroundColor: theme.accent, marginTop: spacing[300],
                          }}
                        />
                        {index < group.items.length - 1 ? (
                          <View style={{ flex: 1, width: 2, backgroundColor: theme.border, marginVertical: spacing[25] }} />
                        ) : null}
                      </View>
                      <View style={{ flex: 1, paddingBottom: spacing[100] }}>
                        <ListItem
                          icon={CATEGORY_ICON[item.category]}
                          iconTone={CATEGORY_TONE[item.category]}
                          title={item.title}
                          subtitle={item.subtitle}
                          meta={item.date ? formatDate(item.date) : undefined}
                          onPress={item.route ? () => router.push({ pathname: item.route, params: item.params } as any) : undefined}
                          right={item.badge ? <Badge label={item.badge.label} tone={item.badge.tone} /> : undefined}
                        />
                      </View>
                    </View>
                  ))}
                </View>
              </View>
            ))}
          </>
        )}
    </Screen>
  );
}
