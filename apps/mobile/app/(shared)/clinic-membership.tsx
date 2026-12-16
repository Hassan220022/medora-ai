import React, { useState } from "react";
import { Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { can } from "@medora/medical-policy";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Button, Card, HeroHeader, ListItem, Screen, SectionHeader, TextField,
} from "../../src/ui/components";
import { Icon } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import { newId, nowIso, repo, useApp, usePatientScope } from "../../src/features/hooks";
import { LoadingRows } from "../../src/features/common";
import { isOfflineError, titleCase } from "../../src/features/format";
import { api } from "../../src/api/client";

export default function ClinicMembership() {
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const [clinicCode, setClinicCode] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const isClinician = can(app.role, "clinician_workspace");

  const me = useQuery({
    queryKey: ["me"],
    queryFn: async () => (api as any).getMe(),
    enabled: !app.localOnly,
    retry: false,
  });
  const org = me.data?.organization ?? me.data?.clinic ?? null;
  const memberships: any[] = me.data?.memberships ?? (org ? [{ organization: org, role: me.data?.organizationRole }] : []);

  const recordInterest = async () => {
    await repo.recordConsent({
      id: newId(), patientScope: scopeId, kind: "clinic_membership_interest", granted: true,
      detail: clinicCode.trim() ? `Clinic code provided locally: ${clinicCode.trim()}` : "Interested in clinic membership",
      createdAt: nowIso(),
    }).catch(() => undefined);
    setNotice(t("clinic.recorded", "Interest recorded locally. Clinic teams unlock after organization governance approval — no data was sent."));
    setClinicCode("");
  };

  return (
    <Screen>
      <HeroHeader
        icon="building"
        tone={isClinician ? "accent" : "warning"}
        title={t("shared.clinic", "Clinic membership")}
        subtitle={t("clinic.subtitle", "Organization and team access for verified clinicians, governed separately from personal records.")}
        badge={isClinician ? undefined : t("gate.badge", "Verified clinicians only")}
        badgeTone="warning"
        meta={[
          { label: t("doctor.role", "Role"), value: titleCase(app.role) },
          { label: t("settings.data", "Data"), value: app.localOnly ? t("localOnly.on", "Local-only on") : t("sharing.active", "Active") },
        ]}
      />

      {!isClinician ? (
        <Card variant="warning" padding="lg">
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75] }}>
            <Icon name="shield" size={20} color={theme.warning} />
            <Badge label={t("gate.badge", "Verified clinicians only")} tone="warning" icon="shield" />
          </View>
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
            {t("clinic.patientBody", "Clinic membership applies to verified clinician accounts. Patient and guest records are never visible to a clinic without your explicit consent grant.")}
          </Text>
        </Card>
      ) : null}

      <SectionHeader title={t("clinic.accessTitle", "Clinic access")} icon="users" />
      {app.localOnly ? (
        <Card variant="accent" padding="lg">
          <Badge label={t("localOnly.on", "Local-only on")} tone="success" icon="wifi-off" />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
            {t("clinic.localOnlyBody", "Clinic membership is a connected feature and is off in local-only mode. Your local workspace remains fully available.")}
          </Text>
        </Card>
      ) : me.isLoading ? <LoadingRows rows={2} />
        : me.isError ? (
          <Card variant="warning" padding="lg">
            <Badge
              label={isOfflineError(me.error) ? t("common.offline", "Offline") : t("clinic.loadError", "Membership unavailable")}
              tone="warning"
              icon={isOfflineError(me.error) ? "wifi-off" : "warning"}
            />
            <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
              {t("clinic.loadErrorBody", "Organization membership could not be loaded. Local patient scopes are unaffected.")}
            </Text>
            <Button label={t("common.retry", "Try again")} variant="secondary" icon="refresh" onPress={() => me.refetch()} />
          </Card>
        ) : memberships.length === 0 ? (
          <Card variant="muted" padding="lg">
            <Badge label={t("clinic.none", "No clinic membership")} tone="neutral" icon="building" />
            <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
              {t("clinic.noneBody", "This account belongs to no clinic organization yet. Team workspaces, shared patient grants and clinic roles arrive after organization governance approval.")}
            </Text>
          </Card>
        ) : (
          <View style={{ gap: spacing[75] }}>
            {memberships.map((m: any, i: number) => (
              <ListItem
                key={m.id ?? i}
                icon="building"
                iconTone="accent"
                title={m.organization?.name ?? m.organizationName ?? t("clinic.organization", "Organization")}
                subtitle={m.role ? titleCase(m.role) : t("clinic.member", "Member")}
                right={<Badge label={t("doctor.current", "Current")} tone="success" icon="check-circle" />}
              />
            ))}
          </View>
        )}

      <SectionHeader title={t("clinic.joinTitle", "Join a clinic")} icon="plus" />
      <Card padding="lg">
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
          {t("clinic.joinBody", "Enter an invitation code from your clinic administrator. Joining never uploads local records; patient sharing still needs per-patient consent.")}
        </Text>
        <TextField label={t("clinic.code", "Invitation code")} value={clinicCode} onChangeText={setClinicCode}
          autoCapitalize="none" placeholder="CLINIC-XXXX" icon="key" />
        {notice ? <Badge label={notice} tone="success" icon="check-circle" /> : null}
        <Button label={t("clinic.request", "Request to join")} variant="secondary" icon="users"
          disabled={!clinicCode.trim()} onPress={recordInterest} />
      </Card>
    </Screen>
  );
}
