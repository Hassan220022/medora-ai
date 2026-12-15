import React, { useMemo, useState } from "react";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Badge, Button, EmptyState, ErrorState, ListRow, Screen, TextField } from "../../src/ui/components";
import { repo, useApp, usePatientScope } from "../../src/features/hooks";
import { LoadingRows } from "../../src/features/common";
import { errorMessage, formatDate } from "../../src/features/format";

export default function Patients() {
  const router = useRouter();
  const { t } = useTranslation();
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

  const open = (p: any) => {
    app.set({ patientScopeId: p.id });
    router.push({ pathname: "/(doctor)/patient-context", params: { id: p.id } } as any);
  };

  return (
    <Screen title={t("tabs.patients", "Patients")}
      subtitle={t("doctor.patientsSub", "Each patient is an isolated scope. Switching patient clears AI context for the previous patient.")}>
      <TextField label={t("doctor.searchPatients", "Search patients")} value={query} onChangeText={setQuery}
        placeholder={t("doctor.searchPlaceholder", "Name")} autoCapitalize="words" />
      <Button label={t("doctor.newPatient", "New patient")} onPress={() => router.push("/(doctor)/create-patient" as any)} />
      {patients.isError ? <ErrorState body={errorMessage(patients.error)} onRetry={() => patients.refetch()} />
        : patients.isLoading ? <LoadingRows rows={3} />
        : visible.length === 0 ? (
          <EmptyState title={query ? t("doctor.noMatch", "No matching patients") : t("doctor.noPatients", "No patients yet")}
            body={t("doctor.noPatientsBody", "Create a patient scope to start an isolated local workspace.")}
            actionLabel={t("doctor.newPatient", "New patient")} onAction={() => router.push("/(doctor)/create-patient" as any)} />
        ) : visible.map((p: any) => (
          <ListRow key={p.id} title={p.displayName}
            subtitle={[p.synthetic ? "SYNTHETIC" : null, p.dateOfBirth ? `Born ${p.dateOfBirth}` : null, p.notes].filter(Boolean).join(" · ") || t("doctor.localScope", "Local patient scope")}
            meta={p.createdAt ? `${t("doctor.since", "Since")} ${formatDate(p.createdAt)}` : undefined}
            onPress={() => open(p)}
            right={p.id === scopeId ? <Badge label={t("common.active", "Active")} tone="accent" /> : undefined} />
        ))}
      <Button label={t("doctor.directory", "Full patient directory")} variant="secondary"
        onPress={() => router.push("/(doctor)/patient-directory" as any)} />
    </Screen>
  );
}
