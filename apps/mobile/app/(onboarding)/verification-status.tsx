import React, { useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, Screen, TextField } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useApp } from "../../src/features/hooks";
import { errorMessage, formatDate, isOfflineError, titleCase } from "../../src/features/format";
import { api } from "../../src/api/client";
import * as authModule from "../../src/api/auth";

const auth: any = authModule as any;
const schema = z.object({
  jurisdiction: z.string().min(2, "Enter your licensing jurisdiction"),
  licenseNumber: z.string().min(3, "Enter your professional license number"),
  fullName: z.string().min(2, "Enter your full legal name"),
});
type FormValues = z.infer<typeof schema>;

export default function VerificationStatus() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const { control, handleSubmit, formState } = useForm<FormValues>({
    resolver: zodResolver(schema), defaultValues: { jurisdiction: "", licenseNumber: "", fullName: "" },
  });

  const statusQuery = useQuery({
    queryKey: ["professionalStatus"],
    queryFn: async () => (api as any).getProfessionalStatus(),
    retry: false,
  });
  const status: any = statusQuery.data;
  const statusValue: string = status?.status ?? app.professionalStatus ?? "not_submitted";
  const verified = statusValue === "verified";

  const applyVerified = () => {
    app.set({ role: "clinician" as any, professionalStatus: "verified", onboarded: true });
    router.replace("/(doctor)" as any);
  };

  const onSubmit = async (values: FormValues) => {
    setBusy(true); setError(null);
    try {
      const token = typeof auth.getAccessToken === "function" ? await auth.getAccessToken() : null;
      if (!token) throw new Error("Sign in first — verification is tied to your account.");
      await (api as any).submitVerification(values);
      setSubmitted(true);
      app.set({ professionalStatus: "pending" });
      await queryClient.invalidateQueries({ queryKey: ["professionalStatus"] });
    } catch (err) {
      setError(isOfflineError(err)
        ? "You are offline. Verification needs a connection; your local records are unaffected."
        : errorMessage(err, "Could not submit verification."));
    } finally { setBusy(false); }
  };

  return (
    <Screen title={t("verification.title", "Professional verification")}
      subtitle={t("verification.subtitle", "The doctor workspace unlocks only after verification against an authoritative register or manual review. Verification alone is not regulatory authorization.")}>
      <Card>
        <Badge label={titleCase(statusValue)} tone={verified ? "success" : statusValue === "pending" ? "warning" : "neutral"} />
        {statusQuery.isLoading ? (
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>{t("verification.checking", "Checking your status…")}</Text>
        ) : statusQuery.isError ? (
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
            {isOfflineError(statusQuery.error)
              ? t("verification.offline", "Offline — status cannot be refreshed. Doctor access follows the last verified status within its expiry.")
              : t("verification.error", "Status could not be loaded. Sign in and try again.")}
          </Text>
        ) : (
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
            {verified
              ? `${t("verification.verifiedBody", "Your clinician account is verified.")}${status?.jurisdiction ? ` ${status.jurisdiction}.` : ""}${status?.expiresAt ? ` ${t("verification.expires", "Expires")} ${formatDate(status.expiresAt)}.` : ""}`
              : statusValue === "pending"
                ? t("verification.pendingBody", "Your verification is under review. Patient features remain fully available meanwhile.")
                : statusValue === "rejected" || statusValue === "revoked" || statusValue === "expired"
                  ? t("verification.blockedBody", "Doctor features are disabled for this status. You may submit updated evidence below or contact support.")
                  : t("verification.noneBody", "No verification submitted yet. Guests and patients cannot enable doctor features.")}
          </Text>
        )}
        <Button label={t("verification.refresh", "Refresh status")} variant="secondary" onPress={() => statusQuery.refetch()} />
      </Card>

      {verified ? (
        <Button label={t("verification.openDoctor", "Open doctor workspace")} onPress={applyVerified} />
      ) : (
        <Card>
          <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>
            {t("verification.submitTitle", "Submit verification")}
          </Text>
          <Controller control={control} name="fullName" render={({ field }) => (
            <TextField label={t("verification.fullName", "Full legal name")} value={field.value} onChangeText={field.onChange}
              error={formState.errors.fullName?.message} autoCapitalize="words" />
          )} />
          <Controller control={control} name="jurisdiction" render={({ field }) => (
            <TextField label={t("verification.jurisdiction", "Licensing jurisdiction")} value={field.value} onChangeText={field.onChange}
              error={formState.errors.jurisdiction?.message} placeholder="e.g. Egypt" autoCapitalize="words" />
          )} />
          <Controller control={control} name="licenseNumber" render={({ field }) => (
            <TextField label={t("verification.license", "License number")} value={field.value} onChangeText={field.onChange}
              error={formState.errors.licenseNumber?.message} autoCapitalize="none"
              helper={t("verification.licenseHelper", "Sent only to the verification service over a secure connection. Never stored in local records.")} />
          )} />
          {submitted ? <Badge label={t("verification.submitted", "Submitted — under review")} tone="warning" /> : null}
          {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
          <Button label={t("verification.submit", "Submit for verification")} loading={busy} onPress={handleSubmit(onSubmit)} />
        </Card>
      )}
      <Button label={t("verification.patient", "Continue as patient")} variant="secondary"
        onPress={() => { app.set({ onboarded: true }); router.replace("/(patient)" as any); }} />
    </Screen>
  );
}
