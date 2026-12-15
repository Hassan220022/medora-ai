import React, { useMemo } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { spacing, textStyles } from "@medora/design-system";
import { Badge, Button, Card, EmptyState, ListRow, Screen, SectionTitle } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { repo, useApp, useNotes, usePatientScope } from "../../src/features/hooks";
import { DemoSeedButton, EngineBanner, LoadingRows } from "../../src/features/common";
import { formatDateTime } from "../../src/features/format";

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
  const activePatients = (patients.data ?? []).filter((p: any) => !p.archivedAt);

  return (
    <Screen title={t("doctor.homeTitle", "Clinician home")}
      subtitle={t("doctor.homeSub", "Patient-isolated local workspace. AI drafts require your review and signed approval before export as an official record.")}>
      {app.demoMode ? <Badge label="SYNTHETIC DEMO MODE" tone="warning" /> : null}
      <EngineBanner compact />
      <View style={{ flexDirection: "row", gap: spacing[100] }}>
        <Card style={{ flex: 1 }}>
          <Text style={{ ...textStyles.heading5, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>{activePatients.length}</Text>
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>{t("doctor.patientsCount", "Patients on this device")}</Text>
        </Card>
        <Card style={{ flex: 1 }}>
          <Text style={{ ...textStyles.heading5, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>{pendingReview.length}</Text>
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>{t("doctor.pendingReview", "Drafts awaiting review")}</Text>
        </Card>
      </View>
      {current ? (
        <ListRow title={`${t("doctor.currentPatient", "Current patient")}: ${current.displayName}`}
          subtitle={current.synthetic ? "SYNTHETIC demo profile" : t("doctor.isolated", "All screens are scoped to this patient only")}
          onPress={() => router.push({ pathname: "/(doctor)/patient-context", params: { id: current.id } } as any)} />
      ) : null}
      <View style={{ flexDirection: "row", gap: spacing[100], flexWrap: "wrap" }}>
        <Button label={t("doctor.newPatient", "New patient")} onPress={() => router.push("/(doctor)/create-patient" as any)} style={{ flexGrow: 1 }} />
        <Button label={t("doctor.reviewQueue", "Review queue")} variant="secondary" onPress={() => router.push("/(doctor)/review-queue" as any)} style={{ flexGrow: 1 }} />
      </View>
      <View style={{ flexDirection: "row", gap: spacing[100], flexWrap: "wrap" }}>
        <Button label={t("doctor.consultation", "Consultation draft")} variant="secondary" onPress={() => router.push("/(doctor)/consultation-draft" as any)} style={{ flexGrow: 1 }} />
        <Button label={t("doctor.references", "Reference library")} variant="secondary" onPress={() => router.push("/(doctor)/reference-library" as any)} style={{ flexGrow: 1 }} />
      </View>

      <SectionTitle title={t("doctor.recentPatients", "Recent patients")}
        actionLabel={t("doctor.directory", "Directory")} onAction={() => router.push("/(doctor)/patient-directory" as any)} />
      {patients.isLoading ? <LoadingRows rows={2} />
        : activePatients.length === 0 ? (
          <EmptyState title={t("doctor.noPatients", "No patients yet")}
            body={t("doctor.noPatientsBody", "Create a patient scope to start an isolated local workspace. Use synthetic data until governance approves real data.")}
            actionLabel={t("doctor.newPatient", "New patient")} onAction={() => router.push("/(doctor)/create-patient" as any)} />
        ) : activePatients.slice(0, 5).map((p: any) => (
          <ListRow key={p.id} title={p.displayName}
            subtitle={p.synthetic ? "SYNTHETIC" : p.dateOfBirth ? `Born ${p.dateOfBirth}` : t("doctor.localScope", "Local patient scope")}
            meta={p.createdAt ? formatDateTime(p.createdAt) : undefined}
            onPress={() => { app.set({ patientScopeId: p.id }); router.push({ pathname: "/(doctor)/patient-context", params: { id: p.id } } as any); }} />
        ))}
      <DemoSeedButton />
    </Screen>
  );
}
