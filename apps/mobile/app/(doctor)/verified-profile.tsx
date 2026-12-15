import React from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, ListRow, Screen } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { repo, useApp } from "../../src/features/hooks";
import { LoadingRows } from "../../src/features/common";
import { formatDate, isOfflineError, titleCase } from "../../src/features/format";
import { api } from "../../src/api/client";

export default function VerifiedProfile() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const me = useQuery({ queryKey: ["me"], queryFn: async () => (api as any).getMe(), retry: false });
  const status = useQuery({ queryKey: ["professionalStatus"], queryFn: async () => (api as any).getProfessionalStatus(), retry: false });
  const profile = useQuery({
    queryKey: ["profile", app.profileId],
    queryFn: async () => (app.profileId ? repo.getProfile(app.profileId) : null),
    enabled: !!app.profileId,
  });
  const statusValue: string = status.data?.status ?? app.professionalStatus ?? "not_submitted";

  return (
    <Screen title={t("doctor.verifiedProfile", "Verified profile")}
      subtitle={t("doctor.verifiedSub", "Verification is checked against an authoritative register or manual review. It does not by itself establish regulatory authorization.")}>
      <Card>
        <Badge label={titleCase(statusValue)} tone={statusValue === "verified" ? "success" : statusValue === "pending" ? "warning" : "neutral"} />
        <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>
          {me.data?.displayName ?? me.data?.name ?? profile.data?.displayName ?? t("doctor.clinician", "Clinician")}
        </Text>
        {me.data?.email ? <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>{me.data.email}</Text> : null}
        {status.isLoading || me.isLoading ? <LoadingRows rows={2} /> : null}
        {(status.isError || me.isError) ? (
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
            {isOfflineError(status.error ?? me.error)
              ? t("verification.offline", "Offline — status cannot be refreshed. Doctor access follows the last verified status within its expiry.")
              : t("doctor.profileError", "Account details could not be loaded. Local workspace data is unaffected.")}
          </Text>
        ) : null}
      </Card>
      <ListRow title={t("verification.jurisdiction", "Licensing jurisdiction")} subtitle={status.data?.jurisdiction ?? t("common.notRecorded", "Not recorded")} />
      <ListRow title={t("doctor.expiry", "Verification expiry")}
        subtitle={status.data?.expiresAt ? formatDate(status.data.expiresAt) : t("common.notRecorded", "Not recorded")} />
      <ListRow title={t("doctor.role", "Role")} subtitle={titleCase(app.role)} />
      <Button label={t("verification.refresh", "Refresh status")} variant="secondary"
        onPress={() => { status.refetch(); me.refetch(); }} />
      {statusValue !== "verified" ? (
        <Button label={t("verification.submitTitle", "Submit verification")}
          onPress={() => router.push("/(onboarding)/verification-status" as any)} />
      ) : null}
    </Screen>
  );
}
