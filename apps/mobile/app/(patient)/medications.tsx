import React, { useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, EmptyState, ErrorState, ListRow, Screen, SectionTitle, TextField } from "../../src/ui/components";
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

  return (
    <Screen title={t("medications.title", "Medications")}
      subtitle={t("medications.subtitle", "Your list, entered by you. Medora provides information from vetted references only — never dosing advice or prescribing.")}>
      {medications.isError ? <ErrorState body={errorMessage(medications.error)} onRetry={() => medications.refetch()} />
        : medications.isLoading ? <LoadingRows rows={2} />
        : (medications.data ?? []).length === 0 ? (
          <EmptyState title={t("medications.emptyTitle", "No medications listed")}
            body={t("medications.emptyBody", "Add medicines exactly as printed on the label to prepare for visits and look up vetted reference information.")} />
        ) : (medications.data ?? []).map((m: any) => (
          <ListRow key={m.id} title={[m.name, m.strength].filter(Boolean).join(" ")}
            subtitle={[m.form, m.scheduleText].filter(Boolean).join(" · ") || t("medications.noSchedule", "No schedule recorded")}
            meta={m.startedAt ? `${t("medications.since", "Since")} ${formatDate(m.startedAt)}` : undefined}
            onPress={() => router.push({ pathname: "/(patient)/medication-reference", params: { name: m.name } } as any)}
            right={<Button label={t("common.delete", "Delete")} variant="ghost" onPress={() => remove(m)} />} />
        ))}

      <SectionTitle title={t("medications.addTitle", "Add medication")} />
      <Card>
        <Controller control={control} name="name" render={({ field }) => (
          <TextField label={t("medications.name", "Name")} value={field.value} onChangeText={field.onChange}
            error={formState.errors.name?.message} autoCapitalize="words" placeholder="e.g. Metformin" />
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
        {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
        <Button label={t("medications.add", "Add to my list")} loading={busy} onPress={handleSubmit(add)} />
      </Card>
      <Badge label={t("medications.infoOnly", "Information only — not medical advice")} tone="warning" />
    </Screen>
  );
}
