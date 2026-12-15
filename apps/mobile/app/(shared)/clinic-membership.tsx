import React, { useState } from "react";
import { Text } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { can } from "@medora/medical-policy";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, ListRow, Screen, TextField } from "../../src/ui/components";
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
    <Screen title={t("shared.clinic", "Clinic membership")}
      subtitle={t("clinic.subtitle", "Organization and team access for verified clinicians, governed separately from personal records.")}>
      {!isClinician ? (
        <Card>
          <Badge label={t("gate.badge", "Verified clinicians only")} tone="warning" />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
            {t("clinic.patientBody", "Clinic membership applies to verified clinician accounts. Patient and guest records are never visible to a clinic without your explicit consent grant.")}
          </Text>
        </Card>
      ) : null}
      {app.localOnly ? (
        <Card>
          <Badge label={t("localOnly.on", "Local-only on")} tone="success" />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
            {t("clinic.localOnlyBody", "Clinic membership is a connected feature and is off in local-only mode. Your local workspace remains fully available.")}
          </Text>
        </Card>
      ) : me.isLoading ? <LoadingRows rows={2} />
        : me.isError ? (
          <Card>
            <Badge label={isOfflineError(me.error) ? t("common.offline", "Offline") : t("clinic.loadError", "Membership unavailable")} tone="warning" />
            <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
              {t("clinic.loadErrorBody", "Organization membership could not be loaded. Local patient scopes are unaffected.")}
            </Text>
            <Button label={t("common.retry", "Try again")} variant="secondary" onPress={() => me.refetch()} />
          </Card>
        ) : memberships.length === 0 ? (
          <Card>
            <Badge label={t("clinic.none", "No clinic membership")} tone="neutral" />
            <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
              {t("clinic.noneBody", "This account belongs to no clinic organization yet. Team workspaces, shared patient grants and clinic roles arrive after organization governance approval.")}
            </Text>
          </Card>
        ) : memberships.map((m: any, i: number) => (
          <ListRow key={m.id ?? i}
            title={m.organization?.name ?? m.organizationName ?? t("clinic.organization", "Organization")}
            subtitle={m.role ? titleCase(m.role) : t("clinic.member", "Member")}
            right={<Badge label={t("doctor.current", "Current")} tone="success" />} />
        ))}

      <Card>
        <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>
          {t("clinic.joinTitle", "Join a clinic")}
        </Text>
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
          {t("clinic.joinBody", "Enter an invitation code from your clinic administrator. Joining never uploads local records; patient sharing still needs per-patient consent.")}
        </Text>
        <TextField label={t("clinic.code", "Invitation code")} value={clinicCode} onChangeText={setClinicCode}
          autoCapitalize="none" placeholder="CLINIC-XXXX" />
        {notice ? <Badge label={notice} tone="success" /> : null}
        <Button label={t("clinic.request", "Request to join")} variant="secondary"
          disabled={!clinicCode.trim()} onPress={recordInterest} />
      </Card>
    </Screen>
  );
}
