import React, { useEffect, useMemo, useState } from "react";
import { Linking, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useCameraPermissions } from "expo-camera";
import * as ImagePicker from "expo-image-picker";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Banner, Button, Card, InlineAlert, ListItem, Screen, SectionHeader, ToggleRow,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { newId, nowIso, repo, useApp, useConsent, usePatientScope } from "../../src/features/hooks";
import { confirmAction, LoadingRows } from "../../src/features/common";
import { errorMessage, formatDate, isOfflineError } from "../../src/features/format";
import { api } from "../../src/api/client";

export default function Permissions() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const queryClient = useQueryClient();
  const [camera, requestCamera] = useCameraPermissions();
  const [photos, setPhotos] = useState<string>("unknown");
  const [analytics, setAnalytics] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const consent = useConsent(scopeId);

  const grantsQuery = useQuery({
    queryKey: ["remoteConsents"],
    queryFn: async () => (api as any).listConsents(),
    enabled: !app.localOnly,
    retry: false,
  });
  const grants: any[] = Array.isArray(grantsQuery.data) ? grantsQuery.data : (grantsQuery.data as any)?.consents ?? [];
  const activeGrants = grants.filter((g: any) => !g.revokedAt);

  useEffect(() => {
    ImagePicker.getMediaLibraryPermissionsAsync()
      .then((p) => setPhotos(p.granted ? "granted" : p.canAskAgain ? "not asked" : "denied"))
      .catch(() => setPhotos("unknown"));
  }, []);

  const recordToggle = async (kind: string, granted: boolean, apply: () => void) => {
    apply();
    try {
      await repo.recordConsent({ id: newId(), patientScope: scopeId, kind, granted, createdAt: nowIso() });
      await queryClient.invalidateQueries({ queryKey: ["consent", scopeId] });
    } catch (err) { setError(errorMessage(err, "Could not record this permission choice.")); }
  };

  const latestConsent = useMemo(() => {
    const map: Record<string, any> = {};
    for (const event of ((consent.data ?? []) as any[])) {
      if (!map[event.kind]) map[event.kind] = event;
    }
    return map;
  }, [consent.data]);

  const revoke = (grant: any) => confirmAction(
    t("sharing.revokeTitle", "Revoke sharing?"),
    t("sharing.revokeBody", "The recipient loses connected access going forward. Anything already exported cannot be recalled."),
    t("sharing.revoke", "Revoke"),
    async () => {
      setBusyId(grant.id); setError(null);
      try {
        await (api as any).revokeConsent(grant.id);
        await queryClient.invalidateQueries({ queryKey: ["remoteConsents"] });
      } catch (err) {
        setError(isOfflineError(err)
          ? "You are offline. Revocation needs a connection and has not been applied on the service yet."
          : errorMessage(err, "Revocation failed."));
      } finally { setBusyId(null); }
    }, true);

  const analyticsConsent = latestConsent["analytics"];
  const localOnlyConsent = latestConsent["local_only_mode"];

  return (
    <Screen
      title={t("permissions.title", "Permissions")}
      subtitle={t("permissions.subtitle", "Medora asks only for what a feature needs, and records your data choices in consent history.")}
    >
      <Banner
        tone="info"
        icon="shield"
        title={t("permissions.localFirstTitle", "Local-first by default")}
        body={t("permissions.localFirstBody", "Your records live in an encrypted vault on this device. Nothing is uploaded, and no cloud model is used as a silent fallback.")}
      />

      <SectionHeader
        title={t("permissions.device", "Device permissions")}
        subtitle={t("permissions.deviceSub", "Requested only when a feature needs them, with a plain-language reason.")}
        icon="key"
      />
      <ListItem
        icon="camera"
        iconTone={camera?.granted ? "success" : "neutral"}
        title={t("permissions.camera", "Camera")}
        subtitle={camera?.granted ? t("permissions.granted", "Granted. Used only to scan documents into your vault.")
          : camera?.canAskAgain ? t("permissions.notGranted", "Not granted yet") : t("permissions.deniedSettings", "Denied. Enable it in system settings.")}
        badge={camera?.granted ? t("permissions.on", "On") : t("permissions.off", "Off")}
        badgeTone={camera?.granted ? "success" : "neutral"}
      />
      {camera && !camera.granted && camera.canAskAgain ? (
        <Button label={t("scanner.allowCamera", "Allow camera")} variant="secondary" icon="camera" onPress={requestCamera} />
      ) : null}
      <ListItem
        icon="document"
        iconTone={photos === "granted" ? "success" : "neutral"}
        title={t("permissions.photos", "Photo library")}
        subtitle={`${t("permissions.status", "Status")}: ${photos} · ${t("permissions.photosSub", "used only to import report photos you pick")}`}
        badge={photos === "granted" ? t("permissions.on", "On") : t("permissions.off", "Off")}
        badgeTone={photos === "granted" ? "success" : "neutral"}
      />
      <Button
        label={t("permissions.openSettings", "Open system settings")}
        variant="secondary"
        icon="settings"
        onPress={() => Linking.openSettings().catch(() => undefined)}
      />

      <SectionHeader
        title={t("permissions.data", "Data permissions")}
        subtitle={t("permissions.dataSub", "Each choice is written to your local consent history.")}
        icon="lock"
      />
      <ToggleRow
        title={t("localOnly.toggle", "Keep everything on this device")}
        subtitle={t("permissions.localOnlySub", "Local-only mode: no uploads, no cloud inference.")}
        icon="wifi-off"
        value={app.localOnly}
        onValueChange={(v) => recordToggle("local_only_mode", v, () => app.set({ localOnly: v }))}
      />
      <ToggleRow
        title={t("privacy.analytics", "Share anonymous usage analytics")}
        subtitle={t("privacy.analyticsSub", "Off by default. Never includes health content.")}
        icon="database"
        value={analytics}
        onValueChange={(v) => recordToggle("analytics", v, () => setAnalytics(v))}
      />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing[75] }}>
        <Badge
          label={`${t("permissions.localOnlyBadge", "Local-only")}: ${app.localOnly ? t("permissions.on", "On") : t("permissions.off", "Off")}`}
          tone={app.localOnly ? "success" : "neutral"}
          icon="lock"
        />
        <Badge
          label={`${t("permissions.analyticsBadge", "Analytics")}: ${analytics ? t("permissions.on", "On") : t("permissions.off", "Off")}`}
          tone={analytics ? "warning" : "neutral"}
          icon="info"
        />
        {localOnlyConsent?.createdAt ? (
          <Badge
            label={`${t("permissions.recorded", "Recorded")} ${formatDate(localOnlyConsent.createdAt)}`}
            tone="neutral"
            icon="clock"
          />
        ) : null}
        {analyticsConsent?.createdAt ? (
          <Badge
            label={`${t("permissions.analyticsRecorded", "Analytics choice recorded")} ${formatDate(analyticsConsent.createdAt)}`}
            tone="neutral"
            icon="clock"
          />
        ) : null}
      </View>
      {error ? <InlineAlert tone="danger" title={t("permissions.errorTitle", "Could not save that choice")} body={error} /> : null}

      <SectionHeader
        title={t("permissions.clinicianAccess", "Clinician access")}
        subtitle={t("permissions.clinicianAccessSub", "Connected grants are explicit, scoped and revocable. Nothing is shared silently.")}
        icon="stethoscope"
      />
      {app.localOnly ? (
        <Card variant="muted">
          <Badge label={t("localOnly.on", "Local-only on")} tone="success" icon="lock" />
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {t("permissions.localOnlyAccessBody", "Connected sharing is off in local-only mode. No clinician has connected access to your records. You can still export a reviewed summary yourself.")}
          </Text>
        </Card>
      ) : grantsQuery.isLoading ? (
        <LoadingRows rows={2} />
      ) : grantsQuery.isError ? (
        <Card variant="warning">
          <Badge
            label={isOfflineError(grantsQuery.error) ? t("common.offline", "Offline") : t("sharing.loadError", "Could not load grants")}
            tone="warning"
            icon="wifi-off"
          />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
            {t("sharing.loadErrorBody", "Sharing grants live on the connected service and cannot be shown right now. Local records are unaffected.")}
          </Text>
          <Button label={t("common.retry", "Try again")} variant="secondary" icon="refresh" onPress={() => grantsQuery.refetch()} />
        </Card>
      ) : activeGrants.length === 0 ? (
        <Card variant="muted">
          <Badge label={t("permissions.noAccess", "No clinician access")} tone="neutral" icon="lock" />
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {t("sharing.noneBody", "No consent grants exist for this account. Connected sharing arrives after governance approval; until then, use reviewed export.")}
          </Text>
        </Card>
      ) : activeGrants.map((grant: any) => (
        <Card key={grant.id}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75], flexWrap: "wrap" }}>
            <Badge label={t("permissions.accessActive", "Access active")} tone="accent" icon="key" />
            <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
              {grant.createdAt ? formatDate(grant.createdAt) : ""}
              {grant.expiresAt ? ` · ${t("doctor.expires", "Expires")} ${formatDate(grant.expiresAt)}` : ""}
            </Text>
          </View>
          <Text style={{ ...textStyles.title3, color: theme.text, fontFamily: fontFace.semibold }}>
            {`${t("sharing.sharedWith", "Shared with")} ${grant.granteeId ?? t("sharing.recipient", "recipient")}`}
          </Text>
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {Array.isArray(grant.scope) ? grant.scope.join(", ") : String(grant.scope ?? "")}
          </Text>
          <Button
            label={t("sharing.revoke", "Revoke")}
            variant="danger"
            icon="trash"
            loading={busyId === grant.id}
            onPress={() => revoke(grant)}
          />
        </Card>
      ))}

      <Card variant="muted">
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
          {t("permissions.note", "Microphone, notifications and health-platform access are not requested in this version. If a future feature needs them, Medora will ask in context with a plain-language reason.")}
        </Text>
      </Card>

      <Button
        label={t("permissions.consentHistory", "Consent history")}
        variant="secondary"
        icon="clock"
        onPress={() => router.push("/(shared)/consent-history" as any)}
      />
      <Button
        label={t("permissions.sharing", "Sharing")}
        variant="secondary"
        icon="share"
        onPress={() => router.push("/(shared)/sharing" as any)}
      />
    </Screen>
  );
}
