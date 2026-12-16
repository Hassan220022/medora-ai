import React, { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { flagObservation } from "@medora/contracts";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Banner, Button, Card, InlineAlert, Screen, SectionHeader, ToggleRow,
} from "../../src/ui/components";
import type { IconName } from "../../src/ui/icons";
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
  const [includeLabs, setIncludeLabs] = useState(true);
  const [includeMeds, setIncludeMeds] = useState(true);
  const [includeDocuments, setIncludeDocuments] = useState(true);
  const [includeVisits, setIncludeVisits] = useState(true);
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AiResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exportedUri, setExportedUri] = useState<string | null>(null);

  const confirmed = useMemo(
    () => (observations.data ?? []).filter((o: any) => o.validationState === "confirmed"),
    [observations.data],
  );
  const meds: any[] = useMemo(() => medications.data ?? [], [medications.data]);
  const docs: any[] = useMemo(() => documents.data ?? [], [documents.data]);
  const visits: any[] = useMemo(() => encounters.data ?? [], [encounters.data]);

  const deterministicSummary = useMemo(() => {
    const lines: string[] = [
      `Medora AI summary — ${current?.displayName ?? "Patient"} — ${formatDate(new Date().toISOString())}`,
      "",
    ];
    if (includeLabs) {
      lines.push(
        "Confirmed lab values:",
        ...(confirmed.length ? confirmed.map((o: any) => `- ${o.name}: ${o.value} ${o.unit} (${flagLabel(flagObservation(o))})`) : ["- None confirmed yet"]),
        "",
      );
    }
    if (includeMeds) {
      lines.push(
        "Medications (as recorded by the patient):",
        ...(meds.length
          ? meds.map((m: any) => `- ${[m.name, m.strength, m.form, m.scheduleText].filter(Boolean).join(" · ")}`)
          : ["- None recorded"]),
        "",
      );
    }
    if (includeDocuments) {
      lines.push(
        "Documents:",
        ...(docs.length
          ? docs.map((d: any) => `- ${d.title} (${documentKindLabel(d.kind)}, ${formatDate(d.importedAt)})`)
          : ["- None"]),
        "",
      );
    }
    if (includeVisits) {
      lines.push(
        "Visits:",
        ...(visits.length
          ? visits.map((e: any) => `- ${e.title} — ${e.startsAt ? formatDate(e.startsAt) : e.status}`)
          : ["- None recorded"]),
        "",
      );
    }
    lines.push("Generated locally from confirmed records. Verify against original reports. Not a diagnosis or prescription.");
    return lines.join("\n");
  }, [confirmed, meds, docs, visits, current, includeLabs, includeMeds, includeDocuments, includeVisits]);

  const sections: { label: string; count: number; icon: IconName; included: boolean }[] = [
    { label: t("summary.sectionLabs", "Confirmed lab values"), count: confirmed.length, icon: "lab", included: includeLabs },
    { label: t("summary.sectionMeds", "Medications"), count: meds.length, icon: "pill", included: includeMeds },
    { label: t("summary.sectionDocs", "Documents"), count: docs.length, icon: "document", included: includeDocuments },
    { label: t("summary.sectionVisits", "Visits"), count: visits.length, icon: "calendar", included: includeVisits },
  ];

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
    <Screen
      title={t("summary.title", "Summary and export")}
      subtitle={t("summary.subtitle", "Review exactly what leaves this device. Export happens only when you tap share.")}
      footer={
        <Button
          label={t("summary.export", "Export / share summary")}
          icon="share"
          disabled={!reviewed}
          onPress={exportFile}
        />
      }
    >
      <Banner
        tone="info"
        icon="shield"
        title={t("summary.privacyTitle", "Nothing leaves this device until you tap share")}
        body={t("summary.privacyBody", "This summary is built on-device from confirmed records only. Unreviewed exports are blocked, and the file is shared only through the channel you choose.")}
      />

      <SectionHeader
        title={t("summary.recordSummary", "Record summary (no AI)")}
        subtitle={t("summary.recordSub", "Built deterministically from your confirmed records — always available offline.")}
        icon="document"
      />

      <SectionHeader
        title={t("summary.includeTitle", "Include in export")}
        subtitle={t("summary.includeSub", "Turn off any section you do not want in this summary.")}
        icon="checklist"
      />
      <ToggleRow
        title={t("summary.toggleLabs", "Confirmed lab values")}
        subtitle={t("summary.toggleLabsSub", "Values you confirmed, with their printed-range flags.")}
        icon="lab"
        value={includeLabs}
        onValueChange={setIncludeLabs}
      />
      <ToggleRow
        title={t("summary.toggleMeds", "Medications")}
        subtitle={t("summary.toggleMedsSub", "Your medication list exactly as you recorded it.")}
        icon="pill"
        value={includeMeds}
        onValueChange={setIncludeMeds}
      />
      <ToggleRow
        title={t("summary.toggleDocs", "Documents")}
        subtitle={t("summary.toggleDocsSub", "Titles, kinds and import dates — not page contents.")}
        icon="document"
        value={includeDocuments}
        onValueChange={setIncludeDocuments}
      />
      <ToggleRow
        title={t("summary.toggleVisits", "Visits")}
        subtitle={t("summary.toggleVisitsSub", "Appointments you recorded.")}
        icon="calendar"
        value={includeVisits}
        onValueChange={setIncludeVisits}
      />

      <SectionHeader
        title={t("summary.previewTitle", "What is included")}
        subtitle={t("summary.previewSub", "Read this before sharing. This is the exact text that will be exported.")}
        icon="eye"
      />
      <Card variant="muted">
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing[75] }}>
          {sections.map((s) => (
            <Badge
              key={s.label}
              icon={s.icon}
              label={`${s.label}: ${s.included ? s.count : t("summary.excluded", "Excluded")}`}
              tone={s.included ? "accent" : "neutral"}
            />
          ))}
        </View>
      </Card>
      <Card>
        <Text selectable style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
          {deterministicSummary}
        </Text>
      </Card>

      <ToggleRow
        title={t("summary.reviewed", "I reviewed this summary")}
        subtitle={t("summary.reviewedSub", "Required before export. Check names, values and medications.")}
        icon="check-circle"
        value={reviewed}
        onValueChange={setReviewed}
      />
      {exportedUri ? <Badge label={t("summary.exported", "Export file prepared")} tone="success" icon="check-circle" /> : null}
      {error ? <InlineAlert tone="danger" title={t("summary.errorTitle", "Export failed")} body={error} /> : null}

      <SectionHeader
        title={t("summary.aiTitle", "AI summary draft")}
        subtitle={t("summary.aiSub", "On-device, source-linked, and labeled as a draft requiring review.")}
        icon="sparkle"
      />
      <EngineBanner compact />
      <Button
        label={t("summary.generateAi", "Generate AI summary")}
        variant="secondary"
        icon="sparkle"
        loading={busy}
        onPress={aiSummary}
      />
      <AiResultView result={result} />
    </Screen>
  );
}
