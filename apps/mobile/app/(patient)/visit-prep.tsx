import React, { useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { POLICY_VERSION } from "@medora/medical-policy";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, Screen, SectionTitle, TextField, ToggleRow } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import {
  aiService, newId, nowIso, repo, runAi, useApp, useMedications,
  useObservations, usePatientScope,
} from "../../src/features/hooks";
import { AiResultView, EngineBanner, shareText } from "../../src/features/common";
import { errorMessage } from "../../src/features/format";
import type { AiResult } from "../../src/shared/types";

export default function VisitPrep() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const observations = useObservations(scopeId);
  const medications = useMedications(scopeId);
  const queryClient = useQueryClient();
  const [concern, setConcern] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AiResult | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checklist, setChecklist] = useState<Record<string, boolean>>({});

  const confirmed = (observations.data ?? []).filter((o: any) => o.validationState === "confirmed");
  const checklistItems = [
    t("visitPrep.c1", "Bring your medication list"),
    t("visitPrep.c2", "Bring recent lab reports"),
    t("visitPrep.c3", "Note symptoms and when they started"),
    t("visitPrep.c4", "Write down allergies"),
    t("visitPrep.c5", "Prepare insurance or referral documents"),
  ];

  const generate = async () => {
    setBusy(true); setResult(null); setSaved(false); setError(null);
    try {
      setResult(await runAi(() => aiService.visitQuestions({
        role: app.role, locale: app.locale, patientScope: scopeId,
        observations: confirmed, concerns: concern.trim() || undefined, modelId: app.modelId ?? undefined,
      })));
    } finally { setBusy(false); }
  };

  const questionsText = (): string | null => {
    if (result?.status !== "ok" || result.output.kind !== "visit_questions") return null;
    return result.output.items.map((item, i) => `${i + 1}. ${item.question}\n   Why: ${item.why}`).join("\n");
  };

  const save = async () => {
    const body = questionsText();
    if (!body) return;
    setError(null);
    try {
      await repo.upsertNote({
        id: newId(), patientScope: scopeId, kind: "visit_questions", body,
        status: "ai_draft", sourceIds: result?.status === "ok" ? result.output.sourceIds : [],
        policyVersion: POLICY_VERSION, createdAt: nowIso(), updatedAt: nowIso(),
      });
      setSaved(true);
      await queryClient.invalidateQueries({ queryKey: ["notes", scopeId] });
    } catch (err) { setError(errorMessage(err, "Could not save these questions.")); }
  };

  return (
    <Screen title={t("visitPrep.title", "Prepare your visit")}
      subtitle={t("visitPrep.subtitle", "Questions grounded in your confirmed values and medication list — to discuss with your clinician, not a diagnosis.")}>
      <Card>
        <Badge label={`${confirmed.length} ${t("visitPrep.values", "confirmed values")} · ${(medications.data ?? []).length} ${t("visitPrep.meds", "medications")}`} tone="accent" />
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
          {t("visitPrep.grounding", "Only confirmed values are used. Unconfirmed OCR values are never sent to the model.")}
        </Text>
      </Card>
      <TextField label={t("visitPrep.concern", "Main concern (optional)")} value={concern} onChangeText={setConcern}
        placeholder={t("visitPrep.concernPlaceholder", "e.g. Review my latest blood tests and blood pressure medicine")}
        multiline />
      <EngineBanner compact />
      <Button label={t("visitPrep.generate", "Generate visit questions")} loading={busy} onPress={generate} />
      <AiResultView result={result} />
      {questionsText() ? (
        <>
          {saved ? <Badge label={t("visitPrep.saved", "Saved to your records")} tone="success" /> : null}
          {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
          <Button label={t("visitPrep.save", "Save questions")} variant="secondary" disabled={saved} onPress={save} />
          <Button label={t("visitPrep.share", "Share questions")} variant="secondary"
            onPress={() => shareText(t("visitPrep.title", "Prepare your visit"), questionsText() ?? "")} />
        </>
      ) : null}

      <SectionTitle title={t("visitPrep.checklist", "Visit checklist")} />
      {checklistItems.map((item) => (
        <ToggleRow key={item} title={item} value={!!checklist[item]}
          onValueChange={(v) => setChecklist((prev) => ({ ...prev, [item]: v }))} />
      ))}
      <Button label={t("visitPrep.appointments", "Appointments")} variant="secondary"
        onPress={() => router.push("/(shared)/appointments" as any)} />
    </Screen>
  );
}
