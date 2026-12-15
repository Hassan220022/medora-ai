import React, { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { POLICY_VERSION } from "@medora/medical-policy";
import { spacing, textStyles } from "@medora/design-system";
import { Badge, Button, Card, EmptyState, Screen, SectionTitle, SegmentedControl, TextField } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import {
  aiService, newId, nowIso, repo, runAi, useApp, useDocuments,
  useMedications, useObservations, usePatientScope,
} from "../../src/features/hooks";
import { AiResultView, EngineBanner } from "../../src/features/common";
import { errorMessage } from "../../src/features/format";
import type { AiResult } from "../../src/shared/types";

type Task = "summary" | "soap" | "questions";

export default function Workspace() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId, current } = usePatientScope();
  const observations = useObservations(scopeId);
  const medications = useMedications(scopeId);
  const documents = useDocuments(scopeId);
  const queryClient = useQueryClient();
  const [task, setTask] = useState<Task>("summary");
  const [context, setContext] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AiResult | null>(null);
  const [savedNoteId, setSavedNoteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const confirmed = (observations.data ?? []).filter((o: any) => o.validationState === "confirmed");

  const generate = async () => {
    setBusy(true); setResult(null); setSavedNoteId(null); setError(null);
    try {
      const base = { role: app.role, locale: app.locale, patientScope: scopeId, modelId: app.modelId ?? undefined };
      const res = task === "summary"
        ? await runAi(() => aiService.clinicianSummary({ ...base, observations: confirmed, notesText: context.trim() || undefined }))
        : task === "soap"
          ? await runAi(() => aiService.soapDraft({ ...base, observations: confirmed, encounterText: context.trim() }))
          : await runAi(() => aiService.visitQuestions({ ...base, observations: confirmed, concerns: context.trim() || undefined }));
      setResult(res);
    } finally { setBusy(false); }
  };

  const draftBody = (): string | null => {
    if (result?.status !== "ok") return null;
    const o = result.output;
    if (o.kind === "note_draft") return o.items.map((i) => `${i.section}\n${i.body}`).join("\n\n");
    if (o.kind === "visit_questions") return o.items.map((i, idx) => `${idx + 1}. ${i.question}\nWhy: ${i.why}`).join("\n");
    if (o.kind === "explanation") return [o.summary, ...o.items.map((i) => `${i.title}\n${i.body}`)].join("\n\n");
    return o.summary;
  };

  const saveDraft = async () => {
    const body = draftBody();
    if (!body || result?.status !== "ok") return;
    setError(null);
    try {
      const id = newId();
      await repo.upsertNote({
        id, patientScope: scopeId,
        kind: task === "soap" ? "soap" : task === "questions" ? "visit_questions" : "visit_summary",
        body, status: "ai_draft", sourceIds: result.output.sourceIds,
        policyVersion: POLICY_VERSION, createdAt: nowIso(), updatedAt: nowIso(),
      });
      setSavedNoteId(id);
      await queryClient.invalidateQueries({ queryKey: ["notes", scopeId] });
    } catch (err) { setError(errorMessage(err, "Could not save this draft.")); }
  };

  return (
    <Screen title={t("tabs.workspace", "AI workspace")}
      subtitle={t("doctor.workspaceSub", "Source-grounded drafts for the current patient only. Every draft needs clinician review and approval.")}>
      {current ? (
        <ListPatientBanner name={current.displayName} synthetic={!!current.synthetic}
          onSwitch={() => router.push("/(doctor)/patients" as any)} />
      ) : (
        <EmptyState title={t("doctor.selectPatient", "Select a patient first")}
          body={t("doctor.selectPatientBody", "AI work is scoped to one patient at a time to prevent cross-patient leakage.")}
          actionLabel={t("tabs.patients", "Patients")} onAction={() => router.push("/(doctor)/patients" as any)} />
      )}
      <Card>
        <Badge label={`${confirmed.length} ${t("visitPrep.values", "confirmed values")} · ${(documents.data ?? []).length} ${t("tabs.records", "Records")} · ${(medications.data ?? []).length} ${t("visitPrep.meds", "medications")}`} tone="accent" />
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
          {t("doctor.workspaceGrounding", "Only confirmed values and retrieved sources are used. Without relevant sources the model abstains instead of inventing citations.")}
        </Text>
      </Card>
      <SegmentedControl<Task> accessibilityLabel={t("doctor.task", "AI task")} value={task} onChange={setTask}
        options={[
          { label: t("doctor.taskSummary", "Summary"), value: "summary" },
          { label: t("doctor.taskSoap", "SOAP draft"), value: "soap" },
          { label: t("doctor.taskQuestions", "Questions"), value: "questions" },
        ]} />
      <TextField label={task === "soap" ? t("doctor.encounterText", "Encounter notes") : t("doctor.context", "Clinical context (optional)")}
        value={context} onChangeText={setContext} multiline
        placeholder={task === "soap"
          ? t("doctor.encounterPlaceholder", "Subjective findings, examination, your assessment prompts…")
          : t("doctor.contextPlaceholder", "What should this draft focus on?")} />
      <EngineBanner compact />
      <Button label={t("doctor.generate", "Generate draft")} loading={busy}
        disabled={!current || (task === "soap" && !context.trim())} onPress={generate} />
      <AiResultView result={result} />
      {draftBody() ? (
        <View style={{ gap: spacing[100] }}>
          {savedNoteId ? <Badge label={t("doctor.draftSaved", "Draft saved — awaiting your review")} tone="warning" /> : null}
          {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
          <Button label={t("doctor.saveDraft", "Save as draft")} variant="secondary" disabled={!!savedNoteId} onPress={saveDraft} />
          {savedNoteId ? (
            <Button label={t("doctor.openReview", "Open in review queue")} variant="secondary"
              onPress={() => router.push("/(doctor)/review-queue" as any)} />
          ) : null}
        </View>
      ) : null}
      <SectionTitle title={t("doctor.shortcuts", "Shortcuts")} />
      <Button label={t("doctor.consultation", "Consultation draft")} variant="secondary"
        onPress={() => router.push("/(doctor)/consultation-draft" as any)} />
      <Button label={t("doctor.references", "Reference library")} variant="secondary"
        onPress={() => router.push("/(doctor)/reference-library" as any)} />
    </Screen>
  );
}

function ListPatientBanner({ name, synthetic, onSwitch }: { name: string; synthetic: boolean; onSwitch: () => void }) {
  const { t } = useTranslation();
  const { theme } = useTheme();
  return (
    <Card>
      <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>
        {t("doctor.currentPatient", "Current patient")}: {name}{synthetic ? " (SYNTHETIC)" : ""}
      </Text>
      <Button label={t("doctor.switchPatient", "Switch patient")} variant="ghost" onPress={onSwitch} />
    </Card>
  );
}
