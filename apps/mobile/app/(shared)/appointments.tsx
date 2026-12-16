import React, { useMemo, useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { spacing } from "@medora/design-system";
import {
  Badge, Banner, Button, Card, EmptyState, HeroHeader, InlineAlert, ListItem, Screen,
  SectionHeader, TextField,
} from "../../src/ui/components";
import { newId, nowIso, repo, useApp, useEncounters, usePatientScope } from "../../src/features/hooks";
import { LoadingRows } from "../../src/features/common";
import { errorMessage, formatDateTime, isOfflineError, titleCase } from "../../src/features/format";
import { api } from "../../src/api/client";

const schema = z.object({
  title: z.string().min(2, "Enter a visit title"),
  startsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2})?$/, "Use YYYY-MM-DD or YYYY-MM-DD HH:MM"),
  clinicianName: z.string().optional(),
  location: z.string().optional(),
});
type FormValues = z.infer<typeof schema>;

export default function Appointments() {
  const router = useRouter();
  const { t } = useTranslation();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const encounters = useEncounters(scopeId);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { control, handleSubmit, reset, formState } = useForm<FormValues>({
    resolver: zodResolver(schema), defaultValues: { title: "", startsAt: "", clinicianName: "", location: "" },
  });

  const remote = useQuery({
    queryKey: ["remoteAppointments"],
    queryFn: async () => (api as any).listAppointments(),
    enabled: !app.localOnly,
    retry: false,
  });
  const remoteList: any[] = Array.isArray(remote.data) ? remote.data : remote.data?.appointments ?? [];

  const sorted = useMemo(() => [...(encounters.data ?? [])]
    .sort((a: any, b: any) => String(a.startsAt ?? "").localeCompare(String(b.startsAt ?? ""))),
  [encounters.data]);

  const create = async (values: FormValues) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const startsAt = new Date(values.startsAt.replace(" ", "T")).toISOString();
      const encounter = {
        id: newId(), patientScope: scopeId, title: values.title.trim(), kind: "appointment",
        startsAt, clinicianName: values.clinicianName?.trim() || undefined,
        location: values.location?.trim() || undefined, status: "scheduled" as const, createdAt: nowIso(),
      };
      await repo.upsertEncounter(encounter);
      if (!app.localOnly) {
        try {
          await (api as any).createAppointment(encounter);
          setNotice(t("appointments.synced", "Appointment saved locally and sent to the connected service."));
        } catch (err) {
          setNotice(isOfflineError(err)
            ? t("appointments.offlineSaved", "Saved locally. You are offline, so it was not sent to the connected service.")
            : t("appointments.localOnlySaved", "Saved locally. The connected service did not accept it."));
        }
      } else {
        setNotice(t("appointments.localSaved", "Appointment saved on this device (local-only mode)."));
      }
      reset();
      await queryClient.invalidateQueries({ queryKey: ["encounters", scopeId] });
    } catch (err) { setError(errorMessage(err, "Could not save this appointment.")); }
    finally { setBusy(false); }
  };

  const setStatus = async (encounter: any, status: string) => {
    await repo.upsertEncounter({ ...encounter, status });
    await queryClient.invalidateQueries({ queryKey: ["encounters", scopeId] });
  };

  return (
    <Screen>
      <HeroHeader
        icon="calendar"
        eyebrow={app.localOnly ? t("localOnly.on", "Local-only on") : undefined}
        title={t("shared.appointments", "Appointments")}
        subtitle={app.localOnly
          ? t("appointments.localSub", "Local-only mode: appointments live on this device. Booking with clinics is a connected feature.")
          : t("appointments.sub", "Local appointments plus connected-service appointments when available.")}
        badge={sorted.length ? `${sorted.length} ${t("appointments.savedCount", "saved")}` : t("appointments.emptyBadge", "None yet")}
        badgeTone={sorted.length ? "accent" : "neutral"}
      />

      {encounters.isLoading ? <LoadingRows rows={2} />
        : sorted.length === 0 ? (
          <EmptyState
            icon="calendar"
            title={t("appointments.emptyTitle", "No appointments yet")}
            body={t("appointments.emptyBody", "Add a visit below, then prepare questions from your confirmed records.")}
            actionLabel={t("home.visitPrep", "Prepare a visit")}
            onAction={() => router.push("/(patient)/visit-prep" as any)}
          />
        ) : (
          <View style={{ gap: spacing[75] }}>
            {sorted.map((e: any) => (
              <ListItem
                key={e.id}
                icon="calendar"
                iconTone={e.status === "completed" ? "success" : "accent"}
                title={e.title}
                subtitle={[e.startsAt ? formatDateTime(e.startsAt) : null, e.clinicianName, e.location].filter(Boolean).join(" · ")}
                meta={titleCase(e.status)}
                right={e.status === "scheduled"
                  ? <Button label={t("appointments.complete", "Complete")} variant="ghost" size="sm" icon="check" onPress={() => setStatus(e, "completed")} />
                  : <Badge label={titleCase(e.status)} tone={e.status === "completed" ? "success" : "neutral"} />}
              />
            ))}
          </View>
        )}

      {!app.localOnly && remoteList.length ? (
        <>
          <SectionHeader title={t("appointments.connected", "Connected appointments")} icon="globe" />
          <View style={{ gap: spacing[75] }}>
            {remoteList.map((a: any, i: number) => (
              <ListItem
                key={a.id ?? i}
                icon="globe"
                iconTone="accent"
                title={a.title ?? t("appointments.visit", "Visit")}
                subtitle={[a.startsAt ? formatDateTime(a.startsAt) : null, a.clinicianName, a.location].filter(Boolean).join(" · ")}
              />
            ))}
          </View>
        </>
      ) : null}
      {!app.localOnly && remote.isError ? (
        <Banner
          tone="warning"
          icon="wifi-off"
          body={isOfflineError(remote.error)
            ? t("appointments.remoteOffline", "Offline — connected appointments cannot be refreshed. Local appointments above are complete.")
            : t("appointments.remoteError", "Connected appointments could not be loaded. Local appointments above are unaffected.")}
        />
      ) : null}

      <SectionHeader title={t("appointments.addTitle", "Add appointment")} icon="plus" />
      <Card padding="lg">
        <Controller control={control} name="title" render={({ field }) => (
          <TextField label={t("appointments.title", "Title")} value={field.value} onChangeText={field.onChange}
            error={formState.errors.title?.message} placeholder={t("appointments.titlePlaceholder", "e.g. Diabetes review")}
            autoCapitalize="sentences" icon="note" />
        )} />
        <Controller control={control} name="startsAt" render={({ field }) => (
          <TextField label={t("appointments.when", "Date and time")} value={field.value} onChangeText={field.onChange}
            error={formState.errors.startsAt?.message} placeholder="2026-12-20 10:30" autoCapitalize="none" icon="clock" />
        )} />
        <Controller control={control} name="clinicianName" render={({ field }) => (
          <TextField label={t("appointments.clinician", "Clinician (optional)")} value={field.value ?? ""} onChangeText={field.onChange}
            autoCapitalize="words" icon="stethoscope" />
        )} />
        <Controller control={control} name="location" render={({ field }) => (
          <TextField label={t("appointments.location", "Location (optional)")} value={field.value ?? ""} onChangeText={field.onChange}
            autoCapitalize="words" icon="building" />
        )} />
        {notice ? <Badge label={notice} tone="success" icon="check-circle" /> : null}
        {error ? <InlineAlert tone="danger" body={error} /> : null}
        <Button label={t("appointments.add", "Add appointment")} icon="plus" loading={busy} onPress={handleSubmit(create)} />
      </Card>
      <Button label={t("home.visitPrep", "Prepare a visit")} variant="secondary" icon="checklist"
        onPress={() => router.push("/(patient)/visit-prep" as any)} />
    </Screen>
  );
}
