import React, { useState } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { spacing, textStyles } from "@medora/design-system";
import { Badge, Button, Card, EmptyState, ErrorState, Screen, ToggleRow } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { repo, useApp, usePatientScope } from "../../src/features/hooks";
import { confirmAction, LoadingRows, shareText } from "../../src/features/common";
import { errorMessage, formatDateTime, titleCase } from "../../src/features/format";
import * as vaultModule from "../../src/security/vault";

const vault: any = vaultModule as any;

export default function ApprovalExport() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId, current } = usePatientScope();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = params.id ?? "";
  const queryClient = useQueryClient();
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exported, setExported] = useState(false);

  const noteQuery = useQuery({ queryKey: ["note", id], queryFn: async () => repo.getNote(id), enabled: !!id });
  const note: any = noteQuery.data;
  const approved = note?.status === "approved" || note?.status === "exported";

  const approve = async () => {
    setBusy(true); setError(null);
    try {
      await repo.updateNoteStatus(id, "approved", app.profileId ?? "clinician");
      await queryClient.invalidateQueries({ queryKey: ["note", id] });
      await queryClient.invalidateQueries({ queryKey: ["notes", scopeId] });
    } catch (err) { setError(errorMessage(err, "Approval failed.")); }
    finally { setBusy(false); }
  };

  const exportNote = async () => {
    if (!approved || !reviewed || !note) return;
    setBusy(true); setError(null);
    try {
      const text = [
        `${titleCase(note.kind)} — ${current?.displayName ?? "Patient"}`,
        `${t("doctor.approvedBy", "Approved by")}: ${note.approvedBy ?? app.profileId ?? "clinician"}${note.approvedAt ? ` · ${formatDateTime(note.approvedAt)}` : ""}`,
        (note.sourceIds ?? []).length ? `${t("doctor.sourceIds", "Source IDs")}: ${note.sourceIds.join(", ")}` : "",
        "",
        note.body,
        "",
        t("doctor.exportFooter", "Exported from Medora AI after clinician approval. AI-assisted draft reviewed and signed by the approving clinician."),
      ].filter(Boolean).join("\n");
      if (typeof vault.vaultExportTemp === "function") {
        await vault.vaultExportTemp(`medora-${note.kind}.txt`, text, "text/plain");
      }
      await shareText(`${titleCase(note.kind)} — ${current?.displayName ?? "Patient"}`, text);
      await repo.updateNoteStatus(id, "exported", app.profileId ?? "clinician");
      await repo.recordAudit({
        id: `audit-${Date.now()}`, actorRole: app.role, action: "note_exported",
        entity: "note", entityId: id, createdAt: new Date().toISOString(),
      }).catch(() => undefined);
      setExported(true);
      await queryClient.invalidateQueries({ queryKey: ["note", id] });
      await queryClient.invalidateQueries({ queryKey: ["notes", scopeId] });
    } catch (err) { setError(errorMessage(err, "Export failed. The note remains approved and unexported.")); }
    finally { setBusy(false); }
  };

  if (!id) return <Screen title={t("doctor.approvalExport", "Approval and export")}><EmptyState title={t("doctor.noNoteSelected", "No note selected")} body={t("doctor.noNoteBody", "Open a draft from the review queue.")} actionLabel={t("doctor.reviewQueue", "Review queue")} onAction={() => router.push("/(doctor)/review-queue" as any)} /></Screen>;
  if (noteQuery.isLoading) return <Screen title={t("doctor.approvalExport", "Approval and export")}><LoadingRows rows={3} /></Screen>;
  if (noteQuery.isError || !note) return <Screen title={t("doctor.approvalExport", "Approval and export")}><ErrorState body={errorMessage(noteQuery.error, "Note not found.")} onRetry={() => noteQuery.refetch()} /></Screen>;

  return (
    <Screen title={t("doctor.approvalExport", "Approval and export")}
      subtitle={t("doctor.approvalSub", "Drafts are never exported as official records. Signed approval comes first.")}>
      <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap" }}>
        <Badge label={titleCase(note.status)} tone={approved ? "success" : "warning"} />
        <Badge label={titleCase(note.kind)} tone="accent" />
        {exported ? <Badge label={t("doctor.exported", "Exported")} tone="success" /> : null}
      </View>
      <Card>
        <Text selectable style={{ ...textStyles.body3, color: theme.text, fontFamily: "Manrope_400Regular" }}>{note.body}</Text>
      </Card>
      <Card>
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
          {t("doctor.updated", "Updated")} {formatDateTime(note.updatedAt)}
          {note.approvedBy ? ` · ${t("doctor.approvedBy", "Approved by")} ${note.approvedBy}` : ""}
          {note.approvedAt ? ` · ${formatDateTime(note.approvedAt)}` : ""}
          {(note.sourceIds ?? []).length ? ` · ${t("doctor.sourceIds", "Source IDs")}: ${note.sourceIds.join(", ")}` : ""}
          {note.policyVersion ? ` · ${t("doctor.policy", "Policy")} ${note.policyVersion}` : ""}
        </Text>
      </Card>
      {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
      {!approved ? (
        <>
          <Text style={{ ...textStyles.body6, color: theme.warning, fontFamily: "Manrope_400Regular" }}>
            {t("doctor.notApproved", "This note is still a draft. Review and edit it, then approve to enable export.")}
          </Text>
          <Button label={t("doctor.openEditor", "Open in editor")} variant="secondary"
            onPress={() => router.push({ pathname: note.kind === "report" ? "/(doctor)/report-editor" : "/(doctor)/soap-editor", params: { id } } as any)} />
          <Button label={t("doctor.approve", "Approve")} loading={busy}
            onPress={() => confirmAction(
              t("doctor.approveTitle", "Approve this draft?"),
              t("doctor.approveBody", "Approval signs this note under your clinician account. Only approved notes can be exported as an official record."),
              t("doctor.approve", "Approve"), approve)} />
        </>
      ) : (
        <>
          <ToggleRow title={t("summary.reviewed", "I reviewed this summary")}
            subtitle={t("doctor.exportReviewedSub", "Required before export. Confirm patient, content and sources.")}
            value={reviewed} onValueChange={setReviewed} />
          <Button label={t("doctor.exportNote", "Export approved note")} loading={busy}
            disabled={!reviewed} onPress={exportNote} />
        </>
      )}
    </Screen>
  );
}
