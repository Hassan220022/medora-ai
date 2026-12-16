import React, { useMemo, useState } from "react";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { spacing } from "@medora/design-system";
import {
  plural,
  Button, EmptyState, ErrorState, FilterChips, IconButton, ListItem, MetricRow,
  Screen, SectionHeader, SegmentedControl, TextField, type BadgeTone,
} from "../../../src/ui/components";
import type { IconName } from "../../../src/ui/icons";
import { repo, useDocuments, usePatientScope } from "../../../src/features/hooks";
import { confirmAction, LoadingRows } from "../../../src/features/common";
import { documentKindLabel, errorMessage, extractionStateLabel, formatDate } from "../../../src/features/format";

const KINDS = ["all", "lab_report", "medical_letter", "prescription", "imaging_report", "other"] as const;
type KindFilter = (typeof KINDS)[number];
type StateFilter = "all" | "confirmed" | "needs_review";

const KIND_ICON: Record<string, IconName> = {
  lab_report: "lab",
  medical_letter: "book",
  prescription: "pill",
  imaging_report: "scan",
  other: "document",
};

function stateTone(state?: string): BadgeTone {
  if (state === "confirmed") return "success";
  if (state === "extracted") return "warning";
  if (state === "failed") return "danger";
  return "neutral";
}

export default function Records() {
  const router = useRouter();
  const { t } = useTranslation();
  const { scopeId } = usePatientScope();
  const documents = useDocuments(scopeId);
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [stateFilter, setStateFilter] = useState<StateFilter>("all");

  const search = useQuery({
    queryKey: ["searchAll", scopeId, query.trim()],
    queryFn: async () => repo.searchAll(scopeId, query.trim()),
    enabled: query.trim().length >= 2,
  });

  const all: any[] = useMemo(
    () => (query.trim().length >= 2 ? (search.data?.documents ?? []) : (documents.data ?? [])),
    [documents.data, search.data, query],
  );

  const visible = useMemo(() => {
    let list = all;
    if (kind !== "all") list = list.filter((d) => d.kind === kind);
    if (stateFilter === "confirmed") list = list.filter((d) => d.extractionState === "confirmed");
    if (stateFilter === "needs_review") list = list.filter((d) => d.extractionState !== "confirmed");
    return list;
  }, [all, kind, stateFilter]);

  const stored: any[] = useMemo(() => documents.data ?? [], [documents.data]);
  const confirmedCount = stored.filter((d) => d.extractionState === "confirmed").length;
  const reviewCount = stored.length - confirmedCount;

  const kindOptions = useMemo(
    () => KINDS.map((k) => ({
      label: k === "all" ? t("records.all", "All") : documentKindLabel(k),
      value: k,
      count: k === "all" ? stored.length : stored.filter((d) => d.kind === k).length,
    })),
    [t, stored],
  );

  const remove = (doc: any) => confirmAction(
    t("records.deleteTitle", "Delete document?"),
    t("records.deleteBody", "The document and its extracted values are removed from this device's vault. This cannot be undone."),
    t("common.delete", "Delete"),
    async () => {
      await repo.deleteDocument(doc.id);
      await queryClient.invalidateQueries({ queryKey: ["documents", scopeId] });
      await queryClient.invalidateQueries({ queryKey: ["observations", scopeId] });
    }, true);

  return (
    <Screen
      title={t("records.title", "Records")}
      subtitle={t("records.subtitle", "Stored encrypted on this device. Values are explained only after you confirm them.")}
      footer={
        <Button
          label={t("records.add", "Scan or import a document")}
          icon="scan"
          onPress={() => router.push("/(patient)/scanner" as any)}
        />
      }
    >
      <MetricRow
        items={[
          { label: t("records.metricDocuments", "Documents"), value: stored.length, icon: "records" },
          { label: t("records.metricConfirmed", "Confirmed"), value: confirmedCount, tone: "success", icon: "check-circle" },
          { label: t("records.metricReview", "Needs review"), value: reviewCount, tone: reviewCount > 0 ? "warning" : "neutral", icon: "warning" },
        ]}
      />

      <TextField
        label={t("records.search", "Search records")}
        value={query}
        onChangeText={setQuery}
        placeholder={t("records.searchPlaceholder", "Search documents, values, messages, references")}
        autoCapitalize="none"
        icon="search"
      />

      <View style={{ gap: spacing[100] }}>
        <FilterChips
          accessibilityLabel={t("records.filterKind", "Filter by document type")}
          options={kindOptions}
          value={kind}
          onChange={setKind}
        />
        <SegmentedControl
          accessibilityLabel={t("records.filterState", "Filter by confirmation state")}
          options={[
            { label: t("records.stateAll", "All"), value: "all" },
            { label: t("records.stateConfirmed", "Confirmed"), value: "confirmed", icon: "check-circle" },
            { label: t("records.stateReview", "Needs review"), value: "needs_review", icon: "warning" },
          ]}
          value={stateFilter}
          onChange={setStateFilter}
        />
      </View>

      <SectionHeader
        title={query ? t("records.results", "Search results") : t("records.vault", "Vault explorer")}
        count={visible.length}
      />

      {documents.isError ? <ErrorState body={errorMessage(documents.error)} onRetry={() => documents.refetch()} />
        : documents.isLoading || search.isFetching ? <LoadingRows rows={3} />
        : visible.length === 0 ? (
          <EmptyState
            title={query ? t("records.noResults", "No matching records") : t("records.emptyTitle", "No documents yet")}
            body={query ? t("records.noResultsBody", "Try a different search or filter.") : t("records.emptyBody", "Scan or import a lab report, medical letter or prescription to start your local record.")}
            icon="records"
          />
        ) : visible.map((d: any) => (
          <ListItem
            key={d.id}
            icon={KIND_ICON[d.kind] ?? "document"}
            iconTone={d.extractionState === "confirmed" ? "success" : d.extractionState === "extracted" ? "warning" : "neutral"}
            title={d.title}
            subtitle={`${documentKindLabel(d.kind)} · ${plural(d.pageCount, t("records.page", "page"), t("records.pages", "pages"))}`}
            meta={formatDate(d.importedAt)}
            badge={extractionStateLabel(d.extractionState)}
            badgeTone={stateTone(d.extractionState)}
            onPress={() => router.push({ pathname: "/(patient)/document-preview", params: { id: d.id } } as any)}
            right={
              <IconButton
                icon="trash"
                variant="ghost"
                accessibilityLabel={t("common.delete", "Delete")}
                onPress={() => remove(d)}
              />
            }
          />
        ))}

      {query.trim().length >= 2 && search.data ? (
        <ListItem
          icon="search"
          iconTone="accent"
          title={t("records.searchSummary", "Search results")}
          subtitle={`${plural((search.data.observations ?? []).length, t("records.valueOne", "value"), t("records.values", "values"))} · ${plural((search.data.messages ?? []).length, t("records.messageOne", "message"), t("records.messages", "messages"))} · ${plural((search.data.references ?? []).length, t("records.referenceOne", "reference"), t("records.references", "references"))}`}
          onPress={() => router.push("/(patient)/lab-results" as any)}
        />
      ) : null}
    </Screen>
  );
}
