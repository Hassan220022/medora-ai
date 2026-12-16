import React from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import { useTheme } from "../../src/theme/ThemeProvider";
import {
  Badge,
  Button,
  Card,
  ListItem,
  MetricRow,
  Screen,
  SectionHeader,
  SkeletonCard,
  StepIndicator,
  SummaryBanner,
} from "../../src/ui/components";
import { useEngineStatus } from "../../src/features/hooks";
import { formatBytes, titleCase } from "../../src/features/format";

const TOTAL_STEPS = 8;
const STEP = 4;

export default function Capability() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const { capabilities, probing, available, refetch } = useEngineStatus();
  const profile = capabilities?.certifiedProfile;

  const profileTone = profile === "certified" ? "success" : profile === "experimental" ? "warning" : "danger";
  const profileLabel =
    profile === "certified"
      ? t("capability.certified", "Certified profile")
      : profile === "experimental"
        ? t("capability.experimental", "Experimental profile")
        : t("capability.unsupported", "Unsupported for on-device AI");
  const profileBody =
    profile === "unsupported"
      ? t("capability.unsupportedBody", "This device does not meet the memory or runtime requirements for the on-device model. You can still organize records and prepare visits; explanations will show an honest unavailable state.")
      : profile === "experimental"
        ? t("capability.experimentalBody", "This device may run the model with reduced context. Performance is not guaranteed and is validated per device.")
        : t("capability.certifiedBody", "This device matches a certified profile for the on-device model.");

  return (
    <Screen
      title={t("capability.title", "Device capability check")}
      subtitle={t("capability.subtitle", "On-device AI needs enough memory and storage. Medora stays useful without it: records, timeline and exports work regardless.")}
      footer={
        <>
          <Button
            label={t("common.continue", "Continue")}
            icon="caret-right"
            iconPosition="trailing"
            onPress={() => router.push("/(onboarding)/model-download" as any)}
          />
          <Button
            label={t("capability.skip", "Skip AI setup, use records only")}
            variant="ghost"
            onPress={() => router.push("/(onboarding)/local-only" as any)}
          />
        </>
      }
    >
      <StepIndicator steps={TOTAL_STEPS} current={STEP} label={t("capability.stepLabel", "Device capability")} />

      {probing ? (
        <View style={{ gap: spacing[100] }}>
          <SkeletonCard lines={1} icon />
          <SkeletonCard lines={2} />
        </View>
      ) : !capabilities ? (
        <Card variant="warning" padding="lg">
          <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap" }}>
            <Badge label={t("capability.unknown", "Capability unknown")} tone="warning" icon="warning" />
            <Badge
              label={available ? t("engine.ready", "On-device AI ready") : t("engine.notReady", "Model not installed yet")}
              tone={available ? "success" : "neutral"}
            />
          </View>
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
            {t("capability.unknownBody", "The native engine could not report this device's capabilities (for example in a web or simulator build). AI features will stay honestly unavailable until a supported device build is used. Simulator checks never prove real-device performance.")}
          </Text>
          <Button
            label={t("common.retry", "Check again")}
            variant="secondary"
            icon="refresh"
            onPress={() => refetch()}
          />
        </Card>
      ) : (
        <>
          <SummaryBanner
            icon={profile === "unsupported" ? "warning" : "cpu"}
            tone={profileTone}
            title={profileLabel}
            subtitle={profileBody}
            badge={available ? t("engine.ready", "On-device AI ready") : t("engine.notReady", "Model not installed yet")}
            badgeTone={available ? "success" : "neutral"}
          />

          <MetricRow
            items={[
              {
                label: t("capability.ram", "Memory"),
                value: formatBytes(capabilities.totalRamBytes),
                icon: "cpu",
                hint: capabilities.availableRamBytes
                  ? `${formatBytes(capabilities.availableRamBytes)} ${t("capability.available", "available")}`
                  : undefined,
              },
              {
                label: t("capability.storage", "Free storage"),
                value: formatBytes(capabilities.freeStorageBytes),
                icon: "database",
              },
            ]}
          />

          <SectionHeader title={t("capability.details", "Details")} icon="info" />

          <View style={{ gap: spacing[100] }}>
            <ListItem
              icon="cpu"
              iconTone="neutral"
              title={t("capability.platform", "Platform")}
              subtitle={`${titleCase(capabilities.platform)} · ${capabilities.osVersion}`}
            />
            <ListItem
              icon="sparkle"
              iconTone="neutral"
              title={t("capability.accel", "Acceleration")}
              subtitle={`GPU ${capabilities.gpuSupported ? "supported" : "not supported"} · TPU ${capabilities.tpuSupported ? "supported" : "not supported"} · Thermal ${capabilities.thermalState}`}
            />
            <ListItem
              icon="checklist"
              iconTone="neutral"
              title={t("capability.features", "Model features")}
              subtitle={`Text ${capabilities.features.text ? "yes" : "no"} · Vision ${capabilities.features.vision ? "yes" : "no"} · Audio ${capabilities.features.audio ? "yes" : "no"} · Tool calling ${capabilities.features.toolCalling ? "yes" : "no"}`}
            />
          </View>
        </>
      )}
    </Screen>
  );
}
