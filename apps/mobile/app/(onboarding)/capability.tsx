import React from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { spacing, textStyles } from "@medora/design-system";
import { Badge, Button, Card, ListRow, Screen, SectionTitle } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useEngineStatus } from "../../src/features/hooks";
import { LoadingRows } from "../../src/features/common";
import { formatBytes, titleCase } from "../../src/features/format";

export default function Capability() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const { capabilities, probing, available, refetch } = useEngineStatus();
  const profile = capabilities?.certifiedProfile;
  return (
    <Screen title={t("capability.title", "Device capability check")}
      subtitle={t("capability.subtitle", "On-device AI needs enough memory and storage. Medora stays useful without it — records, timeline and exports work regardless.")}>
      {probing ? <LoadingRows rows={3} /> : !capabilities ? (
        <Card>
          <Badge label={t("capability.unknown", "Capability unknown")} tone="warning" />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
            {t("capability.unknownBody", "The native engine could not report this device's capabilities (for example in a web or simulator build). AI features will stay honestly unavailable until a supported device build is used. Simulator checks never prove real-device performance.")}
          </Text>
          <Button label={t("common.retry", "Check again")} variant="secondary" onPress={() => refetch()} />
        </Card>
      ) : (
        <>
          <Card>
            <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap" }}>
              <Badge label={profile === "certified" ? t("capability.certified", "Certified profile")
                : profile === "experimental" ? t("capability.experimental", "Experimental profile")
                : t("capability.unsupported", "Unsupported for on-device AI")}
                tone={profile === "certified" ? "success" : profile === "experimental" ? "warning" : "danger"} />
              <Badge label={available ? t("engine.ready", "On-device AI ready") : t("engine.notReady", "Model not installed yet")} tone={available ? "success" : "neutral"} />
            </View>
            <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
              {profile === "unsupported"
                ? t("capability.unsupportedBody", "This device does not meet the memory or runtime requirements for the on-device model. You can still organize records and prepare visits; explanations will show an honest unavailable state.")
                : profile === "experimental"
                  ? t("capability.experimentalBody", "This device may run the model with reduced context. Performance is not guaranteed and is validated per device.")
                  : t("capability.certifiedBody", "This device matches a certified profile for the on-device model.")}
            </Text>
          </Card>
          <SectionTitle title={t("capability.details", "Details")} />
          <ListRow title={t("capability.platform", "Platform")} subtitle={`${titleCase(capabilities.platform)} · ${capabilities.osVersion}`} />
          <ListRow title={t("capability.ram", "Memory")} subtitle={`${formatBytes(capabilities.totalRamBytes)} total${capabilities.availableRamBytes ? ` · ${formatBytes(capabilities.availableRamBytes)} available` : ""}`} />
          <ListRow title={t("capability.storage", "Free storage")} subtitle={formatBytes(capabilities.freeStorageBytes)} />
          <ListRow title={t("capability.accel", "Acceleration")} subtitle={`GPU ${capabilities.gpuSupported ? "supported" : "not supported"} · TPU ${capabilities.tpuSupported ? "supported" : "not supported"} · Thermal ${capabilities.thermalState}`} />
          <ListRow title={t("capability.features", "Model features")}
            subtitle={`Text ${capabilities.features.text ? "yes" : "no"} · Vision ${capabilities.features.vision ? "yes" : "no"} · Audio ${capabilities.features.audio ? "yes" : "no"} · Tool calling ${capabilities.features.toolCalling ? "yes" : "no"}`} />
        </>
      )}
      <Button label={t("common.continue", "Continue")} onPress={() => router.push("/(onboarding)/model-download" as any)} />
      <Button label={t("capability.skip", "Skip AI setup — use records only")} variant="ghost"
        onPress={() => router.push("/(onboarding)/local-only" as any)} />
    </Screen>
  );
}
