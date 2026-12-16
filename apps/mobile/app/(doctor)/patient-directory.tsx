import React, { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, radius, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Button, Card, EmptyState, ErrorState, FilterChips, Screen, SectionHeader,
  SkeletonCard, TextField,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { repo, useApp, usePatientScope } from "../../src/features/hooks";
import { confirmAction } from "../../src/features/common";
import { errorMessage, formatDate, initials } from "../../src/features/format";

type DirectoryFilter = "active" | "archived" | "all";

export default function PatientDirectory() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<DirectoryFilter>("active");
  const patients = useQuery({
    queryKey: ["patientScopes", app.profileId],
    queryFn: async () => (await repo.listPatientScopes(app.profileId ?? undefined)) ?? [],
  });
  const visible = useMemo(() => (patients.data ?? [])
    .filter((p: any) => filter === "all" || (filter === "archived" ? !!p.archivedAt : !p.archivedAt))
    .filter((p: any) => !query.trim() || p.displayName.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a: any, b: any) => a.displayName.localeCompare(b.displayName)),
  [patients.data, query, filter]);
  const archivedCount = (patients.data ?? []).filter((p: any) => !!p.archivedAt).length;
  const activeCount = (patients.data ?? []).filter((p: any) => !p.archivedAt).length;

  const archive = (p: any) => confirmAction(
    t("doctor.archiveTitle", "Archive patient?"),
    t("doctor.archiveBody", "The patient scope is hidden from active lists. Records stay encrypted on this device and can be restored from the directory."),
    t("doctor.archive", "Archive"),
    async () => {
      await repo.archivePatientScope(p.id);
      await queryClient.invalidateQueries({ queryKey: ["patientScopes"] });
    });

  return (
    <Screen>
      <SectionHeader
        overline={t("doctor.directoryEyebrow", "All scopes")}
        title={t("doctor.directory", "Patient directory")}
        subtitle={t("doctor.directorySub", "All patient scopes on this device, including archived ones.")}
      />

      <TextField
        label={t("doctor.searchPatients", "Search patients")}
        value={query}
        onChangeText={setQuery}
        autoCapitalize="words"
        icon="search"
      />

      <FilterChips<DirectoryFilter>
        accessibilityLabel={t("doctor.directoryFilter", "Filter patients")}
        value={filter}
        onChange={setFilter}
        options={[
          { label: t("doctor.activeOnly", "Active"), value: "active", count: activeCount, icon: "patients" },
          { label: t("doctor.archived", "Archived"), value: "archived", count: archivedCount, icon: "document" },
          { label: t("records.all", "All"), value: "all", count: (patients.data ?? []).length, icon: "users" },
        ]}
      />

      <Button
        label={t("doctor.newPatient", "New patient")}
        icon="plus"
        onPress={() => router.push("/(doctor)/create-patient" as any)}
      />

      <SectionHeader title={t("doctor.results", "Results")} count={visible.length} />

      {patients.isError ? <ErrorState body={errorMessage(patients.error)} onRetry={() => patients.refetch()} />
        : patients.isLoading ? <><SkeletonCard icon lines={2} /><SkeletonCard icon lines={2} /></>
        : visible.length === 0 ? (
          <EmptyState
            icon="patients"
            title={t("doctor.noMatch", "No matching patients")}
            body={t("doctor.directoryEmpty", "Adjust the search or create a new patient scope.")}
            actionLabel={t("doctor.newPatient", "New patient")}
            onAction={() => router.push("/(doctor)/create-patient" as any)}
          />
        ) : visible.map((p: any) => {
          const active = p.id === scopeId;
          return (
            <Card key={p.id} variant={p.archivedAt ? "muted" : "default"}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[100] }}>
                <View style={{
                  flexShrink: 0, width: 40, height: 40, borderRadius: radius.full,
                  backgroundColor: active ? theme.accentSoft : theme.surfaceMuted,
                  alignItems: "center", justifyContent: "center",
                }}>
                  <Text style={{ ...textStyles.title4, color: active ? theme.accent : theme.textMuted, fontFamily: fontFace.semibold }}>
                    {initials(p.displayName)}
                  </Text>
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: spacing[25] }}>
                  <Text style={{ ...textStyles.title3, color: theme.text, fontFamily: fontFace.medium }}>
                    {p.displayName}
                  </Text>
                  <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
                    {[p.synthetic ? "SYNTHETIC" : null, p.archivedAt ? t("doctor.archived", "Archived") : null,
                      p.dateOfBirth ? `Born ${p.dateOfBirth}` : null].filter(Boolean).join(" · ") || t("doctor.localScope", "Local patient scope")}
                  </Text>
                  {p.createdAt ? (
                    <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
                      {formatDate(p.createdAt)}
                    </Text>
                  ) : null}
                </View>
                {active ? <Badge label={t("common.active", "Active")} tone="accent" icon="shield" /> : null}
              </View>
              <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap", alignItems: "center" }}>
                <Button
                  label={t("doctor.openChart", "Open chart")}
                  size="sm"
                  variant="secondary"
                  icon="document"
                  onPress={() => { app.set({ patientScopeId: p.id }); router.push({ pathname: "/(doctor)/patient-context", params: { id: p.id } } as any); }}
                />
                {!active && !p.archivedAt ? (
                  <Button
                    label={t("doctor.archive", "Archive")}
                    size="sm"
                    variant="ghost"
                    icon="trash"
                    onPress={() => archive(p)}
                  />
                ) : null}
              </View>
            </Card>
          );
        })}
    </Screen>
  );
}
