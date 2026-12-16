import React, { useState } from "react";
import { Alert, Image, Share, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { spacing, textStyles } from "@medora/design-system";
import { can, type Capability } from "@medora/medical-policy";
import { useTranslation } from "react-i18next";
import { AiOutputView, Badge, Banner, Button, Card, ErrorState, SkeletonCard } from "../ui/components";
import { Icon } from "../ui/icons";
import { useTheme } from "../theme/ThemeProvider";
import { repo, useApp, useEngineStatus } from "./hooks";
import { engineStateLabel, errorMessage } from "./format";
import type { AiResult } from "../shared/types";
import * as repoModule from "../db/repositories";

export function RedFlagBanner({ guidance }: { guidance: string }) {
  const { theme } = useTheme();
  const { t } = useTranslation();
  return (
    <Banner tone="danger" icon="warning" title={t("redFlag.title", "This may need urgent care")}>
      <Text style={{ ...textStyles.body3, color: theme.text, fontFamily: "Manrope_400Regular" }}>{guidance}</Text>
      <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
        {t("redFlag.body", "Medora is not an emergency service and cannot tell you that urgent care is unnecessary.")}
      </Text>
    </Banner>
  );
}

export function EngineBanner({ compact, hideAction }: { compact?: boolean; hideAction?: boolean }) {
  const { theme } = useTheme();
  const router = useRouter();
  const { t } = useTranslation();
  const { state, available, probing } = useEngineStatus();
  // `hideAction` drops the "Open model manager" button on screens that already
  // own model install and verification, so the banner never links to the
  // screen the reader is standing on.
  if (available && state === "ready") {
    return (
      <Banner tone="success" icon="cpu">
        <View style={{ gap: spacing[50] }}>
          <Badge label={t("engine.ready", "On-device AI ready")} tone="success" icon="check-circle" />
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
            {t("engine.readyBody", "Explanations run on this device. No cloud inference fallback is used.")}
          </Text>
        </View>
      </Banner>
    );
  }
  return (
    <Banner
      tone="warning"
      icon="cpu"
      action={hideAction ? undefined : (
        <Button
          label={t("engine.openManager", "Open model manager")}
          variant="secondary"
          size="sm"
          icon="cpu"
          onPress={() => router.push("/(shared)/model-manager" as any)}
        />
      )}
    >
      <View style={{ gap: spacing[50] }}>
        <Badge
          label={probing ? t("engine.checking", "Checking on-device AI") : engineStateLabel(state)}
          tone="warning"
          icon="database"
        />
        <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
          {compact
            ? t("engine.unavailableShort", "AI explanations are unavailable until the on-device model is installed. Your records still work offline.")
            : t("engine.unavailable", "AI explanations stay unavailable until the on-device model is downloaded and verified on a supported device. Medora never swaps in a cloud model silently and never invents an answer. Your records, timeline and exports still work offline.")}
        </Text>
      </View>
    </Banner>
  );
}

/** Renders every AiResult status honestly — red flag first, never fake answers. */
export function AiResultView({ result }: { result: AiResult | null }) {
  const { t } = useTranslation();
  if (!result) return null;
  if (result.status === "red_flag") return <RedFlagBanner guidance={result.guidance} />;
  if (result.status === "engine_unavailable") {
    return (
      <ErrorState
        title={t("ai.unavailableTitle", "On-device AI unavailable")}
        body={`${result.message} ${t("ai.unavailableBody", "No answer was generated and nothing was sent to a cloud model.")}`}
      />
    );
  }
  return <AiOutputView output={result.output} />;
}

/** Role gate: guests/patients get an explanation + route onward, never doctor UI. */
export function RoleGate({ capability, children }: { capability: Capability; children: React.ReactNode }) {
  const app = useApp();
  const { theme } = useTheme();
  const router = useRouter();
  const { t } = useTranslation();
  if (can(app.role, capability)) return <>{children}</>;
  return (
    <Card padding="lg">
      <View
        style={{
          width: "100%",
          height: 168,
          borderRadius: 16,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: theme.border,
          backgroundColor: theme.surfaceMuted,
        }}
      >
        <Image
          source={require("../../assets/illustrations/doctor-hero.png")}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
          style={{ width: "100%", height: "100%" }}
        />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75] }}>
        <Icon name="shield" size={22} color={theme.warning} />
        <Badge label={t("gate.badge", "Verified clinicians only")} tone="warning" />
      </View>
      <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>
        {t("gate.title", "This area needs a verified clinician account")}
      </Text>
      <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
        {t("gate.body", "Guest and patient mode cannot enable doctor features. Sign in and complete professional verification. Role checks in the services enforce access, not hidden tabs.")}
      </Text>
      <Button label={t("gate.verify", "Sign in and verify")} onPress={() => router.push("/(onboarding)/sign-in" as any)} />
      <Button label={t("gate.patient", "Continue as patient")} variant="secondary"
        onPress={() => router.replace("/(patient)" as any)} />
    </Card>
  );
}

/** Synthetic demo seed — dev/demo only, always labeled SYNTHETIC. */
export function DemoSeedButton() {
  const app = useApp();
  const { theme } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(app.demoMode);
  const [error, setError] = useState<string | null>(null);
  const isDev = typeof __DEV__ !== "undefined" && __DEV__;
  if (!isDev && !app.demoMode) return null;
  const seed = async () => {
    setBusy(true); setError(null);
    try {
      const fn = (repoModule as any).seedDemoData ?? repo.seedDemoData;
      if (typeof fn !== "function") throw new Error("Demo seed is not available in this build.");
      await fn();
      app.set({ demoMode: true });
      await queryClient.invalidateQueries();
      setDone(true);
    } catch (err) {
      setError(errorMessage(err, "Could not load synthetic demo data."));
    } finally { setBusy(false); }
  };
  return (
    <Card>
      <Badge label="SYNTHETIC DEMO DATA" tone="warning" icon="database" />
      <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
        Loads clearly labeled synthetic records for demonstration only. Never use with real patient data.
      </Text>
      {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
      <Button label={done ? "SYNTHETIC demo data loaded" : "Load SYNTHETIC demo data"} variant="secondary"
        icon={done ? "check-circle" : "database"}
        loading={busy} disabled={done} onPress={seed} />
      {done && !app.patientScopeId ? (
        <Button label="Open SYNTHETIC demo" onPress={() => {
          const demoIds = (repoModule as any).DEMO_IDS;
          app.set({
            role: "patient",
            patientScopeId: demoIds?.patientScope ?? "00000000-0000-4000-8000-000000000002",
            profileId: demoIds?.profile ?? "00000000-0000-4000-8000-000000000001",
          });
          router.replace("/(patient)" as any);
        }} />
      ) : null}
    </Card>
  );
}

export function confirmAction(title: string, body: string, confirmLabel: string, onConfirm: () => void, destructive = false) {
  Alert.alert(title, body, [
    { text: "Cancel", style: "cancel" },
    { text: confirmLabel, style: destructive ? "destructive" : "default", onPress: onConfirm },
  ]);
}

export async function shareText(title: string, message: string): Promise<void> {
  await Share.share({ title, message });
}

export function LoadingRows({ rows = 3 }: { rows?: number }) {
  return (
    <View style={{ gap: spacing[100] }} accessibilityLabel="Loading">
      {Array.from({ length: rows }).map((_, i) => <SkeletonCard key={i} lines={2} icon />)}
    </View>
  );
}
