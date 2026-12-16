import React, { useMemo, useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { fontFace, textStyles } from "@medora/design-system";
import {
  Badge, Banner, Button, Card, EmptyState, ErrorState, IconButton, ListItem, MetricRow,
  Screen, SectionHeader, TextField,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { newId, repo, useMedications, usePatientScope } from "../../src/features/hooks";
import { confirmAction, LoadingRows } from "../../src/features/common";
import { errorMessage, formatDate } from "../../src/features/format";

const schema = z.object({
  name: z.string().min(1, "Enter the medication name as printed"),
  strength: z.string().optional(),
  form: z.string().optional(),
  scheduleText: z.string().optional(),
});
type FormValues = z.infer<typeof schema>;

export default function Medications() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const { scopeId } = usePatientScope();
  const medications = useMedications(scopeId);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { control, handleSubmit, reset, formState } = useForm<FormValues>({
    resolver: zodResolver(schema), defaultValues: { name: "", strength: "", form: "", scheduleText: "" },
  });

  const add = async (values: FormValues) => {
    setBusy(true); setError(null);
    try {
      await repo.upsertMedication({
        id: newId(), patientScope: scopeId, name: values.name.trim(),
        strength: values.strength?.trim() || undefined, form: values.form?.trim() || undefined,
        scheduleText: values.scheduleText?.trim() || undefined,
        startedAt: new Date().toISOString(), provenance: "manual",
      });
      reset();
      await queryClient.invalidateQueries({ queryKey: ["medications", scopeId] });
    } catch (err) { setError(errorMessage(err, "Could not save this medication.")); }
    finally { setBusy(false); }
  };

  const remove = (med: any) => confirmAction(
    t("medications.deleteTitle", "Remove medication?"),
    t("medications.deleteBody", "This removes it from your local list only. It does not change any prescription — talk to your clinician before stopping any medicine."),
    t("common.delete", "Delete"),
    async () => {
      await repo.deleteMedication(med.id);
      await queryClient.invalidateQueries({ queryKey: ["medications", scopeId] });
    }, true);

  const all: any[] = useMemo(() => medications.data ?? [], [medications.data]);
  const active = useMemo(() => all.filter((m: any) => !m.stoppedAt), [all]);
  const past = useMemo(() => all.filter((m: any) => !!m.stoppedAt), [all]);

  const renderMed = (m: any) => (
    <ListItem
      key={m.id}
      icon="pill"
      iconTone={m.stoppedAt ? "neutral" : "accent"}
      title={[m.name, m.strength].filter(Boolean).join(" ")}
      subtitle={[m.form, m.scheduleText].filter(Boolean).join(" · ") || t("medications.noSchedule", "No schedule recorded")}
      meta={m.startedAt ? `${t("medications.since", "Since")} ${formatDate(m.startedAt)}` : undefined}
      badge={m.stoppedAt ? t("medications.past", "Past") : undefined}
      badgeTone="neutral"
      onPress={() => router.push({ pathname: "/(patient)/medication-reference", params: { name: m.name } } as any)}
      right={
        <IconButton
          icon="trash"
          variant="ghost"
          accessibilityLabel={t("common.delete", "Delete")}
          onPress={() => remove(m)}
        />
      }
    />
  );

  return (
    <Screen
      title={t("medications.title", "Medications")}
      subtitle={t("medications.subtitle", "Your list, entered by you. Medora provides information from vetted references only — never dosing advice or prescribing.")}
    >
      <Banner
        tone="warning"
        icon="shield"
        title={t("medications.infoOnly", "Information only — not medical advice")}
        body={t("medications.safetyBody", "Medora never prescribes, recommends dose changes or tells you to stop a medicine. Confirm any change with your clinician or pharmacist.")}
      />

      {medications.isError ? <ErrorState body={errorMessage(medications.error)} onRetry={() => medications.refetch()} />
        : medications.isLoading ? <LoadingRows rows={2} />
        : all.length === 0 ? (
          <EmptyState
            title={t("medications.emptyTitle", "No medications listed")}
            body={t("medications.emptyBody", "Add medicines exactly as printed on the label to prepare for visits and look up vetted reference information.")}
            icon="pill"
          />
        ) : (
          <>
            <MetricRow
              items={[
                { label: t("medications.metricActive", "Active"), value: active.length, tone: "accent", icon: "pill" },
                { label: t("medications.metricPast", "Past"), value: past.length, icon: "clock" },
                { label: t("medications.metricTotal", "Total listed"), value: all.length, icon: "checklist" },
              ]}
            />
            {active.length > 0 ? (
              <>
                <SectionHeader title={t("medications.activeTitle", "Active medications")} count={active.length} icon="pill" />
                {active.map(renderMed)}
              </>
            ) : null}
            {past.length > 0 ? (
              <>
                <SectionHeader title={t("medications.pastTitle", "Past medications")} count={past.length} icon="clock" />
                {past.map(renderMed)}
              </>
            ) : null}
          </>
        )}

      <SectionHeader
        title={t("medications.addTitle", "Add medication")}
        subtitle={t("medications.addSub", "Enter it exactly as printed on the label. Medora does not suggest doses.")}
        icon="plus"
      />
      <Card>
        <Controller control={control} name="name" render={({ field }) => (
          <TextField label={t("medications.name", "Name")} value={field.value} onChangeText={field.onChange}
            error={formState.errors.name?.message} autoCapitalize="words" placeholder="e.g. Metformin" icon="pill" />
        )} />
        <Controller control={control} name="strength" render={({ field }) => (
          <TextField label={t("medications.strength", "Strength (as printed)")} value={field.value ?? ""} onChangeText={field.onChange}
            autoCapitalize="none" placeholder="e.g. 500 mg" />
        )} />
        <Controller control={control} name="form" render={({ field }) => (
          <TextField label={t("medications.form", "Form")} value={field.value ?? ""} onChangeText={field.onChange}
            autoCapitalize="words" placeholder="e.g. Tablet" />
        )} />
        <Controller control={control} name="scheduleText" render={({ field }) => (
          <TextField label={t("medications.schedule", "Schedule (your words)")} value={field.value ?? ""} onChangeText={field.onChange}
            placeholder={t("medications.schedulePlaceholder", "e.g. One tablet with breakfast")}
            helper={t("medications.scheduleHelper", "Recorded exactly as you write it. Medora never prescribes or changes doses.")} />
        )} />
        {error ? (
          <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: fontFace.regular }}>
            {error}
          </Text>
        ) : null}
        <Button label={t("medications.add", "Add to my list")} icon="plus" loading={busy} onPress={handleSubmit(add)} />
        <Badge label={t("medications.infoOnly", "Information only — not medical advice")} tone="warning" />
      </Card>
    </Screen>
  );
}
