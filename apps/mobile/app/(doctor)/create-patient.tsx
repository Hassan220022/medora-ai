import React, { useState } from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { spacing } from "@medora/design-system";
import { Banner, Button, Card, Screen, SectionHeader, TextField } from "../../src/ui/components";
import { nowIso, repo, useApp } from "../../src/features/hooks";
import { errorMessage } from "../../src/features/format";

const schema = z.object({
  displayName: z.string().min(2, "Enter the patient's display name"),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional().or(z.literal("")),
  notes: z.string().max(500).optional(),
});
type FormValues = z.infer<typeof schema>;

export default function CreatePatient() {
  const router = useRouter();
  const { t } = useTranslation();
  const app = useApp();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { control, handleSubmit, formState } = useForm<FormValues>({
    resolver: zodResolver(schema), defaultValues: { displayName: "", dateOfBirth: "", notes: "" },
  });

  const create = async (values: FormValues) => {
    setBusy(true); setError(null);
    try {
      const scope = await repo.createPatientScope({
        ownerProfileId: app.profileId ?? "clinician-local",
        displayName: values.displayName.trim(),
        dateOfBirth: values.dateOfBirth?.trim() || undefined,
        notes: values.notes?.trim() || undefined,
        createdAt: nowIso(),
      });
      await queryClient.invalidateQueries({ queryKey: ["patientScopes"] });
      if (scope?.id) {
        app.set({ patientScopeId: scope.id });
        router.replace({ pathname: "/(doctor)/patient-context", params: { id: scope.id } } as any);
      } else {
        router.replace("/(doctor)/patients" as any);
      }
    } catch (err) { setError(errorMessage(err, "Could not create this patient scope.")); }
    finally { setBusy(false); }
  };

  return (
    <Screen
      eyebrow={t("doctor.intake", "Patient intake")}
      title={t("doctor.newPatient", "New patient")}
      subtitle={t("doctor.createSub", "Creates an isolated local scope. Records, AI context and retrieval never cross patient boundaries.")}
      footer={
        <Button
          label={t("doctor.create", "Create patient scope")}
          icon="plus"
          loading={busy}
          onPress={handleSubmit(create)}
        />
      }
    >
      {app.demoMode ? (
        <Banner
          tone="warning"
          icon="warning"
          title="SYNTHETIC DEMO MODE"
          body={t("doctor.demoCreateBody", "Use synthetic patients only. Do not enter real patient data in demo mode.")}
        />
      ) : null}

      <SectionHeader title={t("doctor.identity", "Identity")} overline={t("doctor.step1", "Step 1")} />
      <Card>
        <Controller control={control} name="displayName" render={({ field }) => (
          <TextField
            label={t("doctor.patientName", "Patient display name")}
            value={field.value}
            onChangeText={field.onChange}
            error={formState.errors.displayName?.message}
            autoCapitalize="words"
            icon="user"
          />
        )} />
        <Controller control={control} name="dateOfBirth" render={({ field }) => (
          <TextField
            label={t("doctor.dob", "Date of birth (optional)")}
            value={field.value ?? ""}
            onChangeText={field.onChange}
            error={formState.errors.dateOfBirth?.message}
            placeholder="YYYY-MM-DD"
            autoCapitalize="none"
            icon="calendar"
            helper={t("doctor.dobHelper", "Stored only in the encrypted local vault.")}
          />
        )} />
      </Card>

      <SectionHeader title={t("doctor.context", "Clinical context")} overline={t("doctor.step2", "Step 2")} />
      <Card>
        <Controller control={control} name="notes" render={({ field }) => (
          <TextField
            label={t("doctor.scopeNotes", "Scope notes (optional)")}
            value={field.value ?? ""}
            onChangeText={field.onChange}
            multiline
            icon="note"
            placeholder={t("doctor.scopeNotesPlaceholder", "e.g. Referred for lab review")}
          />
        )} />
      </Card>

      <Banner
        tone="accent"
        icon="lock"
        title={t("doctor.privacyTitle", "Privacy and consent")}
        body={t("doctor.createNote", "Synthetic data only until clinical and data governance approve real patient data on this device.")}
      />

      {error ? (
        <View style={{ gap: spacing[50] }}>
          <Banner tone="danger" icon="alert-circle" title={t("doctor.createFailed", "Could not create this patient scope")} body={error} />
        </View>
      ) : null}
    </Screen>
  );
}
