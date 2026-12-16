import React, { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { POLICY_VERSION } from "@medora/medical-policy";
import { flagObservation } from "@medora/contracts";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Banner, Button, Card, ProgressBar, Screen, SectionHeader, SummaryBanner,
  TextField, ToggleRow,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import {
  aiService, newId, nowIso, repo, runAi, useApp, useMedications,
  useObservations, usePatientScope,
} from "../../src/features/hooks";
import { AiResultView, EngineBanner, LoadingRows, shareText } from "../../src/features/common";
import { errorMessage, flagLabel, flagTone } from "../../src/features/format";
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
  const meds: any[] = medications.data ?? [];
  const checklistItems = [
    t("visitPrep.c1", "Bring your medication list"),
    t("visitPrep.c2", "Bring recent lab reports"),
    t("visitPrep.c3", "Note symptoms and when they started"),
    t("visitPrep.c4", "Write down allergies"),
    t("visitPrep.c5", "Prepare insurance or referral documents"),
  ];
  const checkedCount = checklistItems.filter((item) => checklist[item]).length;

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

  const summaryLoading = observations.isLoading || medications.isLoading;

  return (
    <Screen
      title={t("visitPrep.title", "Prepare your visit")}
      subtitle={t("visitPrep.subtitle", "Questions grounded in your confirmed values and medication list — to discuss with your clinician, not a diagnosis.")}
    >
      <SummaryBanner
        eyebrow={t("visitPrep.eyebrow", "Pre-visit summary")}
        title={t("visitPrep.summaryTitle", "What your clinician will see")}
        subtitle={t("visitPrep.grounding", "Only confirmed values are used. Unconfirmed OCR values are never sent to the model.")}
        icon="clipboard"
        tone="accent"
        meta={[
          { label: t("visitPrep.mValues", "Confirmed values"), value: String(confirmed.length) },
          { label: t("visitPrep.mMeds", "Medications"), value: String(meds.length) },
        ]}
      />

      {summaryLoading ? <LoadingRows rows={2} /> : (
        <>
          <Card>
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75] }}>
              <SectionHeader
                title={t("visitPrep.valuesTitle", "Confirmed values")}
                count={confirmed.length}
                style={{ flex: 1 }}
              />
              <Button
                label={t("visitPrep.openLabs", "Labs")}
                variant="ghost"
                size="sm"
                onPress={() => router.push("/(patient)/lab-results" as any)}
              />
            </View>
            {confirmed.length === 0 ? (
              <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
                {t("visitPrep.noValues", "No confirmed values yet. Confirm extracted OCR values first; unconfirmed values are never used.")}
              </Text>
            ) : (
              <View style={{ gap: spacing[75] }}>
                {confirmed.slice(0, 4).map((o: any) => {
                  const flag = flagObservation(o);
                  return (
                    <View key={o.id} style={{ flexDirection: "row", alignItems: "center", gap: spacing[75], flexWrap: "wrap" }}>
                      <Text style={{ ...textStyles.body5, color: theme.text, fontFamily: fontFace.medium, flex: 1 }}>
                        {`${o.name}: ${o.value} ${o.unit}`}
                      </Text>
                      <Badge label={flagLabel(flag)} tone={flagTone(flag)} />
                    </View>
                  );
                })}
              </View>
            )}
          </Card>

          <Card>
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75] }}>
              <SectionHeader
                title={t("visitPrep.medsTitle", "Medications")}
                count={meds.length}
                style={{ flex: 1 }}
              />
              <Button
                label={t("visitPrep.openMeds", "List")}
                variant="ghost"
                size="sm"
                onPress={() => router.push("/(patient)/medications" as any)}
              />
            </View>
            {meds.length === 0 ? (
              <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
                {t("visitPrep.noMeds", "No medications added yet. Add them from the Medications tab so they appear here.")}
              </Text>
            ) : (
              <View style={{ gap: spacing[75] }}>
                {meds.slice(0, 4).map((m: any) => (
                  <View key={m.id} style={{ gap: spacing[25] }}>
                    <Text style={{ ...textStyles.body5, color: theme.text, fontFamily: fontFace.medium }}>
                      {`${m.name}${m.strength ? ` ${m.strength}` : ""}`}
                    </Text>
                    {m.scheduleText ? (
                      <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
                        {m.scheduleText}
                      </Text>
                    ) : null}
                  </View>
                ))}
              </View>
            )}
          </Card>
        </>
      )}

      <SectionHeader
        title={t("visitPrep.questionsTitle", "Questions for your clinician")}
        icon="sparkle"
        subtitle={t("visitPrep.questionsSub", "Enter your main concern, then generate questions grounded in your confirmed records.")}
      />
      <TextField
        label={t("visitPrep.concern", "Main concern (optional)")}
        value={concern}
        onChangeText={setConcern}
        placeholder={t("visitPrep.concernPlaceholder", "e.g. Review my latest blood tests and blood pressure medicine")}
        multiline
      />
      <EngineBanner compact />
      <Button
        label={t("visitPrep.generate", "Generate visit questions")}
        icon="sparkle"
        loading={busy}
        onPress={generate}
      />
      <AiResultView result={result} />
      {questionsText() ? (
        <>
          {saved ? <Badge label={t("visitPrep.saved", "Saved to your records")} tone="success" icon="check-circle" /> : null}
          {error ? <Banner tone="danger" icon="alert-circle" body={error} /> : null}
          <Button
            label={t("visitPrep.save", "Save questions")}
            variant="secondary"
            icon="check-circle"
            disabled={saved}
            onPress={save}
          />
          <Button
            label={t("visitPrep.share", "Share questions")}
            variant="secondary"
            icon="share"
            onPress={() => shareText(t("visitPrep.title", "Prepare your visit"), questionsText() ?? "")}
          />
        </>
      ) : null}

      <SectionHeader
        title={t("visitPrep.checklist", "Visit checklist")}
        icon="checklist"
        count={`${checkedCount}/${checklistItems.length}`}
      />
      <ProgressBar
        value={checklistItems.length ? checkedCount / checklistItems.length : 0}
        label={t("visitPrep.checklistProgress", "Checklist complete")}
      />
      <View style={{ gap: spacing[100] }}>
        {checklistItems.map((item) => (
          <ToggleRow
            key={item}
            title={item}
            value={!!checklist[item]}
            onValueChange={(v) => setChecklist((prev) => ({ ...prev, [item]: v }))}
          />
        ))}
      </View>

      <Button
        label={t("visitPrep.appointments", "Appointments")}
        variant="secondary"
        icon="calendar"
        onPress={() => router.push("/(shared)/appointments" as any)}
      />
    </Screen>
  );
}
