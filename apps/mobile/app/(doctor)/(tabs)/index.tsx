import React, { useMemo } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, radius, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Button, Card, EmptyState, HeroHeader, ListItem, MetricRow, Screen,
  SectionHeader, SkeletonCard,
} from "../../../src/ui/components";
import { Icon, type IconName } from "../../../src/ui/icons";
import { useTheme } from "../../../src/theme/ThemeProvider";
import { repo, useApp, useNotes, usePatientScope } from "../../../src/features/hooks";
import { DemoSeedButton, EngineBanner, LoadingRows } from "../../../src/features/common";
import { formatDateTime, initials, titleCase } from "../../../src/features/format";

const QUICK_ACTIONS: { key: string; icon: IconName; route: string; labelKey: string; labelFallback: string; primary?: boolean }[] = [
  { key: "review", icon: "queue", route: "/(doctor)/review-queue", labelKey: "doctor.reviewQueue", labelFallback: "Review queue", primary: true },
  { key: "patients", icon: "patients", route: "/(doctor)/patients", labelKey: "tabs.patients", labelFallback: "Patients" },
  { key: "new", icon: "plus", route: "/(doctor)/create-patient", labelKey: "doctor.newPatient", labelFallback: "New patient" },
  { key: "workspace", icon: "sparkle", route: "/(doctor)/workspace", labelKey: "tabs.workspace", labelFallback: "AI workspace" },
];

