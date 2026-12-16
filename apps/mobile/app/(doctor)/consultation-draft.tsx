import React, { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { POLICY_VERSION } from "@medora/medical-policy";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  plural,
  Badge, Banner, Button, Card, Screen, SectionHeader, SegmentedControl, TextField,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import {
  aiService, newId, nowIso, repo, runAi, useApp,
  useObservations, usePatientScope,
} from "../../src/features/hooks";
import { AiResultView, EngineBanner } from "../../src/features/common";
import { errorMessage } from "../../src/features/format";
import type { AiResult } from "../../src/shared/types";

const schema = z.object({
  encounterText: z.string().min(10, "Add brief encounter notes (at least 10 characters)"),
  focus: z.string().optional(),
});
type FormValues = z.infer<typeof schema>;
type DraftKind = "soap" | "visit_summary";

export default function ConsultationDraft() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId, current } = usePatientScope();
  const observations = useObservations(scopeId);
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<DraftKind>("soap");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AiResult | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { control, handleSubmit, formState } = useForm<FormValues>({
    resolver: zodResolver(schema), defaultValues: { encounterText: "", focus: "" },
  });
  const confirmed = (observations.data ?? []).filter((o: any) => o.validationState === "confirmed");

  const generate = async (values: FormValues) => {
    setBusy(true); setResult(null); setSavedId(null); setError(null);
    try {
      const notesText = [values.focus?.trim() ? `Focus: ${values.focus.trim()}` : "", values.encounterText.trim()]
        .filter(Boolean).join("\n\n");
      setResult(await runAi(() => kind === "soap"
        ? aiService.soapDraft({ role: app.role, locale: app.locale, patientScope: scopeId, observations: confirmed, encounterText: notesText, modelId: app.modelId ?? undefined })
        : aiService.clinicianSummary({ role: app.role, locale: app.locale, patientScope: scopeId, observations: confirmed, notesText, modelId: app.modelId ?? undefined })));
    } finally { setBusy(false); }
  };

  const body = (): string | null => {
    if (result?.status !== "ok") return null;
    const o = result.output;
    if (o.kind === "note_draft") return o.items.map((i) => `${i.section}\n${i.body}`).join("\n\n");
    if (o.kind === "explanation") return [o.summary, ...o.items.map((i) => `${i.title}\n${i.body}`)].join("\n\n");
    return o.summary;
  };

  const save = async () => {
    const text = body();
    if (!text || result?.status !== "ok") return;
    setError(null);
    try {
      const id = newId();
      await repo.upsertNote({
        id, patientScope: scopeId, kind, body: text, status: "ai_draft",
        sourceIds: result.output.sourceIds, policyVersion: POLICY_VERSION,
        createdAt: nowIso(), updatedAt: nowIso(),
      });
      setSavedId(id);
      await queryClient.invalidateQueries({ queryKey: ["notes", scopeId] });
    } catch (err) { setError(errorMessage(err, "Could not save this draft.")); }
  };

  const hasDraft = !!body();
  const sourceIds: string[] = result?.status === "ok" ? (result.output.sourceIds ?? []) : [];

  return (
    <Screen
      eyebrow={t("doctor.draft", "Draft")}
      title={t("doctor.consultation", "Consultation draft")}
      subtitle={`${current ? `${current.displayName} · ` : ""}${t("doctor.consultationSub", "Draft from your encounter notes and confirmed records. You review, edit and approve before anything is official.")}`}
      footer={
        <>
          <Button
            label={t("doctor.generate", "Generate draft")}
            icon="sparkle"
            loading={busy}
            onPress={handleSubmit(generate)}
          />
          {hasDraft ? (
            <Button
              label={savedId ? t("doctor.draftSaved", "Draft saved, awaiting your review") : t("doctor.saveDraft", "Save as draft")}
              variant="secondary"
              icon={savedId ? "check-circle" : "download"}
              disabled={!!savedId}
              onPress={save}
            />
          ) : null}
        </>
      }
    >
      <SectionHeader
        title={t("doctor.draftKind", "Draft type")}
        subtitle={`${plural(confirmed.length, t("visitPrep.valueOne", "confirmed value"), t("visitPrep.values", "confirmed values"))} · ${t("doctor.scope", "Scope")}: ${current?.displayName ?? t("doctor.noActivePatient", "No active patient")}`}
      />
      <SegmentedControl<DraftKind>
        accessibilityLabel={t("doctor.draftKind", "Draft type")}
        value={kind}
        onChange={setKind}
        options={[
          { label: t("doctor.taskSoap", "SOAP draft"), value: "soap", icon: "note" },
          { label: t("doctor.taskSummary", "Visit summary"), value: "visit_summary", icon: "document" },
        ]}
      />

      <Card>
        <Controller control={control} name="encounterText" render={({ field }) => (
          <TextField
            label={t("doctor.encounterText", "Encounter notes")}
            value={field.value}
            onChangeText={field.onChange}
            error={formState.errors.encounterText?.message}
            multiline
            icon="edit"
            placeholder={t("doctor.encounterPlaceholder", "Subjective findings, examination, your assessment prompts…")}
            helper={t("doctor.encounterHelper", "Your words stay the source of truth. The model structures; it does not diagnose or prescribe.")}
          />
        )} />
        <Controller control={control} name="focus" render={({ field }) => (
          <TextField
            label={t("doctor.focus", "Focus (optional)")}
            value={field.value ?? ""}
            onChangeText={field.onChange}
            icon="search"
            placeholder={t("doctor.focusPlaceholder", "e.g. Diabetes review")}
          />
        )} />
      </Card>

      <EngineBanner compact />

      {result ? (
        <Banner
          tone="warning"
          icon="shield"
          title={t("doctor.aiDraftProvenance", "AI-generated draft. Requires clinician review.")}
          body={t("doctor.aiDraftProvenanceBody", "This is not an official record. Edit it, verify every claim against its source, then sign approval before export.")}
        />
      ) : null}

      <AiResultView result={result} />

      {sourceIds.length ? (
        <Card variant="muted">
          <Text style={{ ...textStyles.caption4, color: theme.textMuted, fontFamily: fontFace.medium, letterSpacing: 0.6 }}>
            {t("doctor.sourceIds", "Source IDs").toUpperCase()}
          </Text>
          <View style={{ flexDirection: "row", gap: spacing[50], flexWrap: "wrap" }}>
            {sourceIds.map((sid) => (
              <Badge key={sid} label={sid} tone="accent" icon="document" />
            ))}
          </View>
          <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {t("doctor.verifySources", "Verify each claim against its source document before approving.")}
          </Text>
        </Card>
      ) : null}

      {hasDraft ? (
        <View style={{ gap: spacing[100] }}>
          {savedId ? (
            <Banner
              tone="warning"
              icon="clock"
              title={t("doctor.draftSaved", "Draft saved, awaiting your review")}
              body={t("doctor.draftSavedBody", "Nothing is exported until you edit and approve the note.")}
            />
          ) : null}
          {savedId ? (
            <Button
              label={t("doctor.openEditor", "Open in editor")}
              icon="edit"
              onPress={() => router.push({ pathname: "/(doctor)/soap-editor", params: { id: savedId } } as any)}
            />
          ) : null}
        </View>
      ) : null}

      {error ? (
        <Banner tone="danger" icon="alert-circle" title={t("doctor.saveFailed", "Could not save this draft")} body={error} />
      ) : null}
    </Screen>
  );
}
