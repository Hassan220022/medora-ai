import React, { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { fontFace, radius, spacing, textStyles } from "@medora/design-system";
import { Badge, Banner, Button, Card, Screen, StepIndicator, TextField } from "../../src/ui/components";
import { Icon, type IconName } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import { newId, nowIso, repo, useApp } from "../../src/features/hooks";
import { errorMessage } from "../../src/features/format";

type Choice = "guest" | "patient" | "clinician";

const TOTAL_STEPS = 8;
const STEP = 2;

export default function Role() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const [choice, setChoice] = useState<Choice>(app.role === "clinician" ? "clinician" : app.role === "admin" ? "guest" : app.role);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const options: { value: Choice; title: string; body: string; icon: IconName }[] = [
    {
      value: "guest",
      title: t("role.guest", "Guest"),
      body: t("role.guestBody", "Use Medora on this device without an account. Records stay local. Doctor features stay disabled."),
      icon: "user",
    },
    {
      value: "patient",
      title: t("role.patient", "Patient"),
      body: t("role.patientBody", "Your own records, medication information from vetted references, visit preparation and export."),
      icon: "heart-pulse",
    },
    {
      value: "clinician",
      title: t("role.clinician", "Clinician"),
      body: t("role.clinicianBody", "Requires sign-in and professional verification before the doctor workspace unlocks. Verification alone is not regulatory authorization."),
      icon: "stethoscope",
    },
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
    <Screen
      title={t("role.title", "How will you use Medora?")}
      subtitle={t("role.subtitle", "Role checks are enforced in the services and backend, not only by hidden tabs.")}
      footer={
        <>
          {error ? (
            <Banner
              tone="danger"
              title={t("role.saveError", "Profile not saved")}
              body={error}
            />
          ) : null}
          <Button
            label={t("common.continue", "Continue")}
            icon="caret-right"
            iconPosition="trailing"
            loading={busy}
            onPress={continueFlow}
          />
        </>
      }
    >
      <StepIndicator steps={TOTAL_STEPS} current={STEP} label={t("role.stepLabel", "Role")} />

      <View style={{ gap: spacing[100] }}>
        {options.map((opt) => {
          const isSelected = choice === opt.value;
          return (
            <Card
              key={opt.value}
              onPress={() => setChoice(opt.value)}
              accessibilityLabel={opt.title}
              variant={isSelected ? "accent" : "default"}
              padding="md"
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[100] }}>
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: radius.md,
                    backgroundColor: isSelected ? theme.surface : theme.surfaceMuted,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name={opt.icon} size={20} color={isSelected ? theme.accent : theme.textMuted} />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: spacing[25] }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75], flexWrap: "wrap" }}>
                    <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: fontFace.semibold }}>
                      {opt.title}
                    </Text>
                    {isSelected ? (
                      <Badge label={t("common.selected", "Selected")} tone="accent" icon="check" />
                    ) : null}
                  </View>
                  <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
                    {opt.body}
                  </Text>
                </View>
              </View>
            </Card>
          );
        })}
      </View>

      <TextField
        label={t("role.name", "Display name (optional)")}
        value={name}
        onChangeText={setName}
        placeholder={t("role.namePlaceholder", "e.g. Alex")}
        autoCapitalize="words"
        icon="user"
        helper={t("role.nameHelper", "Stored only on this device in local mode.")}
      />

      {choice === "clinician" ? (
        <Banner
          tone="warning"
          icon="shield"
          title={t("role.verification", "Verification required")}
          body={t(
            "role.verificationBody",
            "You will sign in and submit professional verification later in setup. The doctor workspace stays locked until your status is verified.",
          )}
        />
      ) : null}
    </Screen>
  );
}
