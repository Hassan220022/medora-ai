import React, { useMemo, useState } from "react";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Badge, Button, EmptyState, ErrorState, ListRow, Screen, TextField, ToggleRow } from "../../src/ui/components";
import { repo, useApp, usePatientScope } from "../../src/features/hooks";
import { confirmAction, LoadingRows } from "../../src/features/common";
import { errorMessage, formatDate } from "../../src/features/format";

export default function PatientDirectory() {
  const router = useRouter();
  const { t } = useTranslation();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const patients = useQuery({
    queryKey: ["patientScopes", app.profileId],
    queryFn: async () => (await repo.listPatientScopes(app.profileId ?? undefined)) ?? [],
  });
  const visible = useMemo(() => (patients.data ?? [])
    .filter((p: any) => showArchived || !p.archivedAt)
    .filter((p: any) => !query.trim() || p.displayName.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a: any, b: any) => a.displayName.localeCompare(b.displayName)),
  [patients.data, query, showArchived]);

  const archive = (p: any) => confirmAction(
    t("doctor.archiveTitle", "Archive patient?"),
    t("doctor.archiveBody", "The patient scope is hidden from active lists. Records stay encrypted on this device and can be restored from the directory."),
    t("doctor.archive", "Archive"),
    async () => {
      await repo.archivePatientScope(p.id);
      await queryClient.invalidateQueries({ queryKey: ["patientScopes"] });
    });

  return (
    <Screen title={t("doctor.directory", "Patient directory")}
      subtitle={t("doctor.directorySub", "All patient scopes on this device, including archived ones.")}>
      <TextField label={t("doctor.searchPatients", "Search patients")} value={query} onChangeText={setQuery} autoCapitalize="words" />
      <ToggleRow title={t("doctor.showArchived", "Show archived patients")} value={showArchived} onValueChange={setShowArchived} />
      <Button label={t("doctor.newPatient", "New patient")} onPress={() => router.push("/(doctor)/create-patient" as any)} />
      {patients.isError ? <ErrorState body={errorMessage(patients.error)} onRetry={() => patients.refetch()} />
        : patients.isLoading ? <LoadingRows rows={3} />
        : visible.length === 0 ? (
          <EmptyState title={t("doctor.noMatch", "No matching patients")}
            body={t("doctor.directoryEmpty", "Adjust the search or create a new patient scope.")}
            actionLabel={t("doctor.newPatient", "New patient")} onAction={() => router.push("/(doctor)/create-patient" as any)} />
        ) : visible.map((p: any) => (
          <ListRow key={p.id} title={p.displayName}
            subtitle={[p.synthetic ? "SYNTHETIC" : null, p.archivedAt ? t("doctor.archived", "Archived") : null,
              p.dateOfBirth ? `Born ${p.dateOfBirth}` : null].filter(Boolean).join(" · ") || t("doctor.localScope", "Local patient scope")}
            meta={p.createdAt ? formatDate(p.createdAt) : undefined}
            onPress={() => { app.set({ patientScopeId: p.id }); router.push({ pathname: "/(doctor)/patient-context", params: { id: p.id } } as any); }}
            right={p.id === scopeId ? <Badge label={t("common.active", "Active")} tone="accent" />
              : !p.archivedAt ? <Button label={t("doctor.archive", "Archive")} variant="ghost" onPress={() => archive(p)} /> : undefined} />
        ))}
    </Screen>
  );
}
