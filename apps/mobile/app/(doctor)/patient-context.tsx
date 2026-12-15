import React, { useState } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { flagObservation } from "@medora/contracts";
import { spacing, textStyles } from "@medora/design-system";
import { Badge, Button, Card, EmptyState, ListRow, Screen, SectionTitle, SegmentedControl } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { repo, useApp, useDocuments, useMedications, useNotes, useObservations } from "../../src/features/hooks";
import { LoadingRows } from "../../src/features/common";
import { documentKindLabel, extractionStateLabel, flagLabel, flagTone, formatDate, titleCase } from "../../src/features/format";

type Tab = "overview" | "documents" | "values" | "notes";

export default function PatientContext() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const params = useLocalSearchParams<{ id?: string }>();
  const patientId = params.id ?? app.patientScopeId ?? "";
  const [tab, setTab] = useState<Tab>("overview");

  const patient = useQuery({
    queryKey: ["patientScope", patientId],
    queryFn: async () => repo.getPatientScope(patientId),
    enabled: !!patientId,
  });
  const documents = useDocuments(patientId);
  const observations = useObservations(patientId);
  const medications = useMedications(patientId);
  const notes = useNotes(patientId);
  const confirmed = (observations.data ?? []).filter((o: any) => o.validationState === "confirmed");
  const pendingDrafts = (notes.data ?? []).filter((n: any) => n.status === "ai_draft");

  if (!patientId) {
    return <Screen title={t("doctor.patientContext", "Patient context")}>
      <EmptyState title={t("doctor.selectPatient", "Select a patient first")}
        body={t("doctor.selectPatientBody", "AI work is scoped to one patient at a time.")}
        actionLabel={t("tabs.patients", "Patients")} onAction={() => router.push("/(doctor)/patients" as any)} />
    </Screen>;
  }

  const p: any = patient.data;
  return (
    <Screen title={p?.displayName ?? t("doctor.patientContext", "Patient context")}
      subtitle={t("doctor.contextSub", "Isolated scope — retrieval and AI context use this patient only.")}>
      {patient.isLoading ? <LoadingRows rows={2} /> : p ? (
        <Card>
          <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap" }}>
            {p.synthetic ? <Badge label="SYNTHETIC" tone="warning" /> : null}
            {p.archivedAt ? <Badge label={t("doctor.archived", "Archived")} tone="neutral" /> : null}
            <Badge label={`${(documents.data ?? []).length} ${t("tabs.records", "Records")}`} tone="accent" />
            <Badge label={`${confirmed.length} ${t("visitPrep.values", "confirmed values")}`} tone="accent" />
            {pendingDrafts.length ? <Badge label={`${pendingDrafts.length} ${t("doctor.pendingReview", "drafts awaiting review")}`} tone="warning" /> : null}
          </View>
          {p.dateOfBirth ? <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>Born {p.dateOfBirth}</Text> : null}
          {p.notes ? <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>{p.notes}</Text> : null}
          <Button label={t("doctor.setActive", "Set as active patient")} variant="secondary"
            onPress={() => app.set({ patientScopeId: patientId })} />
        </Card>
      ) : (
        <EmptyState title={t("doctor.patientNotFound", "Patient not found")}
          body={t("doctor.patientNotFoundBody", "This scope does not exist on this device.")}
          actionLabel={t("tabs.patients", "Patients")} onAction={() => router.push("/(doctor)/patients" as any)} />
      )}

      <View style={{ flexDirection: "row", gap: spacing[100], flexWrap: "wrap" }}>
        <Button label={t("tabs.workspace", "AI workspace")} onPress={() => { app.set({ patientScopeId: patientId }); router.push("/(doctor)/workspace" as any); }} style={{ flexGrow: 1 }} />
        <Button label={t("doctor.consultation", "Consultation draft")} variant="secondary" onPress={() => { app.set({ patientScopeId: patientId }); router.push("/(doctor)/consultation-draft" as any); }} style={{ flexGrow: 1 }} />
      </View>
      <Button label={t("doctor.reviewQueue", "Review queue")} variant="secondary"
        onPress={() => { app.set({ patientScopeId: patientId }); router.push("/(doctor)/review-queue" as any); }} />

      <SegmentedControl<Tab> accessibilityLabel={t("doctor.contextTabs", "Patient sections")} value={tab} onChange={setTab}
        options={[
          { label: t("doctor.overview", "Overview"), value: "overview" },
          { label: t("tabs.records", "Records"), value: "documents" },
          { label: t("doctor.values", "Values"), value: "values" },
          { label: t("doctor.notes", "Notes"), value: "notes" },
        ]} />

      {tab === "overview" && (
        <>
          <SectionTitle title={t("profile.medications", "Medications")} />
          {(medications.data ?? []).length === 0
            ? <EmptyState title={t("medications.emptyTitle", "No medications listed")} body={t("doctor.noMedsBody", "No medication records in this scope.")} />
            : (medications.data ?? []).map((m: any) => (
              <ListRow key={m.id} title={[m.name, m.strength].filter(Boolean).join(" ")}
                subtitle={[m.form, m.scheduleText].filter(Boolean).join(" · ")} />
            ))}
          <SectionTitle title={t("doctor.recentDocuments", "Recent documents")} />
          {(documents.data ?? []).slice(0, 3).map((d: any) => (
            <ListRow key={d.id} title={d.title} subtitle={`${documentKindLabel(d.kind)} · ${formatDate(d.importedAt)}`}
              meta={extractionStateLabel(d.extractionState)}
              onPress={() => router.push({ pathname: "/(doctor)/source-viewer", params: { id: d.id } } as any)} />
          ))}
        </>
      )}
      {tab === "documents" && ((documents.data ?? []).length === 0
        ? <EmptyState title={t("records.emptyTitle", "No documents yet")} body={t("doctor.noDocsBody", "Import authorized records for this patient from the scanner.")} />
        : (documents.data ?? []).map((d: any) => (
          <ListRow key={d.id} title={d.title} subtitle={`${documentKindLabel(d.kind)} · ${d.pageCount} ${t("records.pages", "page(s)")}`}
            meta={extractionStateLabel(d.extractionState)}
            onPress={() => router.push({ pathname: "/(doctor)/source-viewer", params: { id: d.id } } as any)} />
        )))}
      {tab === "values" && (confirmed.length === 0
        ? <EmptyState title={t("lab.emptyTitle", "No confirmed values yet")} body={t("doctor.noValuesBody", "Values appear after extraction review confirmation.")} />
        : confirmed.map((o: any) => (
          <ListRow key={o.id} title={`${o.name}: ${o.value} ${o.unit}`}
            subtitle={o.observedAt ? formatDate(o.observedAt) : o.provenance}
            right={<Badge label={flagLabel(flagObservation(o))} tone={flagTone(flagObservation(o))} />} />
        )))}
      {tab === "notes" && ((notes.data ?? []).length === 0
        ? <EmptyState title={t("doctor.noNotes", "No notes yet")} body={t("doctor.noNotesBody", "AI drafts and approved notes for this patient appear here.")} />
        : (notes.data ?? []).map((n: any) => (
          <ListRow key={n.id} title={`${titleCase(n.kind)} — ${titleCase(n.status)}`}
            subtitle={n.body.slice(0, 120)} meta={formatDate(n.updatedAt)}
            onPress={() => router.push({
              pathname: n.kind === "report" ? "/(doctor)/report-editor" : "/(doctor)/soap-editor",
              params: { id: n.id },
            } as any)} />
        )))}
    </Screen>
  );
}
