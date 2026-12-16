import React, { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { flagObservation } from "@medora/contracts";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  plural,
  Badge, Banner, Button, Card, EmptyState, ProgressBar, Screen, SectionHeader,
  SummaryBanner, TextField, ToggleRow,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import {
  aiService, clearCandidates, documentPipeline, newId, repo, runAi,
  takeCandidates, useApp, usePatientScope,
} from "../../src/features/hooks";
import { AiResultView, EngineBanner, LoadingRows } from "../../src/features/common";
import { errorMessage, flagLabel, flagTone, referenceRangeText } from "../../src/features/format";
import type { AiResult, ExtractedCandidate } from "../../src/shared/types";

interface Row extends ExtractedCandidate { confirmed: boolean; rejected: boolean; }

export default function ExtractionReview() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const params = useLocalSearchParams<{ documentId?: string; manual?: string }>();
  const documentId = params.documentId ?? "";
  const isManual = params.manual === "1";
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [explaining, setExplaining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<any[] | null>(null);
  const [result, setResult] = useState<AiResult | null>(null);
  const [newName, setNewName] = useState("");
  const [newValue, setNewValue] = useState("");
  const [newUnit, setNewUnit] = useState("");

  const docQuery = useQuery({
    queryKey: ["document", documentId],
    queryFn: async () => (isManual ? null : repo.getDocument(documentId)),
    enabled: !!documentId && !isManual,
  });
  const existingObs = useQuery({
    queryKey: ["documentObservations", documentId],
    queryFn: async () => (isManual ? [] : (await repo.listObservationsForDocument(documentId)) ?? []),
    enabled: !!documentId,
  });

  // Seed the editable rows exactly once, adjusting state during render:
  // stashed OCR candidates win, otherwise the stored observations once the
  // query lands. After seeding, rows are user-owned and never re-seeded.
  if (rows === null) {
    const cached = takeCandidates(documentId);
    if (cached) {
      setRows(cached.map((c) => ({ ...c, confirmed: false, rejected: false })));
    } else if (existingObs.data) {
      setRows((existingObs.data as any[])
        .filter((o) => o.validationState !== "rejected")
        .map((o) => ({
          tempId: o.id, name: o.name, value: o.value, unit: o.unit,
          referenceLow: o.referenceLow, referenceHigh: o.referenceHigh,
          page: o.sourceSpan?.page ?? 0, sourceText: o.sourceSpan?.text ?? "",
          confirmed: o.validationState === "confirmed", rejected: false,
        })));
    }
  }

  const active = useMemo(() => (rows ?? []).filter((r) => !r.rejected), [rows]);
  const confirmedCount = active.filter((r) => r.confirmed).length;
  const allDecided = active.length > 0 && active.every((r) => r.confirmed);
  const invalid = active.some((r) => !r.name.trim() || !r.unit.trim() || !Number.isFinite(r.value));

  const patch = (tempId: string, change: Partial<Row>) =>
    setRows((prev) => (prev ?? []).map((r) => (r.tempId === tempId ? { ...r, ...change } : r)));

  const addManual = () => {
    const value = Number(newValue);
    if (!newName.trim() || !newUnit.trim() || !Number.isFinite(value)) {
      setError(t("review.manualInvalid", "Enter a name, a numeric value and a unit exactly as printed."));
      return;
    }
    setError(null);
    setRows((prev) => [...(prev ?? []), {
      tempId: newId(), name: newName.trim(), value, unit: newUnit.trim(),
      page: 0, sourceText: "Entered manually", confirmed: false, rejected: false,
    }]);
    setNewName(""); setNewValue(""); setNewUnit("");
  };

  const save = async () => {
    if (!allDecided || invalid) return;
    setBusy(true); setError(null);
    try {
      const candidates: ExtractedCandidate[] = active.map(({ confirmed, rejected, ...c }) => c);
      const observations = await documentPipeline.confirmCandidates({
        documentId, patientScope: scopeId, candidates,
      });
      setSaved(observations ?? []);
      clearCandidates(documentId);
      await queryClient.invalidateQueries({ queryKey: ["observations", scopeId] });
      await queryClient.invalidateQueries({ queryKey: ["documents", scopeId] });
      await queryClient.invalidateQueries({ queryKey: ["documentObservations", documentId] });
    } catch (err) {
      setError(errorMessage(err, "Could not save confirmed values."));
    } finally { setBusy(false); }
  };

  const explain = async () => {
    const observations = saved ?? [];
    if (observations.length === 0) return;
    setExplaining(true); setResult(null);
    try {
      const res = await runAi(() => aiService.explainObservations({
        role: app.role, locale: app.locale, patientScope: scopeId,
        observations, documentTitle: docQuery.data?.title, modelId: app.modelId ?? undefined,
      }));
      setResult(res);
    } finally { setExplaining(false); }
  };

  if (!documentId) {
    return (
      <Screen title={t("review.title", "Confirm extracted values")}>
        <EmptyState
          icon="clipboard"
          title={t("review.missing", "No document selected")}
          body={t("review.missingBody", "Scan or import a report first; extracted values appear here for confirmation.")}
          actionLabel={t("home.scan", "Scan a report")}
          onAction={() => router.push("/(patient)/scanner" as any)}
        />
      </Screen>
    );
  }

  const footerHint = active.length === 0
    ? t("review.footerEmpty", "Add at least one value before saving.")
    : invalid
      ? t("review.footerInvalid", "Complete every test name, value and unit.")
      : !allDecided
        ? t("review.footerPending", "Confirm each remaining value to enable saving.")
        : t("review.footerReady", "All values confirmed. Save to record your provenance.");

  const footer = !saved ? (
    <View style={{ gap: spacing[75] }}>
      <Text style={{ ...textStyles.caption5, color: allDecided && !invalid ? theme.success : theme.textMuted, fontFamily: fontFace.regular }}>
        {`${confirmedCount}/${active.length} ${t("review.confirmedCount", "confirmed")} · ${footerHint}`}
      </Text>
      <Button
        label={t("review.save", "Save confirmed values")}
        icon="check-circle"
        loading={busy}
        disabled={!allDecided || invalid}
        onPress={save}
      />
    </View>
  ) : undefined;

  return (
    <Screen
      title={t("review.title", "Confirm extracted values")}
      subtitle={t("review.subtitle", "Mandatory: check every value against the original report. Nothing is explained until you confirm each value yourself.")}
      footer={footer}
    >
      <Banner
        tone="warning"
        icon="shield"
        title={t("review.gateTitle", "Confirm every value before explanation")}
        body={t("review.gateBody", "OCR can misread numbers. Check each value against the original report, correct it if needed, then confirm it. Values are flagged only by the deterministic range printed on the report. Medora never diagnoses. Editing a value un-confirms it.")}
      />

      {docQuery.data?.title ? (
        <SummaryBanner
          eyebrow={t("review.sourceDocument", "Source document")}
          title={docQuery.data.title}
          icon="document"
          tone="accent"
          meta={[`${confirmedCount}/${active.length} ${t("review.confirmedCount", "confirmed")}`]}
        />
      ) : null}

      {active.length > 0 ? (
        <ProgressBar
          value={active.length ? confirmedCount / active.length : 0}
          label={t("review.progressLabel", "Values confirmed")}
        />
      ) : null}

      {rows === null ? <LoadingRows rows={3} />
        : active.length === 0 ? (
          <EmptyState
            icon="clipboard"
            title={t("review.emptyTitle", "No values to confirm")}
            body={t("review.emptyBody", "No lab values were extracted from this document. Add values manually below exactly as printed, or re-scan with the reference ranges visible.")}
          />
        ) : active.map((row) => {
          const flag = flagObservation(row);
          return (
            <Card
              key={row.tempId}
              style={{ borderColor: row.confirmed ? theme.success : theme.border }}
            >
              <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap", alignItems: "center" }}>
                <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: fontFace.semibold, flex: 1 }}>
                  {row.name}
                </Text>
                <Badge label={flagLabel(flag)} tone={flagTone(flag)} />
                {row.confidence !== undefined ? <Badge label={`OCR ${Math.round(row.confidence * 100)}%`} tone="neutral" /> : null}
              </View>
              <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
                {referenceRangeText(row.referenceLow, row.referenceHigh, row.unit)}
                {row.sourceText ? ` · ${t("review.source", "Source")}: "${row.sourceText}" (${t("review.page", "page")} ${row.page + 1})` : ""}
              </Text>
              <View style={{ flexDirection: "row", gap: spacing[100] }}>
                <View style={{ flex: 1 }}>
                  <TextField
                    label={t("review.value", "Value")}
                    value={String(row.value)}
                    onChangeText={(v) => patch(row.tempId, { value: Number(v), confirmed: false })}
                    keyboardType="decimal-pad"
                    autoCapitalize="none"
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <TextField
                    label={t("review.unit", "Unit")}
                    value={row.unit}
                    onChangeText={(v) => patch(row.tempId, { unit: v, confirmed: false })}
                    autoCapitalize="none"
                  />
                </View>
              </View>
              <ToggleRow
                title={t("review.confirmOne", "This value matches the original report")}
                subtitle={t("review.confirmOneSub", "Required for every value. Editing a value un-confirms it.")}
                value={row.confirmed}
                onValueChange={(v) => patch(row.tempId, { confirmed: v })}
                icon={row.confirmed ? "check-circle" : "clipboard"}
              />
              <Button
                label={t("review.reject", "Reject this value")}
                variant="ghost"
                icon="trash"
                size="sm"
                onPress={() => patch(row.tempId, { rejected: true, confirmed: false })}
              />
            </Card>
          );
        })}

      <SectionHeader
        title={t("review.addTitle", "Add a value manually")}
        subtitle={t("review.addSub", "Enter values exactly as printed on the report.")}
      />
      <Card>
        <TextField label={t("review.name", "Test name")} value={newName} onChangeText={setNewName} autoCapitalize="words" />
        <View style={{ flexDirection: "row", gap: spacing[100] }}>
          <View style={{ flex: 1 }}>
            <TextField label={t("review.value", "Value")} value={newValue} onChangeText={setNewValue} keyboardType="decimal-pad" autoCapitalize="none" />
          </View>
          <View style={{ flex: 1 }}>
            <TextField label={t("review.unit", "Unit")} value={newUnit} onChangeText={setNewUnit} autoCapitalize="none" placeholder="mg/dL" />
          </View>
        </View>
        <Button label={t("review.add", "Add value")} variant="secondary" icon="plus" onPress={addManual} />
      </Card>

      {error ? <Banner tone="danger" icon="alert-circle" body={error} /> : null}

      {saved ? (
        <Card variant="accent">
          <Badge label={t("review.saved", "Values confirmed and saved")} tone="success" icon="check-circle" />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
            {plural(saved.length, t("review.savedBodyOne", "value saved with your confirmation as provenance."), t("review.savedBody", "values saved with your confirmation as provenance."))}
          </Text>
          <Button label={t("review.explain", "Explain in plain language")} icon="sparkle" loading={explaining} onPress={explain} />
          <Button
            label={t("preview.labResults", "Lab results and trends")}
            variant="secondary"
            icon="lab"
            onPress={() => router.push("/(patient)/lab-results" as any)}
          />
        </Card>
      ) : null}
      {saved ? <EngineBanner compact /> : null}
      <AiResultView result={result} />
    </Screen>
  );
}
