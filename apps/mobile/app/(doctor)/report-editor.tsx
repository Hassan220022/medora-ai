import React, { useState } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  plural,
  Badge, Banner, Button, Card, EmptyState, ErrorState, Screen, SectionHeader,
  SkeletonCard, TextField,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { newId, nowIso, repo, useApp, usePatientScope } from "../../src/features/hooks";
import { confirmAction } from "../../src/features/common";
import { errorMessage, formatDateTime, titleCase } from "../../src/features/format";
import { POLICY_VERSION } from "@medora/medical-policy";

export default function ReportEditor() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = params.id ?? "";
  const queryClient = useQueryClient();
  const [body, setBody] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const noteQuery = useQuery({ queryKey: ["note", id], queryFn: async () => repo.getNote(id), enabled: !!id });
  const note: any = noteQuery.data;
  // Seed the editable body from the note exactly once (adjusting state
  // during render); afterwards the text is clinician-owned.
  if (note && body === null) setBody(note.body ?? "");
  const approved = note?.status === "approved" || note?.status === "exported";
  const dirty = !!note && body !== null && body.trim() !== String(note.body ?? "").trim();

  const createReport = async () => {
    setBusy(true); setError(null);
    try {
      const newNoteId = newId();
      await repo.upsertNote({
        id: newNoteId, patientScope: scopeId, kind: "report", body: "",
        status: "clinician_edited", sourceIds: [], policyVersion: POLICY_VERSION,
        createdAt: nowIso(), updatedAt: nowIso(),
      });
      await queryClient.invalidateQueries({ queryKey: ["notes", scopeId] });
      router.replace({ pathname: "/(doctor)/report-editor", params: { id: newNoteId } } as any);
    } catch (err) { setError(errorMessage(err, "Could not create this report.")); }
    finally { setBusy(false); }
  };

  const save = async (status: string) => {
    if (!note || body === null) return;
    setBusy(true); setError(null);
    try {
      await repo.upsertNote({ ...note, body, status, updatedAt: nowIso() });
      if (status === "approved") await repo.updateNoteStatus(id, "approved", app.profileId ?? "clinician");
      setSaved(true);
      await queryClient.invalidateQueries({ queryKey: ["note", id] });
      await queryClient.invalidateQueries({ queryKey: ["notes", scopeId] });
      if (status === "approved") router.push({ pathname: "/(doctor)/approval-export", params: { id } } as any);
    } catch (err) { setError(errorMessage(err, "Could not save this report.")); }
    finally { setBusy(false); }
  };

  if (!id) {
    return (
      <Screen
        eyebrow={t("doctor.clinicalDocumentation", "Clinical documentation")}
        title={t("doctor.reportEditor", "Report editor")}
        subtitle={t("doctor.reportSub", "Clinician-authored reports, with AI drafts clearly labeled until approved.")}
      >
        <EmptyState
          icon="document"
          title={t("doctor.noReportSelected", "No report selected")}
          body={t("doctor.noReportBody", "Start a new report for the current patient or open one from the review queue.")}
          actionLabel={t("doctor.newReport", "New report")}
          onAction={createReport}
          secondaryActionLabel={t("doctor.reviewQueue", "Review queue")}
          onSecondaryAction={() => router.push("/(doctor)/review-queue" as any)}
        />
        {error ? (
          <Banner tone="danger" icon="alert-circle" title={t("doctor.createFailed", "Could not create this report")} body={error} />
        ) : null}
      </Screen>
    );
  }
  if (noteQuery.isLoading || body === null) return (
    <Screen title={t("doctor.reportEditor", "Report editor")}><SkeletonCard lines={4} /><SkeletonCard lines={3} /></Screen>
  );
  if (noteQuery.isError || !note) return (
    <Screen title={t("doctor.reportEditor", "Report editor")}>
      <ErrorState body={errorMessage(noteQuery.error, "Report not found.")} onRetry={() => noteQuery.refetch()} />
    </Screen>
  );

  const wordCount = body.trim() ? body.trim().split(/\s+/).length : 0;

  return (
    <Screen
      eyebrow={t("doctor.clinicalDocumentation", "Clinical documentation")}
      title={t("doctor.reportEditor", "Report editor")}
      subtitle={`${titleCase(note.kind)} · ${titleCase(note.status)} · ${formatDateTime(note.updatedAt)}`}
      footer={!approved ? (
        <>
          <Button
            label={t("doctor.approveExport", "Approve and export")}
            icon="shield"
            loading={busy}
            disabled={!body.trim()}
            onPress={() => confirmAction(
              t("doctor.approveTitle", "Approve this draft?"),
              t("doctor.approveBody", "Approval signs this note under your clinician account. Only approved notes can be exported as an official record."),
              t("doctor.approve", "Approve"), () => save("approved"))}
          />
          <Button
            label={t("doctor.saveEdits", "Save clinician edits")}
            variant="secondary"
            icon="download"
            loading={busy}
            disabled={!dirty}
            onPress={() => save("clinician_edited")}
          />
        </>
      ) : (
        <Button
          label={t("doctor.openExport", "Open approval and export")}
          icon="export"
          onPress={() => router.push({ pathname: "/(doctor)/approval-export", params: { id } } as any)}
        />
      )}
    >
      <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap" }}>
        <Badge
          label={note.status === "ai_draft" ? t("doctor.aiDraftBadge", "AI draft, not official") : titleCase(note.status)}
          tone={approved ? "success" : "warning"}
          icon={approved ? "check-circle" : "sparkle"}
        />
        {(note.sourceIds ?? []).length ? (
          <Badge label={plural(note.sourceIds.length, t("chat.sourceOne", "source"), t("chat.sources", "sources"))} tone="accent" icon="document" />
        ) : null}
        {dirty ? <Badge label={t("doctor.unsaved", "Unsaved edits")} tone="warning" icon="edit" /> : null}
        {saved && !dirty ? <Badge label={t("doctor.saved", "Saved")} tone="success" icon="check" /> : null}
      </View>

      {!approved ? (
        <Banner
          tone="warning"
          icon="shield"
          title={t("doctor.aiDraftProvenance", "AI-generated draft. Requires clinician review.")}
          body={t("doctor.aiDraftProvenanceBody", "This is not an official record. Edit it, verify every claim against its source, then sign approval before export.")}
        />
      ) : null}

      {(note.sourceIds ?? []).length ? (
        <Card variant="muted">
          <Text style={{ ...textStyles.caption4, color: theme.textMuted, fontFamily: fontFace.medium, letterSpacing: 0.6 }}>
            {t("doctor.sourceIds", "Source IDs").toUpperCase()}
          </Text>
          <View style={{ flexDirection: "row", gap: spacing[50], flexWrap: "wrap" }}>
            {(note.sourceIds ?? []).map((sid: string) => (
              <Badge key={sid} label={sid} tone="accent" icon="document" />
            ))}
          </View>
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {t("doctor.verifySources", "Verify each claim against its source document before approving.")}
          </Text>
        </Card>
      ) : null}

      <SectionHeader
        title={t("doctor.reportBody", "Report")}
        subtitle={approved
          ? t("doctor.lockedApproved", "Approved notes are locked. Reopen from the review queue to amend.")
          : t("doctor.reportSectionsSub", "Findings, impression and recommendations in your own clinical judgment.")}
        count={plural(wordCount, t("doctor.wordOne", "word"), t("doctor.words", "words"))}
      />

      <Card>
        <TextField
          label={t("doctor.reportBody", "Report")}
          value={body}
          multiline
          editable={!approved}
          icon="edit"
          onChangeText={(v) => { setBody(v); setSaved(false); }}
          placeholder={t("doctor.reportPlaceholder", "Findings, impression and recommendations in your own clinical judgment…")}
          helper={plural(wordCount, t("doctor.wordOne", "word"), t("doctor.words", "words"))}
        />
      </Card>

      {error ? (
        <Banner tone="danger" icon="alert-circle" title={t("doctor.saveFailed", "Could not save this report")} body={error} />
      ) : null}
    </Screen>
  );
}
