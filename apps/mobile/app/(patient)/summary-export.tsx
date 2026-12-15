import React, { useMemo, useState } from "react";
import { Text } from "react-native";
import { useTranslation } from "react-i18next";
import { flagObservation } from "@medora/contracts";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, Screen, SectionTitle, ToggleRow } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import {
  aiService, repo, runAi, useApp, useDocuments, useEncounters,
  useMedications, useObservations, usePatientScope,
} from "../../src/features/hooks";
import { AiResultView, EngineBanner, shareText } from "../../src/features/common";
import { documentKindLabel, errorMessage, flagLabel, formatDate } from "../../src/features/format";
import type { AiResult } from "../../src/shared/types";
import * as vaultModule from "../../src/security/vault";

const vault: any = vaultModule as any;

export default function SummaryExport() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId, current } = usePatientScope();
  const documents = useDocuments(scopeId);
  const observations = useObservations(scopeId);
  const medications = useMedications(scopeId);
  const encounters = useEncounters(scopeId);
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AiResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exportedUri, setExportedUri] = useState<string | null>(null);

  const confirmed = (observations.data ?? []).filter((o: any) => o.validationState === "confirmed");

  const deterministicSummary = useMemo(() => {
    const lines: string[] = [
      `Medora AI summary — ${current?.displayName ?? "Patient"} — ${formatDate(new Date().toISOString())}`,
      "",
      "Confirmed lab values:",
      ...(confirmed.length ? confirmed.map((o: any) => `- ${o.name}: ${o.value} ${o.unit} (${flagLabel(flagObservation(o))})`) : ["- None confirmed yet"]),
      "",
      "Medications (as recorded by the patient):",
      ...((medications.data ?? []).length
        ? (medications.data ?? []).map((m: any) => `- ${[m.name, m.strength, m.form, m.scheduleText].filter(Boolean).join(" · ")}`)
        : ["- None recorded"]),
      "",
      "Documents:",
      ...((documents.data ?? []).length
        ? (documents.data ?? []).map((d: any) => `- ${d.title} (${documentKindLabel(d.kind)}, ${formatDate(d.importedAt)})`)
        : ["- None"]),
      "",
      "Visits:",
      ...((encounters.data ?? []).length
        ? (encounters.data ?? []).map((e: any) => `- ${e.title} — ${e.startsAt ? formatDate(e.startsAt) : e.status}`)
        : ["- None recorded"]),
      "",
      "Generated locally from confirmed records. Verify against original reports. Not a diagnosis or prescription.",
    ];
    return lines.join("\n");
  }, [confirmed, medications.data, documents.data, encounters.data, current]);

  const aiSummary = async () => {
    setBusy(true); setResult(null);
    try {
      setResult(await runAi(() => aiService.clinicianSummary({
        role: app.role, locale: app.locale, patientScope: scopeId,
        observations: confirmed, notesText: deterministicSummary, modelId: app.modelId ?? undefined,
      })));
    } finally { setBusy(false); }
  };

  const exportFile = async () => {
    if (!reviewed) return;
    setError(null);
    try {
      if (typeof vault.vaultExportTemp === "function") {
        const uri = await vault.vaultExportTemp("medora-summary.txt", deterministicSummary, "text/plain");
        setExportedUri(uri);
        await shareText("Medora summary", deterministicSummary);
      } else {
        await shareText("Medora summary", deterministicSummary);
      }
      await repo.recordAudit({
        id: `audit-${Date.now()}`, actorRole: app.role, action: "summary_exported",
        entity: "patient_scope", entityId: scopeId, createdAt: new Date().toISOString(),
      }).catch(() => undefined);
    } catch (err) { setError(errorMessage(err, "Export failed. Nothing was shared.")); }
  };

  return (
    <Screen title={t("summary.title", "Summary and export")}
      subtitle={t("summary.subtitle", "Review exactly what leaves this device. Export happens only when you tap share.")}>
      <SectionTitle title={t("summary.recordSummary", "Record summary (no AI)")}
        subtitle={t("summary.recordSub", "Built deterministically from your confirmed records — always available offline.")} />
      <Card>
        <Text selectable style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>{deterministicSummary}</Text>
      </Card>
      <ToggleRow title={t("summary.reviewed", "I reviewed this summary")}
        subtitle={t("summary.reviewedSub", "Required before export. Check names, values and medications.")}
        value={reviewed} onValueChange={setReviewed} />
      {exportedUri ? <Badge label={t("summary.exported", "Export file prepared")} tone="success" /> : null}
      {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
      <Button label={t("summary.export", "Export / share summary")} disabled={!reviewed} onPress={exportFile} />

      <SectionTitle title={t("summary.aiTitle", "AI summary draft")}
        subtitle={t("summary.aiSub", "On-device, source-linked, and labeled as a draft requiring review.")} />
      <EngineBanner compact />
      <Button label={t("summary.generateAi", "Generate AI summary")} variant="secondary" loading={busy} onPress={aiSummary} />
      <AiResultView result={result} />
    </Screen>
  );
}
