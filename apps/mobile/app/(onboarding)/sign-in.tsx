import React, { useState } from "react";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Banner, Button, ListItem, Screen, StepIndicator } from "../../src/ui/components";
import { useApp } from "../../src/features/hooks";
import { errorMessage } from "../../src/features/format";
import { api } from "../../src/api/client";
import * as authModule from "../../src/api/auth";

const auth: any = authModule as any;

const TOTAL_STEPS = 8;
const STEP = 7;

export default function SignIn() {
  const router = useRouter();
  const { t } = useTranslation();
  const app = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const configured = (() => { try { return typeof auth.isAuthConfigured === "function" ? !!auth.isAuthConfigured() : false; } catch { return false; } })();

  const finish = () => {
    app.set({ onboarded: true });
    router.replace((app.role === "clinician" ? "/(doctor)" : "/(patient)") as any);
  };

  const signIn = async () => {
    setBusy(true); setError(null);
    try {
      const ok = await auth.signInWithPkce();
      if (!ok) { setError(t("signIn.cancelled", "Sign-in was not completed. You can continue as guest and sign in later.")); return; }
      try {
        const me: any = await (api as any).getMe();
        if (me?.id) app.set({ profileId: String(me.id) });
        const status: any = await (api as any).getProfessionalStatus().catch(() => null);
        if (status?.status) app.set({ professionalStatus: status.status });
        if (status?.status === "verified") app.set({ role: "clinician" as any });
      } catch { /* account details refresh later; sign-in itself succeeded */ }
      app.set({ onboarded: true });
      router.push("/(onboarding)/verification-status" as any);
    } catch (err) {
      setError(errorMessage(err, "Sign-in failed. Check your connection and try again, or continue as guest."));
    } finally { setBusy(false); }
  };

  return (
    <Screen
      title={t("signIn.title", "Sign in (optional)")}
      subtitle={t("signIn.subtitle", "Guest mode works fully offline. An account is needed only for clinician verification and connected features.")}
      footer={
        <>
          <Button
            label={t("signIn.button", "Sign in securely")}
            icon="key"
            loading={busy}
            disabled={!configured}
            onPress={signIn}
          />
          <Button
            label={app.role === "guest" ? t("signIn.guest", "Continue as guest") : t("signIn.skip", "Skip for now")}
            variant="secondary"
            onPress={finish}
          />
          <Button
            label={t("signIn.verification", "Check verification status")}
            variant="ghost"
            icon="shield"
            onPress={() => router.push("/(onboarding)/verification-status" as any)}
          />
        </>
      }
    >
      <StepIndicator steps={TOTAL_STEPS} current={STEP} label={t("signIn.stepLabel", "Sign in")} />

      <ListItem
        icon="stethoscope"
        iconTone="accent"
        title={t("signIn.whyVerifyTitle", "Clinician verification")}
        subtitle={t("signIn.whyVerifyBody", "Account sign-in is required before professional verification can be submitted and reviewed.")}
      />
      <ListItem
        icon="globe"
        iconTone="neutral"
        title={t("signIn.whyConnectedTitle", "Connected features")}
        subtitle={t("signIn.whyConnectedBody", "Appointments, sharing and verification need an account. Each connected action still asks for consent.")}
      />
      <ListItem
        icon="lock"
        iconTone="success"
        title={t("signIn.whyLocalTitle", "Records stay on this device")}
        subtitle={t("signIn.whyLocalBody", "Signing in does not upload your records. They stay in the encrypted local vault.")}
      />

      {app.localOnly ? (
        <Banner
          tone="success"
          icon="lock"
          title={t("localOnly.on", "Local-only on")}
          body={t("signIn.localOnlyBody", "You chose local-only mode. Signing in is a connected action: it contacts the account service, but your records still stay on this device and are never uploaded silently.")}
        />
      ) : null}

      {!configured ? (
        <Banner
          tone="warning"
          icon="alert-circle"
          title={t("signIn.notConfigured", "Sign-in not configured in this build")}
          body={t("signIn.notConfiguredBody", "No identity provider is configured for this build, so account sign-in and clinician verification are unavailable here. Guest and patient features work fully offline.")}
        />
      ) : null}

      {error ? (
        <Banner tone="danger" icon="alert-circle" title={t("signIn.errorTitle", "Sign-in not completed")} body={error} />
      ) : null}
    </Screen>
  );
}
