import React, { useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, Screen, TextField } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { newId, nowIso, repo, useApp } from "../../src/features/hooks";
import { errorMessage } from "../../src/features/format";

type Choice = "guest" | "patient" | "clinician";

export default function Role() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const [choice, setChoice] = useState<Choice>(app.role === "clinician" ? "clinician" : app.role === "admin" ? "guest" : app.role);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const options: { value: Choice; title: string; body: string }[] = [
    { value: "guest", title: t("role.guest", "Guest"), body: t("role.guestBody", "Use Medora on this device without an account. Records stay local. Doctor features stay disabled.") },
    { value: "patient", title: t("role.patient", "Patient"), body: t("role.patientBody", "Your own records, medication information from vetted references, visit preparation and export.") },
    { value: "clinician", title: t("role.clinician", "Clinician"), body: t("role.clinicianBody", "Requires sign-in and professional verification before the doctor workspace unlocks. Verification alone is not regulatory authorization.") },
  ];

  const continueFlow = async () => {
    setBusy(true); setError(null);
    try {
      const profileId = app.profileId ?? newId();
      const displayName = name.trim() || (choice === "guest" ? "Guest" : "Me");
      // Clinician role is only granted after verification; until then stay patient.
      const effectiveRole = choice === "clinician" && app.professionalStatus !== "verified" ? "patient" : choice;
      await repo.upsertProfile({ id: profileId, role: effectiveRole, displayName, locale: app.locale, createdAt: nowIso() });
      let scopeId = app.patientScopeId;
      if (!scopeId) {
        const scope = await repo.createPatientScope({ ownerProfileId: profileId, displayName, createdAt: nowIso() });
        scopeId = scope?.id ?? profileId;
      }
      app.set({ role: effectiveRole as any, profileId, patientScopeId: scopeId });
      router.push("/(onboarding)/privacy" as any);
    } catch (err) {
      setError(errorMessage(err, "Could not save your profile on this device."));
    } finally { setBusy(false); }
  };

  return (
    <Screen title={t("role.title", "How will you use Medora?")}
      subtitle={t("role.subtitle", "Role checks are enforced in the services and backend, not only by hidden tabs.")}>
      {options.map((opt) => (
        <Card key={opt.value} onPress={() => setChoice(opt.value)} accessibilityLabel={opt.title}>
          <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>{opt.title}</Text>
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>{opt.body}</Text>
          {choice === opt.value ? <Badge label={t("common.selected", "Selected")} tone="accent" /> : null}
        </Card>
      ))}
      <TextField label={t("role.name", "Display name (optional)")} value={name} onChangeText={setName}
        placeholder={t("role.namePlaceholder", "e.g. Alex")} autoCapitalize="words"
        helper={t("role.nameHelper", "Stored only on this device in local mode.")} />
      {choice === "clinician" ? (
        <Card>
          <Badge label={t("role.verification", "Verification required")} tone="warning" />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
            {t("role.verificationBody", "You will sign in and submit professional verification later in setup. The doctor workspace stays locked until your status is verified.")}
          </Text>
        </Card>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
      <Button label={t("common.continue", "Continue")} loading={busy} onPress={continueFlow} />
    </Screen>
  );
}
