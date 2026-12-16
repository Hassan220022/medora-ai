import React, { useMemo, useState } from "react";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, Text } from "react-native";
import { minTouchTarget, spacing, textStyles } from "@medora/design-system";
import { useTheme } from "../../src/theme/ThemeProvider";
import { Button, Chip, EmptyState, ErrorState, ListRow, Screen, TextField } from "../../src/ui/components";
import { repo, useDocuments, usePatientScope } from "../../src/features/hooks";
import { confirmAction, LoadingRows } from "../../src/features/common";
import { documentKindLabel, errorMessage, extractionStateLabel, formatDate } from "../../src/features/format";

const KINDS = ["all", "lab_report", "medical_letter", "prescription", "imaging_report", "other"] as const;

export default function Records() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const { scopeId } = usePatientScope();
  const documents = useDocuments(scopeId);
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<(typeof KINDS)[number]>("all");

  const search = useQuery({
    queryKey: ["searchAll", scopeId, query.trim()],
    queryFn: async () => repo.searchAll(scopeId, query.trim()),
    enabled: query.trim().length >= 2,
  });

  const visible = useMemo(() => {
    let list: any[] = query.trim().length >= 2 ? (search.data?.documents ?? []) : (documents.data ?? []);
    if (kind !== "all") list = list.filter((d) => d.kind === kind);
    return list;
  }, [documents.data, search.data, query, kind]);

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
    <Screen title={t("records.title", "Records")}
      subtitle={t("records.subtitle", "Stored encrypted on this device. Values are explained only after you confirm them.")}>
      <TextField label={t("records.search", "Search records")} value={query} onChangeText={setQuery}
        placeholder={t("records.searchPlaceholder", "Search documents, values, messages, references")} autoCapitalize="none" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: spacing[75], alignItems: "center" }}>
        {KINDS.map((k) => (
          <Chip key={k} label={k === "all" ? t("records.all", "All") : documentKindLabel(k)}
            selected={kind === k} onPress={() => setKind(k)} />
        ))}
      </ScrollView>
      <Button label={t("records.add", "Scan or import a document")} onPress={() => router.push("/(patient)/scanner" as any)} />
      {documents.isError ? <ErrorState body={errorMessage(documents.error)} onRetry={() => documents.refetch()} />
        : documents.isLoading || search.isFetching ? <LoadingRows rows={3} />
        : visible.length === 0 ? (
          <EmptyState title={query ? t("records.noResults", "No matching records") : t("records.emptyTitle", "No documents yet")}
            body={query ? t("records.noResultsBody", "Try a different search or filter.") : t("records.emptyBody", "Scan or import a lab report, medical letter or prescription to start your local record.")}
            actionLabel={t("records.add", "Scan or import a document")} onAction={() => router.push("/(patient)/scanner" as any)} />
        ) : visible.map((d: any) => (
          <ListRow key={d.id} title={d.title}
            subtitle={`${documentKindLabel(d.kind)} · ${d.pageCount} ${t("records.pages", "page(s)")} · ${formatDate(d.importedAt)}`}
            meta={extractionStateLabel(d.extractionState)}
            onPress={() => router.push({ pathname: "/(patient)/document-preview", params: { id: d.id } } as any)}
            right={
              <Pressable accessibilityRole="button" accessibilityLabel={t("common.delete", "Delete")} onPress={() => remove(d)}
                style={{ minHeight: minTouchTarget, justifyContent: "center", paddingHorizontal: spacing[75] }}>
                <Text style={{ ...textStyles.body5, color: theme.danger, fontFamily: "Manrope_500Medium" }}>{t("common.delete", "Delete")}</Text>
              </Pressable>
            } />
        ))}
      {query.trim().length >= 2 && search.data ? (
        <ListRow title={t("records.searchSummary", "Search results")}
          subtitle={`${(search.data.observations ?? []).length} ${t("records.values", "values")} · ${(search.data.messages ?? []).length} ${t("records.messages", "messages")} · ${(search.data.references ?? []).length} ${t("records.references", "references")}`}
          onPress={() => router.push("/(patient)/lab-results" as any)} />
      ) : null}
    </Screen>
  );
}
