import React, { useState } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { flagObservation } from "@medora/contracts";
import { fontFace, radius, spacing, textStyles } from "@medora/design-system";
import {
  plural,
  Badge, Button, Card, EmptyState, HeroHeader, ListItem, Screen, SectionHeader,
  SegmentedControl, SkeletonCard,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { repo, useApp, useConsent, useDocuments, useMedications, useNotes, useObservations } from "../../src/features/hooks";
import { LoadingRows } from "../../src/features/common";
import {
  documentKindLabel, extractionStateLabel, flagLabel, flagTone, formatDate, initials, titleCase,
} from "../../src/features/format";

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
  const consent = useConsent(patientId);
  const confirmed = (observations.data ?? []).filter((o: any) => o.validationState === "confirmed");
  const pendingDrafts = (notes.data ?? []).filter((n: any) => n.status === "ai_draft");
  const latestConsent = (consent.data ?? [])[0] ?? null;
  const isActiveScope = app.patientScopeId === patientId;

  if (!patientId) {
    return (
      <Screen title={t("doctor.patientContext", "Patient context")}>
        <EmptyState
          icon="patients"
          title={t("doctor.selectPatient", "Select a patient first")}
          body={t("doctor.selectPatientBody", "AI work is scoped to one patient at a time.")}
          actionLabel={t("tabs.patients", "Patients")}
          onAction={() => router.push("/(doctor)/patients" as any)}
        />
      </Screen>
    );
  }

  const p: any = patient.data;

  return (
    <Screen
      footer={
        <>
          <Button
            label={t("tabs.workspace", "AI workspace")}
            icon="sparkle"
            onPress={() => { app.set({ patientScopeId: patientId }); router.push("/(doctor)/workspace" as any); }}
          />
          <View style={{ flexDirection: "row", gap: spacing[75] }}>
            <Button
              label={t("doctor.consultation", "Consultation draft")}
              variant="secondary"
              icon="note"
              style={{ flex: 1 }}
              onPress={() => { app.set({ patientScopeId: patientId }); router.push("/(doctor)/consultation-draft" as any); }}
            />
            <Button
              label={t("doctor.reviewQueue", "Review queue")}
              variant="secondary"
              icon="queue"
              style={{ flex: 1 }}
              onPress={() => { app.set({ patientScopeId: patientId }); router.push("/(doctor)/review-queue" as any); }}
            />
          </View>
        </>
      }
    >
      {patient.isLoading ? <LoadingRows rows={2} /> : p ? (
        <>
          <HeroHeader
            eyebrow={t("doctor.patientChart", "Patient chart")}
            title={p.displayName}
            subtitle={t("doctor.contextSub", "Isolated scope. Retrieval and AI context use this patient only.")}
            icon="user"
            tone="accent"
            badge={isActiveScope ? t("doctor.activePatientScope", "Active patient scope") : t("doctor.inactiveScope", "Not the active scope")}
            badgeTone={isActiveScope ? "success" : "neutral"}
            action={
              <View style={{
                flexShrink: 0, width: 48, height: 48, borderRadius: radius.full, backgroundColor: theme.surfaceMuted,
                alignItems: "center", justifyContent: "center",
              }}>
                <Text style={{ ...textStyles.title2, color: theme.textMuted, fontFamily: fontFace.semibold }}>
                  {initials(p.displayName)}
                </Text>
              </View>
            }
            meta={[
              ...(p.synthetic ? ["SYNTHETIC"] : []),
              ...(p.archivedAt ? [t("doctor.archived", "Archived")] : []),
              ...(p.dateOfBirth ? [`Born ${p.dateOfBirth}`] : []),
            ]}
          />

          <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap" }}>
            <Badge label={plural((documents.data ?? []).length, t("tabs.recordOne", "Record"), t("tabs.records", "Records"))} tone="accent" icon="document" />
            <Badge label={plural(confirmed.length, t("visitPrep.valueOne", "confirmed value"), t("visitPrep.values", "confirmed values"))} tone="accent" icon="lab" />
            {pendingDrafts.length ? (
              <Badge label={plural(pendingDrafts.length, t("doctor.pendingOne", "draft awaiting review"), t("doctor.pendingReview", "drafts awaiting review"))} tone="warning" icon="queue" />
            ) : null}
            <Badge
              label={latestConsent
                ? `${titleCase(latestConsent.kind)} · ${latestConsent.granted ? t("doctor.granted", "Consent granted") : t("doctor.declined", "Not granted")}`
                : t("doctor.consentMissing", "Consent not recorded")}
              tone={latestConsent ? (latestConsent.granted ? "success" : "warning") : "neutral"}
              icon="shield"
            />
          </View>

          {p.notes ? (
            <Card>
              <Text style={{ ...textStyles.caption4, color: theme.textMuted, fontFamily: fontFace.medium, letterSpacing: 0.6 }}>
                {t("doctor.scopeNotes", "Scope notes").toUpperCase()}
              </Text>
              <Text style={{ ...textStyles.body3, color: theme.text, fontFamily: fontFace.regular }}>{p.notes}</Text>
            </Card>
          ) : null}

          {!isActiveScope ? (
            <Button
              label={t("doctor.setActive", "Set as active patient")}
              variant="secondary"
              icon="shield"
              onPress={() => app.set({ patientScopeId: patientId })}
            />
          ) : null}
        </>
      ) : (
        <EmptyState
          icon="alert-circle"
          title={t("doctor.patientNotFound", "Patient not found")}
          body={t("doctor.patientNotFoundBody", "This scope does not exist on this device.")}
          actionLabel={t("tabs.patients", "Patients")}
          onAction={() => router.push("/(doctor)/patients" as any)}
        />
      )}

      <SegmentedControl<Tab>
        accessibilityLabel={t("doctor.contextTabs", "Patient sections")}
        value={tab}
        onChange={setTab}
        options={[
          { label: t("doctor.overview", "Overview"), value: "overview" },
          { label: t("tabs.records", "Records"), value: "documents" },
          { label: t("doctor.values", "Values"), value: "values" },
          { label: t("doctor.notes", "Notes"), value: "notes" },
        ]}
      />

      {tab === "overview" && (
        <>
          <SectionHeader
            title={t("profile.medications", "Medications")}
            count={(medications.data ?? []).length}
            icon="pill"
          />
          {medications.isLoading ? <SkeletonCard lines={2} />
            : (medications.data ?? []).length === 0 ? (
              <EmptyState
                icon="pill"
                title={t("medications.emptyTitle", "No medications listed")}
                body={t("doctor.noMedsBody", "No medication records in this scope.")}
              />
            ) : (medications.data ?? []).map((m: any) => (
              <ListItem
                key={m.id}
                icon="pill"
                iconTone="neutral"
                title={[m.name, m.strength].filter(Boolean).join(" ")}
                subtitle={[m.form, m.scheduleText].filter(Boolean).join(" · ") || undefined}
                variant="muted"
              />
            ))}

          <SectionHeader
            title={t("doctor.recentDocuments", "Recent documents")}
            count={(documents.data ?? []).length}
            icon="document"
            actionLabel={(documents.data ?? []).length ? t("common.viewAll", "View all") : undefined}
            onAction={(documents.data ?? []).length ? () => setTab("documents") : undefined}
          />
          {documents.isLoading ? <SkeletonCard lines={2} />
            : (documents.data ?? []).length === 0 ? (
              <EmptyState
                icon="document"
                title={t("records.emptyTitle", "No documents yet")}
                body={t("doctor.noDocsBody", "Import authorized records for this patient from the scanner.")}
              />
            ) : (documents.data ?? []).slice(0, 3).map((d: any) => (
              <ListItem
                key={d.id}
                icon="document"
                title={d.title}
                subtitle={`${documentKindLabel(d.kind)} · ${formatDate(d.importedAt)}`}
                meta={extractionStateLabel(d.extractionState)}
                badge={extractionStateLabel(d.extractionState)}
                badgeTone={d.extractionState === "confirmed" ? "success" : "warning"}
                onPress={() => router.push({ pathname: "/(doctor)/source-viewer", params: { id: d.id } } as any)}
              />
            ))}
        </>
      )}

      {tab === "documents" && (documents.isLoading ? <SkeletonCard lines={2} />
        : (documents.data ?? []).length === 0 ? (
          <EmptyState
            icon="document"
            title={t("records.emptyTitle", "No documents yet")}
            body={t("doctor.noDocsBody", "Import authorized records for this patient from the scanner.")}
          />
        ) : (documents.data ?? []).map((d: any) => (
          <ListItem
            key={d.id}
            icon="document"
            title={d.title}
            subtitle={`${documentKindLabel(d.kind)} · ${plural(d.pageCount, t("records.page", "page"), t("records.pages", "pages"))}`}
            meta={extractionStateLabel(d.extractionState)}
            badge={extractionStateLabel(d.extractionState)}
            badgeTone={d.extractionState === "confirmed" ? "success" : "warning"}
            onPress={() => router.push({ pathname: "/(doctor)/source-viewer", params: { id: d.id } } as any)}
          />
        )))}

      {tab === "values" && (observations.isLoading ? <SkeletonCard lines={2} />
        : confirmed.length === 0 ? (
          <EmptyState
            icon="lab"
            title={t("lab.emptyTitle", "No confirmed values yet")}
            body={t("doctor.noValuesBody", "Values appear after extraction review confirmation.")}
            actionLabel={t("tabs.records", "Records")}
            onAction={() => setTab("documents")}
          />
        ) : confirmed.map((o: any) => (
          <ListItem
            key={o.id}
            icon="lab"
            iconTone={flagTone(flagObservation(o))}
            title={`${o.name}: ${o.value} ${o.unit}`}
            subtitle={o.observedAt ? formatDate(o.observedAt) : o.provenance}
            badge={flagLabel(flagObservation(o))}
            badgeTone={flagTone(flagObservation(o))}
          />
        )))}

      {tab === "notes" && (notes.isLoading ? <SkeletonCard lines={2} />
        : (notes.data ?? []).length === 0 ? (
          <EmptyState
            icon="note"
            title={t("doctor.noNotes", "No notes yet")}
            body={t("doctor.noNotesBody", "AI drafts and approved notes for this patient appear here.")}
            actionLabel={t("doctor.consultation", "Consultation draft")}
            onAction={() => { app.set({ patientScopeId: patientId }); router.push("/(doctor)/consultation-draft" as any); }}
          />
        ) : (notes.data ?? []).map((n: any) => (
          <ListItem
            key={n.id}
            icon={n.kind === "report" ? "document" : "note"}
            iconTone={n.status === "approved" || n.status === "exported" ? "success" : "warning"}
            title={`${titleCase(n.kind)} · ${titleCase(n.status)}`}
            subtitle={String(n.body ?? "").slice(0, 120)}
            meta={formatDate(n.updatedAt)}
            badge={n.status === "approved" || n.status === "exported" ? t("doctor.approved", "Approved") : t("doctor.aiDraftBadge", "AI draft, not official")}
            badgeTone={n.status === "approved" || n.status === "exported" ? "success" : "warning"}
            onPress={() => router.push({
              pathname: n.kind === "report" ? "/(doctor)/report-editor" : "/(doctor)/soap-editor",
              params: { id: n.id },
            } as any)}
          />
        )))}
    </Screen>
  );
}
