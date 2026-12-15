import React, { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { spacing, textStyles } from "@medora/design-system";
import { Badge, Button, Card, EmptyState, ErrorState, Screen, TextField } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { nowIso, repo, useApp, usePatientScope } from "../../src/features/hooks";
import { confirmAction, LoadingRows } from "../../src/features/common";
import { errorMessage, formatDateTime, titleCase } from "../../src/features/format";

const SECTIONS = ["Subjective", "Objective", "Assessment", "Plan"] as const;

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

  if (!id) return <Screen title={t("doctor.soapEditor", "SOAP editor")}><EmptyState title={t("doctor.noNoteSelected", "No note selected")} body={t("doctor.noNoteBody", "Open a draft from the review queue.")} actionLabel={t("doctor.reviewQueue", "Review queue")} onAction={() => router.push("/(doctor)/review-queue" as any)} /></Screen>;
  if (noteQuery.isLoading || sections === null) return <Screen title={t("doctor.soapEditor", "SOAP editor")}><LoadingRows rows={4} /></Screen>;
  if (noteQuery.isError || !note) return <Screen title={t("doctor.soapEditor", "SOAP editor")}><ErrorState body={errorMessage(noteQuery.error, "Note not found.")} onRetry={() => noteQuery.refetch()} /></Screen>;

  return (
    <Screen title={t("doctor.soapEditor", "SOAP editor")}
      subtitle={`${titleCase(note.kind)} · ${titleCase(note.status)} · ${t("doctor.updated", "Updated")} ${formatDateTime(note.updatedAt)}`}>
      <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap" }}>
        <Badge label={note.status === "ai_draft" ? t("doctor.aiDraftBadge", "AI draft — not official") : titleCase(note.status)}
          tone={approved ? "success" : "warning"} />
        {(note.sourceIds ?? []).length ? <Badge label={`${note.sourceIds.length} ${t("chat.sources", "sources")}`} tone="accent" /> : null}
        {dirty ? <Badge label={t("doctor.unsaved", "Unsaved edits")} tone="warning" /> : null}
        {saved && !dirty ? <Badge label={t("doctor.saved", "Saved")} tone="success" /> : null}
      </View>
      {(note.sourceIds ?? []).length ? (
        <Card>
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
            {t("doctor.sourceIds", "Source IDs")}: {note.sourceIds.join(", ")}
          </Text>
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
            {t("doctor.verifySources", "Verify each claim against its source document before approving.")}
          </Text>
        </Card>
      ) : null}
      {SECTIONS.map((section) => (
        <TextField key={section} label={t(`doctor.soap.${section.toLowerCase()}`, section)}
          value={sections[section]} multiline editable={!approved}
          onChangeText={(v) => { setSections((prev) => ({ ...(prev ?? {}), [section]: v })); setSaved(false); }}
          placeholder={section === "Assessment"
            ? t("doctor.assessmentPlaceholder", "Your clinical assessment — the model does not diagnose")
            : section === "Plan"
              ? t("doctor.planPlaceholder", "Your plan — the model does not prescribe")
              : ""} />
      ))}
      {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
      {!approved ? (
        <>
          <Button label={t("doctor.saveEdits", "Save clinician edits")} variant="secondary" loading={busy}
            disabled={!dirty} onPress={() => save("clinician_edited")} />
          <Button label={t("doctor.approveExport", "Approve and export")} loading={busy}
            onPress={() => confirmAction(
              t("doctor.approveTitle", "Approve this draft?"),
              t("doctor.approveBody", "Approval signs this note under your clinician account. Only approved notes can be exported as an official record."),
              t("doctor.approve", "Approve"), () => save("approved"))} />
        </>
      ) : (
        <Button label={t("doctor.openExport", "Open approval and export")}
          onPress={() => router.push({ pathname: "/(doctor)/approval-export", params: { id } } as any)} />
      )}
    </Screen>
  );
}
