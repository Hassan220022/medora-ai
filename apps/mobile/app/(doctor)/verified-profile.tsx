import React from "react";
import { View } from "react-native";
import { useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Banner, Button, HeroHeader, ListItem, Screen, SectionHeader, SkeletonCard,
} from "../../src/ui/components";
import { spacing } from "@medora/design-system";
import { repo, useApp } from "../../src/features/hooks";
import { formatDate, isOfflineError, titleCase } from "../../src/features/format";
import { api } from "../../src/api/client";

export default function VerifiedProfile() {
  const router = useRouter();
  const { t } = useTranslation();
  const app = useApp();
  const me = useQuery({ queryKey: ["me"], queryFn: async () => (api as any).getMe(), retry: false });
  const status = useQuery({ queryKey: ["professionalStatus"], queryFn: async () => (api as any).getProfessionalStatus(), retry: false });
  const profile = useQuery({
    queryKey: ["profile", app.profileId],
    queryFn: async () => (app.profileId ? repo.getProfile(app.profileId) : null),
    enabled: !!app.profileId,
  });
  const statusValue: string = status.data?.status ?? app.professionalStatus ?? "not_submitted";
  const displayName = me.data?.displayName ?? me.data?.name ?? profile.data?.displayName ?? t("doctor.clinician", "Clinician");
  const loading = status.isLoading || me.isLoading;
  const errored = status.isError || me.isError;

  return (
    <Screen
      footer={
        <>
          {statusValue !== "verified" ? (
            <Button
              label={t("verification.submitTitle", "Submit verification")}
              icon="shield"
              onPress={() => router.push("/(onboarding)/verification-status" as any)}
            />
          ) : null}
          <Button
            label={t("verification.refresh", "Refresh status")}
            variant="secondary"
            icon="refresh"
            loading={loading}
            onPress={() => { status.refetch(); me.refetch(); }}
          />
        </>
      }
    >
      <HeroHeader
        eyebrow={t("doctor.credentials", "Credentials")}
        title={displayName}
        subtitle={t("doctor.verifiedSub", "Verification is checked against an authoritative register or manual review. It does not by itself establish regulatory authorization.")}
        icon="shield"
        tone={statusValue === "verified" ? "success" : statusValue === "pending" ? "warning" : "neutral"}
        badge={`${t("doctor.status", "Status")}: ${titleCase(statusValue)}`}
        badgeTone={statusValue === "verified" ? "success" : statusValue === "pending" ? "warning" : "neutral"}
        meta={me.data?.email ? [{ label: t("doctor.email", "Email"), value: String(me.data.email) }] : undefined}
      />

      {loading ? <SkeletonCard lines={2} /> : null}

      {errored ? (
        <Banner
          tone={isOfflineError(status.error ?? me.error) ? "warning" : "danger"}
          icon={isOfflineError(status.error ?? me.error) ? "wifi-off" : "alert-circle"}
          title={isOfflineError(status.error ?? me.error)
            ? t("verification.offlineTitle", "Offline — status cannot be refreshed")
            : t("doctor.profileErrorTitle", "Account details could not be loaded")}
          body={isOfflineError(status.error ?? me.error)
            ? t("verification.offline", "Offline — status cannot be refreshed. Doctor access follows the last verified status within its expiry.")
            : t("doctor.profileError", "Account details could not be loaded. Local workspace data is unaffected.")}
        />
      ) : null}

      <SectionHeader title={t("doctor.credentialDetails", "Credential details")} icon="clipboard" />

      <View style={{ gap: spacing[100] }}>
        <ListItem
          icon="building"
          iconTone="accent"
          title={t("verification.jurisdiction", "Licensing jurisdiction")}
          subtitle={status.data?.jurisdiction ?? t("common.notRecorded", "Not recorded")}
          variant="muted"
        />
        <ListItem
          icon="calendar"
          iconTone={status.data?.expiresAt ? "accent" : "neutral"}
          title={t("doctor.expiry", "Verification expiry")}
          subtitle={status.data?.expiresAt ? formatDate(status.data.expiresAt) : t("common.notRecorded", "Not recorded")}
          variant="muted"
        />
        <ListItem
          icon="user"
          iconTone="accent"
          title={t("doctor.role", "Role")}
          subtitle={titleCase(app.role)}
          badge={titleCase(statusValue)}
          badgeTone={statusValue === "verified" ? "success" : statusValue === "pending" ? "warning" : "neutral"}
          variant="muted"
        />
      </View>
    </Screen>
  );
}
