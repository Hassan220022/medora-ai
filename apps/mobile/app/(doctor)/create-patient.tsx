import React, { useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, Screen, TextField } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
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
  const { theme } = useTheme();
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
    <Screen title={t("doctor.newPatient", "New patient")}
      subtitle={t("doctor.createSub", "Creates an isolated local scope. Records, AI context and retrieval never cross patient boundaries.")}>
      {app.demoMode ? <Badge label="SYNTHETIC DEMO MODE — use synthetic patients only" tone="warning" /> : null}
      <Card>
        <Controller control={control} name="displayName" render={({ field }) => (
          <TextField label={t("doctor.patientName", "Patient display name")} value={field.value} onChangeText={field.onChange}
            error={formState.errors.displayName?.message} autoCapitalize="words" />
        )} />
        <Controller control={control} name="dateOfBirth" render={({ field }) => (
          <TextField label={t("doctor.dob", "Date of birth (optional)")} value={field.value ?? ""} onChangeText={field.onChange}
            error={formState.errors.dateOfBirth?.message} placeholder="YYYY-MM-DD" autoCapitalize="none"
            helper={t("doctor.dobHelper", "Stored only in the encrypted local vault.")} />
        )} />
        <Controller control={control} name="notes" render={({ field }) => (
          <TextField label={t("doctor.scopeNotes", "Scope notes (optional)")} value={field.value ?? ""} onChangeText={field.onChange}
            multiline placeholder={t("doctor.scopeNotesPlaceholder", "e.g. Referred for lab review")} />
        )} />
        {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
        <Button label={t("doctor.create", "Create patient scope")} loading={busy} onPress={handleSubmit(create)} />
      </Card>
      <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
        {t("doctor.createNote", "Synthetic data only until clinical and data governance approve real patient data on this device.")}
      </Text>
    </Screen>
  );
}
