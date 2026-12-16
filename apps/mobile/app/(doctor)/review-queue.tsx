import React, { useMemo, useState } from "react";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Badge, Button, Chip, EmptyState, ErrorState, ListRow, Screen } from "../../src/ui/components";
import { ScrollView } from "react-native";
import { spacing } from "@medora/design-system";
import { repo, useApp, useNotes, usePatientScope } from "../../src/features/hooks";
import { confirmAction, LoadingRows } from "../../src/features/common";
import { errorMessage, formatDateTime, titleCase } from "../../src/features/format";

const FILTERS = ["ai_draft", "clinician_edited", "approved", "exported", "all"] as const;

export default function ReviewQueue() {
  const router = useRouter();
  const { t } = useTranslation();
  const app = useApp();
  const { scopeId, current } = usePatientScope();
  const notes = useNotes(scopeId);
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("ai_draft");
  const visible = useMemo(() => (notes.data ?? [])
    .filter((n: any) => filter === "all" || n.status === filter)
    .sort((a: any, b: any) => String(b.updatedAt).localeCompare(String(a.updatedAt))),
  [notes.data, filter]);

  const approve = (note: any) => confirmAction(
    t("doctor.approveTitle", "Approve this draft?"),
    t("doctor.approveBody", "Approval signs this note under your clinician account. Only approved notes can be exported as an official record."),
    t("doctor.approve", "Approve"),
    async () => {
      await repo.updateNoteStatus(note.id, "approved", app.profileId ?? "clinician");
      await queryClient.invalidateQueries({ queryKey: ["notes", scopeId] });
    });

  const openEditor = (note: any) => router.push({
    pathname: note.kind === "report" ? "/(doctor)/report-editor" : "/(doctor)/soap-editor",
    params: { id: note.id },
  } as any);

  return (
    <Screen title={t("doctor.reviewQueue", "Review queue")}
      subtitle={`${current ? `${current.displayName} · ` : ""}${t("doctor.reviewSub", "AI drafts stay drafts until you edit and approve them.")}`}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: spacing[75], alignItems: "center" }}>
        {FILTERS.map((f) => (
          <Chip key={f} label={f === "all" ? t("records.all", "All") : titleCase(f)}
            selected={filter === f} onPress={() => setFilter(f)} />
        ))}
      </ScrollView>
      {notes.isError ? <ErrorState body={errorMessage(notes.error)} onRetry={() => notes.refetch()} />
        : notes.isLoading ? <LoadingRows rows={3} />
        : visible.length === 0 ? (
          <EmptyState title={t("doctor.queueEmpty", "Nothing in this queue")}
            body={t("doctor.queueEmptyBody", "Generate a draft in the AI workspace or consultation draft; it lands here for review.")}
            actionLabel={t("tabs.workspace", "AI workspace")} onAction={() => router.push("/(doctor)/workspace" as any)} />
        ) : visible.map((n: any) => (
          <ListRow key={n.id} title={`${titleCase(n.kind)} — ${titleCase(n.status)}`}
            subtitle={n.body.slice(0, 160)}
            meta={`${formatDateTime(n.updatedAt)} · ${(n.sourceIds ?? []).length} ${t("chat.sources", "sources")}${n.modelRevision ? ` · ${n.modelRevision}` : ""}`}
            onPress={() => openEditor(n)}
            right={n.status === "ai_draft" || n.status === "clinician_edited"
              ? <Button label={t("doctor.approve", "Approve")} variant="secondary" onPress={() => approve(n)} />
              : <Badge label={titleCase(n.status)} tone={n.status === "approved" ? "success" : "neutral"} />} />
        ))}
    </Screen>
  );
}