export default function DoctorHome() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId, current } = usePatientScope();
  const notes = useNotes(scopeId);
  const patients = useQuery({
    queryKey: ["patientScopes", app.profileId],
    queryFn: async () => (await repo.listPatientScopes(app.profileId ?? undefined)) ?? [],
  });
  const pendingReview = useMemo(() => (notes.data ?? []).filter((n: any) => n.status === "ai_draft"), [notes.data]);
  const draftNotes = useMemo(
    () => (notes.data ?? []).filter((n: any) => n.status === "ai_draft" || n.status === "clinician_edited"),
    [notes.data],
  );
  const activePatients = (patients.data ?? []).filter((p: any) => !p.archivedAt);
  const priority = useMemo(
    () => [...pendingReview].sort((a: any, b: any) => String(b.updatedAt).localeCompare(String(a.updatedAt))),
    [pendingReview],
  );
  const verification = app.professionalStatus ? titleCase(app.professionalStatus) : t("doctor.unverified", "Verification not recorded");
  const verificationTone = app.professionalStatus === "verified" ? "success" : app.professionalStatus ? "warning" : "neutral";

  return (
    <Screen>
      <HeroHeader
        illustration={require("../../../assets/illustrations/doctor-hero.png")}
        eyebrow={t("doctor.workspace", "Clinician workspace")}
        title={t("doctor.homeTitle", "Clinician home")}
        subtitle={t("doctor.homeSub", "Patient-isolated local workspace. AI drafts require your review and signed approval before export as an official record.")}
        icon="stethoscope"
        tone="accent"
        badge={`${t("doctor.role", "Role")}: ${verification}`}
        badgeTone={verificationTone}
        meta={[
          { label: t("doctor.scope", "Scope"), value: current ? current.displayName : t("doctor.noActivePatient", "No active patient") },
          app.demoMode ? { label: "Mode", value: "Synthetic demo" } : { label: "Mode", value: t("doctor.localOnly", "Local only") },
        ]}
      />

      {app.demoMode ? (
        <Badge label="SYNTHETIC DEMO MODE" tone="warning" icon="warning" />
      ) : null}
      <EngineBanner compact />

      <MetricRow
        items={[
          {
            label: t("doctor.patientsCount", "Patients"),
            value: activePatients.length,
            hint: t("doctor.patientsOnDevice", "On this device"),
            icon: "patients",
            tone: "neutral",
            onPress: () => router.push("/(doctor)/patients" as any),
          },
          {
            label: t("doctor.pendingReview", "Pending review"),
            value: pendingReview.length,
            hint: t("doctor.draftsAwaitingReview", "Drafts awaiting review"),
            icon: "queue",
            tone: pendingReview.length ? "warning" : "success",
            onPress: () => router.push("/(doctor)/review-queue" as any),
          },
          {
            label: t("doctor.draftNotes", "Draft notes"),
            value: draftNotes.length,
            hint: t("doctor.notOfficial", "Not official yet"),
            icon: "note",
            tone: "neutral",
          },
        ]}
      />

      {current ? (
        <Card variant="muted" onPress={() => router.push({ pathname: "/(doctor)/patient-context", params: { id: current.id } } as any)}
          accessibilityLabel={`${t("doctor.currentPatient", "Current patient")}: ${current.displayName}`}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[100] }}>
            <View style={{
              width: 44, height: 44, borderRadius: radius.full, backgroundColor: theme.accentSoft,
              alignItems: "center", justifyContent: "center",
            }}>
              <Text style={{ ...textStyles.title3, color: theme.accent, fontFamily: fontFace.semibold }}>
                {initials(current.displayName)}
              </Text>
            </View>
            <View style={{ flex: 1, gap: spacing[25] }}>
              <Text style={{ ...textStyles.title3, color: theme.text, fontFamily: fontFace.medium }}>
                {current.displayName}
              </Text>
              <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
                {current.synthetic ? "SYNTHETIC demo profile" : t("doctor.isolated", "All screens are scoped to this patient only")}
              </Text>
            </View>
            <Badge label={t("common.active", "Active")} tone="accent" icon="shield" />
          </View>
        </Card>
      ) : null}

      <SectionHeader title={t("doctor.quickActions", "Quick actions")} overline={t("doctor.startHere", "Start here")} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing[100] }}>
        {QUICK_ACTIONS.map((item) => {
          const label = t(item.labelKey, item.labelFallback);
          return (
            <Card
              key={item.key}
              variant={item.primary ? "accent" : "default"}
              padding="md"
              onPress={() => router.push(item.route as any)}
              accessibilityLabel={label}
              style={{ flexBasis: "47%", flexGrow: 1, minHeight: spacing[900], justifyContent: "space-between" }}
            >
              <Icon name={item.icon} size={22} color={item.primary ? theme.accent : theme.textMuted} />
              <Text style={{ ...textStyles.title4, color: theme.text, fontFamily: fontFace.semibold }}>{label}</Text>
            </Card>
          );
        })}
      </View>

      <SectionHeader
        title={t("doctor.priorityReview", "Priority review")}
        subtitle={t("doctor.prioritySub", "AI drafts need your edits and signed approval before export.")}
        count={pendingReview.length}
        actionLabel={t("doctor.openQueue", "Open queue")}
        onAction={() => router.push("/(doctor)/review-queue" as any)}
      />
      {notes.isLoading ? <SkeletonCard lines={3} icon />
        : priority.length === 0 ? (
          <EmptyState
            icon="check-circle"
            title={t("doctor.noPending", "Nothing awaiting review")}
            body={t("doctor.noPendingBody", "Generate a draft in the AI workspace or consultation draft; it lands in the review queue.")}
            actionLabel={t("tabs.workspace", "AI workspace")}
            onAction={() => router.push("/(doctor)/workspace" as any)}
          />
        ) : priority.slice(0, 3).map((n: any) => (
          <ListItem
            key={n.id}
            icon={n.kind === "report" ? "document" : "note"}
            iconTone="warning"
            title={`${titleCase(n.kind)} — ${titleCase(n.status)}`}
            subtitle={String(n.body ?? "").slice(0, 120)}
            meta={`${formatDateTime(n.updatedAt)} · ${(n.sourceIds ?? []).length} ${t("chat.sources", "sources")}${n.modelRevision ? ` · ${n.modelRevision}` : ""}`}
            badge={t("doctor.needsSignOff", "Needs sign-off")}
            badgeTone="warning"
            onPress={() => router.push({
              pathname: n.kind === "report" ? "/(doctor)/report-editor" : "/(doctor)/soap-editor",
              params: { id: n.id },
            } as any)}
          />
        ))}

      <SectionHeader
        title={t("doctor.recentPatients", "Recent patients")}
        count={activePatients.length}
        actionLabel={t("doctor.directory", "Directory")}
        onAction={() => router.push("/(doctor)/patient-directory" as any)}
      />
      {patients.isLoading ? <LoadingRows rows={2} />
        : activePatients.length === 0 ? (
          <EmptyState
            icon="patients"
            title={t("doctor.noPatients", "No patients yet")}
            body={t("doctor.noPatientsBody", "Create a patient scope to start an isolated local workspace. Use synthetic data until governance approves real data.")}
            actionLabel={t("doctor.newPatient", "New patient")}
            onAction={() => router.push("/(doctor)/create-patient" as any)}
          />
        ) : activePatients.slice(0, 5).map((p: any) => (
          <ListItem
            key={p.id}
            icon="user"
            title={p.displayName}
            subtitle={p.synthetic ? "SYNTHETIC" : p.dateOfBirth ? `Born ${p.dateOfBirth}` : t("doctor.localScope", "Local patient scope")}
            meta={p.createdAt ? formatDateTime(p.createdAt) : undefined}
            badge={p.id === scopeId ? t("common.active", "Active") : undefined}
            badgeTone="accent"
            onPress={() => { app.set({ patientScopeId: p.id }); router.push({ pathname: "/(doctor)/patient-context", params: { id: p.id } } as any); }}
          />
        ))}

      <Button
        label={t("doctor.consultation", "Consultation draft")}
        variant="secondary"
        icon="note"
        onPress={() => router.push("/(doctor)/consultation-draft" as any)}
      />
      <DemoSeedButton />
    </Screen>
  );
}
