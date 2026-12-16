import React, { useMemo, useState } from "react";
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
import { nowIso, repo, useApp, usePatientScope } from "../../src/features/hooks";
import { confirmAction } from "../../src/features/common";
import { errorMessage, formatDateTime, titleCase } from "../../src/features/format";

const SECTIONS = ["Subjective", "Objective", "Assessment", "Plan"] as const;
const SECTION_HINT: Record<string, string> = {
  Subjective: "Symptoms, history and concerns in the patient's words.",
  Objective: "Examination findings and confirmed record values.",
  Assessment: "Clinical impression. The model does not diagnose.",
  Plan: "Next steps. The model does not prescribe or change doses.",
};

function parseSections(body: string): Record<string, string> {
  const result: Record<string, string> = { Subjective: "", Objective: "", Assessment: "", Plan: "" };
  const pattern = new RegExp(`^(${SECTIONS.join("|")})\\s*:?\\s*$`, "im");
  if (!pattern.test(body)) { result.Subjective = body; return result; }
  let current: string | null = null;
  for (const line of body.split("\n")) {
    const match = SECTIONS.find((s) => line.trim().toLowerCase().replace(/:$/, "") === s.toLowerCase());
    if (match) { current = match; continue; }
    if (current) result[current] += (result[current] ? "\n" : "") + line;
  }
  for (const s of SECTIONS) result[s] = result[s].trim();
  return result;
}

export default function SoapEditor() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = params.id ?? "";
  const queryClient = useQueryClient();
  const [sections, setSections] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const noteQuery = useQuery({ queryKey: ["note", id], queryFn: async () => repo.getNote(id), enabled: !!id });
  const note: any = noteQuery.data;
  // Seed the editable sections from the note exactly once (adjusting state
  // during render); afterwards the text is clinician-owned.
  if (note && sections === null) setSections(parseSections(note.body ?? ""));

  const body = useMemo(() => SECTIONS
    .map((s) => `${s}\n${(sections?.[s] ?? "").trim()}`)
    .join("\n\n"), [sections]);
  const dirty = !!note && body.trim() !== String(note.body ?? "").trim();
  const approved = note?.status === "approved" || note?.status === "exported";

  const save = async (status: string) => {
    if (!note) return;
    setBusy(true); setError(null);
    try {
      await repo.upsertNote({ ...note, body, status, updatedAt: nowIso() });
      if (status === "approved") await repo.updateNoteStatus(id, "approved", app.profileId ?? "clinician");
      setSaved(true);
      await queryClient.invalidateQueries({ queryKey: ["note", id] });
      await queryClient.invalidateQueries({ queryKey: ["notes", scopeId] });
      if (status === "approved") router.push({ pathname: "/(doctor)/approval-export", params: { id } } as any);
    } catch (err) { setError(errorMessage(err, "Could not save this note.")); }
    finally { setBusy(false); }
  };

  if (!id) return (
    <Screen title={t("doctor.soapEditor", "SOAP editor")}>
      <EmptyState
        icon="note"
        title={t("doctor.noNoteSelected", "No note selected")}
        body={t("doctor.noNoteBody", "Open a draft from the review queue.")}
        actionLabel={t("doctor.reviewQueue", "Review queue")}
        onAction={() => router.push("/(doctor)/review-queue" as any)}
      />
    </Screen>
  );
  if (noteQuery.isLoading || sections === null) return (
    <Screen title={t("doctor.soapEditor", "SOAP editor")}><SkeletonCard lines={4} /><SkeletonCard lines={4} /></Screen>
  );
  if (noteQuery.isError || !note) return (
    <Screen title={t("doctor.soapEditor", "SOAP editor")}>
      <ErrorState body={errorMessage(noteQuery.error, "Note not found.")} onRetry={() => noteQuery.refetch()} />
    </Screen>
  );

  return (
    <Screen
      eyebrow={t("doctor.clinicalDocumentation", "Clinical documentation")}
      title={t("doctor.soapEditor", "SOAP editor")}
      subtitle={`${titleCase(note.kind)} · ${titleCase(note.status)} · ${t("doctor.updated", "Updated")} ${formatDateTime(note.updatedAt)}`}
      footer={!approved ? (
        <>
          <Button
            label={t("doctor.approveExport", "Approve and export")}
            icon="shield"
            loading={busy}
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
        title={t("doctor.sections", "Note sections")}
        subtitle={approved
          ? t("doctor.lockedApproved", "Approved notes are locked. Reopen from the review queue to amend.")
          : t("doctor.sectionsSub", "Each section is clinician-owned text. Edit freely.")}
        count={SECTIONS.length}
      />

      {SECTIONS.map((section, index) => (
        <Card key={section} variant={approved ? "muted" : "default"}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75] }}>
            <View style={{
              width: 28, height: 28, borderRadius: 8, backgroundColor: theme.accentSoft,
              alignItems: "center", justifyContent: "center",
            }}>
              <Text style={{ ...textStyles.caption4, color: theme.accent, fontFamily: fontFace.semibold }}>
                {section.charAt(0)}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
                {`${index + 1} / ${SECTIONS.length} · ${SECTION_HINT[section]}`}
              </Text>
            </View>
          </View>
          <TextField
            label={t(`doctor.soap.${section.toLowerCase()}`, section)}
            value={sections[section]}
            multiline
            editable={!approved}
            onChangeText={(v) => { setSections((prev) => ({ ...(prev ?? {}), [section]: v })); setSaved(false); }}
            placeholder={section === "Assessment"
              ? t("doctor.assessmentPlaceholder", "Your clinical assessment. The model does not diagnose.")
              : section === "Plan"
                ? t("doctor.planPlaceholder", "Your plan. The model does not prescribe.")
                : ""}
          />
        </Card>
      ))}

      {error ? (
        <Banner tone="danger" icon="alert-circle" title={t("doctor.saveFailed", "Could not save this note")} body={error} />
      ) : null}
    </Screen>
  );
}
