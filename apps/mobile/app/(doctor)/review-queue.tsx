import React, { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, radius, spacing, textStyles } from "@medora/design-system";
import {
  plural,
  Badge, Banner, Button, Card, EmptyState, ErrorState, FilterChips, MetricRow,
  Screen, SectionHeader, SkeletonCard,
} from "../../src/ui/components";
import { Icon } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import { repo, useApp, useNotes, usePatientScope } from "../../src/features/hooks";
import { confirmAction } from "../../src/features/common";
import { errorMessage, formatDateTime, titleCase } from "../../src/features/format";

const FILTERS = ["ai_draft", "clinician_edited", "approved", "exported", "all"] as const;
type QueueFilter = (typeof FILTERS)[number];


export default function ReviewQueue() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId, current } = usePatientScope();
  const notes = useNotes(scopeId);
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<QueueFilter>("ai_draft");
  const allNotes = useMemo(() => notes.data ?? [], [notes.data]);
  const visible = useMemo(() => allNotes
    .filter((n: any) => filter === "all" || n.status === filter)
    .sort((a: any, b: any) => String(b.updatedAt).localeCompare(String(a.updatedAt))),
  [allNotes, filter]);
  const needsSignOff = allNotes.filter((n: any) => n.status === "ai_draft" || n.status === "clinician_edited");
  const approvedCount = allNotes.filter((n: any) => n.status === "approved").length;
  const exportedCount = allNotes.filter((n: any) => n.status === "exported").length;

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

  const openApproval = (note: any) => router.push({
    pathname: "/(doctor)/approval-export",
    params: { id: note.id },
  } as any);

  const filterLabel = (f: QueueFilter): string => {
    switch (f) {
      case "ai_draft": return t("doctor.statusPending", "Pending");
      case "clinician_edited": return t("doctor.statusEdited", "Edited");
      case "approved": return t("doctor.statusApproved", "Approved");
      case "exported": return t("doctor.statusExported", "Exported");
      default: return t("records.all", "All");
    }
  };

  return (
    <Screen>
      <SectionHeader
        overline={t("doctor.triage", "Triage")}
        title={t("doctor.reviewQueue", "Review queue")}
        subtitle={`${current ? `${current.displayName} · ` : ""}${t("doctor.reviewSub", "AI drafts stay drafts until you edit and approve them.")}`}
      />

      <MetricRow
        items={[
          { label: t("doctor.needsSignOff", "Needs sign-off"), value: needsSignOff.length, tone: needsSignOff.length ? "warning" : "success", icon: "queue" },
          { label: t("doctor.statusApproved", "Approved"), value: approvedCount, tone: "success", icon: "check-circle" },
          { label: t("doctor.statusExported", "Exported"), value: exportedCount, tone: "neutral", icon: "export" },
        ]}
      />

      <Banner
        tone="warning"
        icon="shield"
        title={t("doctor.signOffTitle", "No draft is official until you sign it")}
        body={t("doctor.signOffBody", "Editing saves clinician changes; approval signs the note under your account and unlocks export.")}
      />

      <FilterChips<QueueFilter>
        accessibilityLabel={t("doctor.queueFilters", "Filter review queue")}
        value={filter}
        onChange={setFilter}
        options={FILTERS.map((f) => ({
          label: filterLabel(f),
          value: f,
          count: f === "all" ? allNotes.length : allNotes.filter((n: any) => n.status === f).length,
        }))}
      />

      <SectionHeader title={t("doctor.queue", "Queue")} count={visible.length} />

      {notes.isError ? <ErrorState body={errorMessage(notes.error)} onRetry={() => notes.refetch()} />
        : notes.isLoading ? <><SkeletonCard icon lines={3} /><SkeletonCard icon lines={3} /></>
        : visible.length === 0 ? (
          <EmptyState
            icon="check-circle"
            title={t("doctor.queueEmpty", "Nothing in this queue")}
            body={t("doctor.queueEmptyBody", "Generate a draft in the AI workspace or consultation draft; it lands here for review.")}
            actionLabel={t("tabs.workspace", "AI workspace")}
            onAction={() => router.push("/(doctor)/workspace" as any)}
          />
        ) : visible.map((n: any) => {
          const signed = n.status === "approved" || n.status === "exported";
          const needsEdit = n.status === "ai_draft" || n.status === "clinician_edited";
          return (
            <Card key={n.id} variant={needsEdit ? "warning" : "default"}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: spacing[100] }}>
                <View style={{
                  flexShrink: 0, width: 40, height: 40, borderRadius: radius.md, backgroundColor: needsEdit ? theme.warningSoft : theme.successSoft,
                  alignItems: "center", justifyContent: "center",
                }}>
                  <Icon name={signed ? "check-circle" : "note"} size={20} color={needsEdit ? theme.warning : theme.success} />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: spacing[25] }}>
                  <Text style={{ ...textStyles.title3, color: theme.text, fontFamily: fontFace.medium }}>
                    {`${titleCase(n.kind)} · ${titleCase(n.status)}`}
                  </Text>
                  <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
                    {String(n.body ?? "").slice(0, 160)}
                  </Text>
                  <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
                    {`${formatDateTime(n.updatedAt)} · ${plural((n.sourceIds ?? []).length, t("chat.sourceOne", "source"), t("chat.sources", "sources"))}${n.modelRevision ? ` · ${n.modelRevision}` : ""}`}
                  </Text>
                </View>
                <Badge
                  label={signed ? titleCase(n.status) : t("doctor.needsSignOff", "Needs sign-off")}
                  tone={n.status === "approved" || n.status === "exported" ? "success" : "warning"}
                  icon={signed ? "check-circle" : "clock"}
                />
              </View>
              <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap" }}>
                <Button
                  label={t("doctor.openEditor", "Open in editor")}
                  size="sm"
                  variant="secondary"
                  icon="edit"
                  onPress={() => openEditor(n)}
                />
                {needsEdit ? (
                  <Button
                    label={t("doctor.approve", "Approve")}
                    size="sm"
                    variant="tonal"
                    icon="check"
                    onPress={() => approve(n)}
                  />
                ) : (
                  <Button
                    label={t("doctor.approvalExport", "Approval and export")}
                    size="sm"
                    variant="secondary"
                    icon="export"
                    onPress={() => openApproval(n)}
                  />
                )}
              </View>
            </Card>
          );
        })}
    </Screen>
  );
}
