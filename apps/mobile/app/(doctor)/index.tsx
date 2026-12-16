import React, { useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { minTouchTarget, radius, spacing, textStyles } from "@medora/design-system";
import { Badge, Card, EmptyState, ListRow, Screen, SectionTitle } from "../../src/ui/components";
import { Icon, type IconName } from "../../src/ui/icons";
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
        {([
          { label: t("doctor.newPatient", "New patient"), icon: "patients" as IconName, route: "/(doctor)/create-patient", primary: true },
          { label: t("doctor.reviewQueue", "Review queue"), icon: "records" as IconName, route: "/(doctor)/review-queue" },
          { label: t("doctor.consultation", "Consultation draft"), icon: "chat" as IconName, route: "/(doctor)/consultation-draft" },
          { label: t("doctor.references", "Reference library"), icon: "sparkle" as IconName, route: "/(doctor)/reference-library" },
        ]).map((item) => (
          <Pressable
            key={item.route}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            onPress={() => router.push(item.route as any)}
            style={({ pressed }) => ({
              flexBasis: "47%",
              flexGrow: 1,
              minHeight: minTouchTarget + 24,
              borderRadius: radius.lg,
              padding: spacing[200],
              gap: spacing[100],
              backgroundColor: item.primary ? theme.accent : theme.surface,
              borderWidth: item.primary ? 0 : 1,
              borderColor: theme.border,
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <Icon name={item.icon} size={22} color={item.primary ? theme.onAccent : theme.accent} />
            <Text style={{
              ...textStyles.title4,
              color: item.primary ? theme.onAccent : theme.text,
              fontFamily: "Manrope_600SemiBold",
            }}>
              {item.label}
            </Text>
          </Pressable>
        ))}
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
