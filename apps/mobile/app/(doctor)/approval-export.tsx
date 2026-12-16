import React, { useState } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Banner, Button, Card, EmptyState, ErrorState, Screen, SectionHeader,
  SkeletonCard, SummaryBanner, ToggleRow,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { repo, useApp, usePatientScope } from "../../src/features/hooks";
import { confirmAction, shareText } from "../../src/features/common";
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
        `${titleCase(note.kind)} · ${current?.displayName ?? "Patient"}`,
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
      await shareText(`${titleCase(note.kind)} · ${current?.displayName ?? "Patient"}`, text);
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

  if (!id) return (
    <Screen title={t("doctor.approvalExport", "Approval and export")}>
      <EmptyState
        icon="shield"
        title={t("doctor.noNoteSelected", "No note selected")}
        body={t("doctor.noNoteBody", "Open a draft from the review queue.")}
        actionLabel={t("doctor.reviewQueue", "Review queue")}
        onAction={() => router.push("/(doctor)/review-queue" as any)}
      />
    </Screen>
  );
  if (noteQuery.isLoading) return (
    <Screen title={t("doctor.approvalExport", "Approval and export")}><SkeletonCard lines={4} /></Screen>
  );
  if (noteQuery.isError || !note) return (
    <Screen title={t("doctor.approvalExport", "Approval and export")}>
      <ErrorState body={errorMessage(noteQuery.error, "Note not found.")} onRetry={() => noteQuery.refetch()} />
    </Screen>
  );

  return (
    <Screen
      eyebrow={t("doctor.signOff", "Clinician sign-off")}
      title={t("doctor.approvalExport", "Approval and export")}
      subtitle={t("doctor.approvalSub", "Drafts are never exported as official records. Signed approval comes first.")}
      footer={approved ? (
        <Button
          label={t("doctor.exportNote", "Export approved note")}
          icon="export"
          loading={busy}
          disabled={!reviewed}
          onPress={exportNote}
        />
      ) : (
        <Button
          label={t("doctor.approve", "Approve")}
          icon="shield"
          loading={busy}
          onPress={() => confirmAction(
            t("doctor.approveTitle", "Approve this draft?"),
            t("doctor.approveBody", "Approval signs this note under your clinician account. Only approved notes can be exported as an official record."),
            t("doctor.approve", "Approve"), approve)}
        />
      )}
    >
      <SummaryBanner
        eyebrow={t("doctor.note", "Note")}
        title={`${titleCase(note.kind)} · ${titleCase(note.status)}`}
        subtitle={current ? `${current.displayName}${current.synthetic ? " · SYNTHETIC" : ""}` : undefined}
        icon="shield"
        tone={approved ? "success" : "warning"}
        badge={approved ? t("doctor.approved", "Approved") : t("doctor.needsSignOff", "Needs sign-off")}
        badgeTone={approved ? "success" : "warning"}
        meta={[
          { label: t("doctor.updated", "Updated"), value: formatDateTime(note.updatedAt) },
          ...(note.approvedBy ? [{ label: t("doctor.approvedBy", "Approved by"), value: String(note.approvedBy) }] : []),
          ...(note.policyVersion ? [{ label: t("doctor.policy", "Policy"), value: String(note.policyVersion) }] : []),
        ]}
      />

      <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap" }}>
        <Badge label={titleCase(note.status)} tone={approved ? "success" : "warning"} icon={approved ? "check-circle" : "clock"} />
        <Badge label={titleCase(note.kind)} tone="accent" icon={note.kind === "report" ? "document" : "note"} />
        {exported ? <Badge label={t("doctor.exported", "Exported")} tone="success" icon="export" /> : null}
      </View>

      <SectionHeader title={t("doctor.summaryReview", "Summary for review")} icon="eye" />

      <Card>
        <Text selectable style={{ ...textStyles.body3, color: theme.text, fontFamily: fontFace.regular }}>
          {note.body}
        </Text>
      </Card>

      <Card variant="muted">
        <Text style={{ ...textStyles.caption4, color: theme.textMuted, fontFamily: fontFace.medium, letterSpacing: 0.6 }}>
          {t("doctor.auditMetadata", "Audit metadata").toUpperCase()}
        </Text>
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
          {t("doctor.updated", "Updated")} {formatDateTime(note.updatedAt)}
        </Text>
        {note.approvedBy ? (
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {`${t("doctor.approvedBy", "Approved by")} ${note.approvedBy}`}
          </Text>
        ) : null}
        {note.approvedAt ? (
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {formatDateTime(note.approvedAt)}
          </Text>
        ) : null}
        {(note.sourceIds ?? []).length ? (
          <View style={{ gap: spacing[50] }}>
            <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
              {`${t("doctor.sourceIds", "Source IDs")}: ${(note.sourceIds ?? []).join(", ")}`}
            </Text>
          </View>
        ) : null}
        {note.policyVersion ? (
          <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {`${t("doctor.policy", "Policy")} ${note.policyVersion}`}
          </Text>
        ) : null}
      </Card>

      {!approved ? (
        <>
          <Banner
            tone="warning"
            icon="warning"
            title={t("doctor.notApproved", "This note is still a draft. Review and edit it, then approve to enable export.")}
            body={t("doctor.approveBody", "Approval signs this note under your clinician account. Only approved notes can be exported as an official record.")}
          />
          <Button
            label={t("doctor.openEditor", "Open in editor")}
            variant="secondary"
            icon="edit"
            onPress={() => router.push({ pathname: note.kind === "report" ? "/(doctor)/report-editor" : "/(doctor)/soap-editor", params: { id } } as any)}
          />
        </>
      ) : (
        <>
          <Banner
            tone="accent"
            icon="shield"
            title={t("doctor.attestationTitle", "Clinician attestation")}
            body={t("doctor.attestationBody", "Exporting creates an official record under your account and writes an audit entry.")}
          />
          <ToggleRow
            icon="check-circle"
            title={t("summary.reviewed", "I reviewed this summary")}
            subtitle={t("doctor.exportReviewedSub", "Required before export. Confirm patient, content and sources.")}
            value={reviewed}
            onValueChange={setReviewed}
          />
        </>
      )}

      {error ? (
        <Banner tone="danger" icon="alert-circle" title={t("doctor.exportFailed", "Export failed")} body={error} />
      ) : null}
    </Screen>
  );
}
