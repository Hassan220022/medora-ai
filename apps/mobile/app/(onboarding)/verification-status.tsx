import React, { useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { fontFace, textStyles } from "@medora/design-system";
import { Badge, Banner, Button, Card, Screen, StepIndicator, TextField } from "../../src/ui/components";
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

const TOTAL_STEPS = 9;
const STEP = 8;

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
      if (!token) throw new Error("Sign in first, verification is tied to your account.");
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

  const statusTone = verified ? "success" : statusValue === "pending" ? "warning" : "neutral";
  const statusBody = verified
    ? `${t("verification.verifiedBody", "Your clinician account is verified.")}${status?.jurisdiction ? ` ${status.jurisdiction}.` : ""}${status?.expiresAt ? ` ${t("verification.expires", "Expires")} ${formatDate(status.expiresAt)}.` : ""}`
    : statusValue === "pending"
      ? t("verification.pendingBody", "Your verification is under review. Patient features remain fully available meanwhile.")
      : statusValue === "rejected" || statusValue === "revoked" || statusValue === "expired"
        ? t("verification.blockedBody", "Doctor features are disabled for this status. You may submit updated evidence below or contact support.")
        : t("verification.noneBody", "No verification submitted yet. Guests and patients cannot enable doctor features.");

  return (
    <Screen
      title={t("verification.title", "Professional verification")}
      subtitle={t("verification.subtitle", "The doctor workspace unlocks only after verification against an authoritative register or manual review. Verification alone is not regulatory authorization.")}
      footer={
        <Button
          label={t("verification.patient", "Continue as patient")}
          variant="secondary"
          onPress={() => { app.set({ onboarded: true }); router.replace("/(patient)" as any); }}
        />
      }
    >
      <StepIndicator steps={TOTAL_STEPS} current={STEP} label={t("verification.stepLabel", "Verification")} />

      <Card padding="lg">
        <Badge
          label={titleCase(statusValue)}
          tone={statusTone}
          icon={verified ? "check-circle" : statusValue === "pending" ? "clock" : "shield"}
        />
        {statusQuery.isLoading ? (
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {t("verification.checking", "Checking your status...")}
          </Text>
        ) : statusQuery.isError ? (
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
            {isOfflineError(statusQuery.error)
              ? t("verification.offline", "Offline. Status cannot be refreshed. Doctor access follows the last verified status within its expiry.")
              : t("verification.error", "Status could not be loaded. Sign in and try again.")}
          </Text>
        ) : (
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {statusBody}
          </Text>
        )}
        <Button
          label={t("verification.refresh", "Refresh status")}
          variant="secondary"
          icon="refresh"
          onPress={() => statusQuery.refetch()}
        />
      </Card>

      {verified ? (
        <Button
          label={t("verification.openDoctor", "Open doctor workspace")}
          icon="check-circle"
          onPress={applyVerified}
        />
      ) : (
        <Card padding="lg">
          <Text style={{ ...textStyles.heading6, color: theme.text, fontFamily: fontFace.semibold }}>
            {t("verification.submitTitle", "Submit verification")}
          </Text>
          <Controller control={control} name="fullName" render={({ field }) => (
            <TextField label={t("verification.fullName", "Full legal name")} value={field.value} onChangeText={field.onChange}
              error={formState.errors.fullName?.message} autoCapitalize="words" icon="user" />
          )} />
          <Controller control={control} name="jurisdiction" render={({ field }) => (
            <TextField label={t("verification.jurisdiction", "Licensing jurisdiction")} value={field.value} onChangeText={field.onChange}
              error={formState.errors.jurisdiction?.message} placeholder="e.g. Egypt" autoCapitalize="words" icon="building" />
          )} />
          <Controller control={control} name="licenseNumber" render={({ field }) => (
            <TextField label={t("verification.license", "License number")} value={field.value} onChangeText={field.onChange}
              error={formState.errors.licenseNumber?.message} autoCapitalize="none" icon="key"
              helper={t("verification.licenseHelper", "Sent only to the verification service over a secure connection. Never stored in local records.")} />
          )} />
          {submitted ? (
            <Badge label={t("verification.submitted", "Submitted, under review")} tone="warning" icon="clock" />
          ) : null}
          {error ? (
            <Banner
              tone="danger"
              icon="alert-circle"
              title={t("verification.errorTitle", "Verification not submitted")}
              body={error}
            />
          ) : null}
          <Button
            label={t("verification.submit", "Submit for verification")}
            icon="upload"
            loading={busy}
            onPress={handleSubmit(onSubmit)}
          />
        </Card>
      )}
    </Screen>
  );
}
