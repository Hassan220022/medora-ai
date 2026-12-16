import React, { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, radius, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Banner, Button, Card, EmptyState, ErrorState, Screen, SectionHeader,
  SkeletonCard, TextField,
} from "../../../src/ui/components";
import { useTheme } from "../../../src/theme/ThemeProvider";
import { repo, useApp, usePatientScope } from "../../../src/features/hooks";
import { errorMessage, formatDate, initials } from "../../../src/features/format";

export default function Patients() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const [query, setQuery] = useState("");
  const patients = useQuery({
    queryKey: ["patientScopes", app.profileId],
    queryFn: async () => (await repo.listPatientScopes(app.profileId ?? undefined)) ?? [],
  });
  const visible = useMemo(() => (patients.data ?? [])
    .filter((p: any) => !p.archivedAt)
    .filter((p: any) => !query.trim() || p.displayName.toLowerCase().includes(query.trim().toLowerCase())),
  [patients.data, query]);
  const activeScope = (patients.data ?? []).find((p: any) => p.id === scopeId);

  const open = (p: any) => {
    app.set({ patientScopeId: p.id });
    router.push({ pathname: "/(doctor)/patient-context", params: { id: p.id } } as any);
  };

  return (
    <Screen>
      <SectionHeader
        title={t("tabs.patients", "Patients")}
        subtitle={t("doctor.patientsSub", "Each patient is an isolated scope. Switching patient clears AI context for the previous patient.")}
        overline={t("doctor.roster", "Roster")}
      />

      <Banner
        tone={activeScope ? "accent" : "neutral"}
        icon={activeScope ? "shield" : "info"}
        title={activeScope ? activeScope.displayName : t("doctor.noActivePatient", "No active patient")}
        body={activeScope
          ? t("doctor.activeScopeBody", "AI drafts, retrieval and exports are scoped to this patient only.")
          : t("doctor.selectPatientBody", "AI work is scoped to one patient at a time.")}
      />

      <TextField
        label={t("doctor.searchPatients", "Search patients")}
        value={query}
        onChangeText={setQuery}
        placeholder={t("doctor.searchPlaceholder", "Name")}
        autoCapitalize="words"
        icon="search"
      />

      <Button
        label={t("doctor.newPatient", "New patient")}
        icon="plus"
        onPress={() => router.push("/(doctor)/create-patient" as any)}
      />

      <SectionHeader title={t("doctor.allPatients", "All patients")} count={visible.length} />

      {patients.isError ? <ErrorState body={errorMessage(patients.error)} onRetry={() => patients.refetch()} />
        : patients.isLoading ? <><SkeletonCard icon lines={2} /><SkeletonCard icon lines={2} /></>
        : visible.length === 0 ? (
          <EmptyState
            icon="patients"
            title={query ? t("doctor.noMatch", "No matching patients") : t("doctor.noPatients", "No patients yet")}
            body={t("doctor.noPatientsBody", "Create a patient scope to start an isolated local workspace.")}
            actionLabel={t("doctor.newPatient", "New patient")}
            onAction={() => router.push("/(doctor)/create-patient" as any)}
          />
        ) : visible.map((p: any) => {
          const active = p.id === scopeId;
          return (
            <Card
              key={p.id}
              variant={active ? "accent" : "default"}
              onPress={() => open(p)}
              accessibilityLabel={`${p.displayName}${active ? `, ${t("common.active", "Active")}` : ""}`}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[100] }}>
                <View style={{
                  flexShrink: 0, width: 44, height: 44, borderRadius: radius.full,
                  backgroundColor: active ? theme.surface : theme.surfaceMuted,
                  alignItems: "center", justifyContent: "center",
                  borderWidth: 1, borderColor: active ? theme.accent : theme.border,
                }}>
                  <Text style={{ ...textStyles.title3, color: active ? theme.accent : theme.textMuted, fontFamily: fontFace.semibold }}>
                    {initials(p.displayName)}
                  </Text>
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: spacing[25] }}>
                  <Text style={{ ...textStyles.title3, color: theme.text, fontFamily: fontFace.medium }}>
                    {p.displayName}
                  </Text>
                  <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
                    {[p.synthetic ? "SYNTHETIC" : null, p.dateOfBirth ? `Born ${p.dateOfBirth}` : null, p.notes]
                      .filter(Boolean).join(" · ") || t("doctor.localScope", "Local patient scope")}
                  </Text>
                  {p.createdAt ? (
                    <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
                      {`${t("doctor.since", "Since")} ${formatDate(p.createdAt)}`}
                    </Text>
                  ) : null}
                </View>
                <View style={{ gap: spacing[50], alignItems: "flex-end" }}>
                  {active ? <Badge label={t("common.active", "Active")} tone="accent" icon="shield" /> : null}
                  {p.synthetic ? <Badge label="SYNTHETIC" tone="warning" /> : null}
                </View>
              </View>
            </Card>
          );
        })}

      <Button
        label={t("doctor.directory", "Full patient directory")}
        variant="secondary"
        icon="users"
        onPress={() => router.push("/(doctor)/patient-directory" as any)}
      />
    </Screen>
  );
}
