import React, { useMemo } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { flagObservation } from "@medora/contracts";
import { fontFace, radius, spacing, textStyles } from "@medora/design-system";
import {
  plural,
  Banner, Button, Card, EmptyState, HeroHeader, ListItem, MetricRow, Screen, SectionHeader,
} from "../../../src/ui/components";
import { Icon, type IconName } from "../../../src/ui/icons";
import { useTheme } from "../../../src/theme/ThemeProvider";
import {
  useApp, useConversations, useDocuments, useEncounters, useEngineStatus,
  useMedications, useObservations, usePatientScope,
} from "../../../src/features/hooks";
import { DemoSeedButton, EngineBanner, LoadingRows } from "../../../src/features/common";
import { documentKindLabel, engineStateLabel, extractionStateLabel, formatDate, formatDateTime } from "../../../src/features/format";

function QuickAction(props: {
  label: string; hint: string; icon: IconName; onPress: () => void; highlight?: boolean;
}) {
  const { theme } = useTheme();
  const highlight = !!props.highlight;
  return (
    <Card
      variant={highlight ? "accent" : "default"}
      onPress={props.onPress}
      accessibilityLabel={props.label}
      style={{ flexBasis: "46%", flexGrow: 1 }}
    >
      <View style={{
        flexShrink: 0, width: 40, height: 40, borderRadius: radius.md,
        backgroundColor: highlight ? theme.surface : theme.accentSoft,
        alignItems: "center", justifyContent: "center",
      }}>
        <Icon name={props.icon} size={20} color={theme.accent} />
      </View>
      <View style={{ gap: spacing[25] }}>
        <Text style={{ ...textStyles.title3, color: theme.text, fontFamily: fontFace.semibold }}>
          {props.label}
        </Text>
        <Text style={{ ...textStyles.caption5, color: highlight ? theme.accent : theme.textMuted, fontFamily: fontFace.regular }}>
          {props.hint}
        </Text>
      </View>
    </Card>
  );
}

export default function PatientHome() {
  const router = useRouter();
  const { t } = useTranslation();
  const app = useApp();
  const { scopeId, current } = usePatientScope();
  const documents = useDocuments(scopeId);
  const observations = useObservations(scopeId);
  const encounters = useEncounters(scopeId);
  const medications = useMedications(scopeId);
  const conversations = useConversations(scopeId);
  const engine = useEngineStatus();

  const confirmed = useMemo(() => (observations.data ?? []).filter((o: any) => o.validationState === "confirmed"), [observations.data]);
  const flagged = useMemo(() => confirmed.filter((o: any) => ["below", "above"].includes(flagObservation(o))), [confirmed]);
  const needsConfirmation = useMemo(() => (documents.data ?? []).filter((d: any) => d.extractionState === "extracted"), [documents.data]);
  const upcoming = useMemo(() => (encounters.data ?? [])
    .filter((e: any) => e.status === "scheduled" && e.startsAt && new Date(e.startsAt) >= new Date())
    .sort((a: any, b: any) => String(a.startsAt).localeCompare(String(b.startsAt)))[0], [encounters.data]);

  const docsLoading = documents.isLoading;
  const obsLoading = observations.isLoading;
  const medsLoading = medications.isLoading;
  const convsLoading = conversations.isLoading;
  const engineCopy = engine.probing
    ? t("engine.checking", "Checking on-device AI")
    : engineStateLabel(engine.state);

  return (
    <Screen>
      <HeroHeader
        illustration={require("../../../assets/illustrations/ai-vault-hero.png")}
        eyebrow={t("home.eyebrow", "Patient home")}
        title={current?.displayName
          ? `${t("home.hello", "Hello")}, ${current.displayName}`
          : t("home.title", "Your health, organized")}
        subtitle={app.localOnly
          ? t("home.localOnly", "Local-only mode: records and AI stay on this device.")
          : t("home.subtitle", "Explain reports, prepare visits, keep records organized.")}
        icon="heart-pulse"
        tone={app.demoMode ? "warning" : "accent"}
        badge={app.demoMode ? "SYNTHETIC DEMO MODE" : t("home.vaultBadge", "Local-only vault")}
        badgeTone={app.demoMode ? "warning" : "accent"}
        meta={[
          { label: t("home.metaVault", "Vault"), value: app.localOnly ? t("home.metaOnDevice", "On this device") : t("home.metaDeviceVault", "Device vault") },
          { label: t("home.metaAi", "On-device AI"), value: engineCopy },
        ]}
      />

      <EngineBanner compact />

      <MetricRow items={[
        {
          label: t("home.metricDocuments", "Documents"),
          value: docsLoading ? "..." : (documents.data ?? []).length,
          icon: "document",
          onPress: () => router.push("/(patient)/records" as any),
        },
        {
          label: t("home.metricValues", "Lab values"),
          value: obsLoading ? "..." : confirmed.length,
          hint: flagged.length
            ? `${flagged.length} ${t("home.metricFlagged", "outside printed range")}`
            : t("home.metricConfirmed", "Confirmed by you"),
          tone: flagged.length ? "warning" : "neutral",
          icon: "lab",
          onPress: () => router.push("/(patient)/lab-results" as any),
        },
      ]} />
      <MetricRow items={[
        {
          label: t("home.metricMedications", "Medications"),
          value: medsLoading ? "..." : (medications.data ?? []).length,
          icon: "pill",
          onPress: () => router.push("/(patient)/medications" as any),
        },
        {
          label: t("home.metricConversations", "Conversations"),
          value: convsLoading ? "..." : (conversations.data ?? []).length,
          icon: "chat",
          onPress: () => router.push("/(patient)/conversations" as any),
        },
      ]} />

      <SectionHeader title={t("home.quickActions", "Quick actions")} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing[100] }}>
        <QuickAction
          label={t("home.ask", "Ask AI")}
          hint={t("home.askHint", "Plain-language answers")}
          icon="chat"
          highlight
          onPress={() => router.push("/(patient)/chat" as any)}
        />
        <QuickAction
          label={t("home.scan", "Scan document")}
          hint={t("home.scanHint", "Camera, photo or PDF")}
          icon="scan"
          onPress={() => router.push("/(patient)/scanner" as any)}
        />
        <QuickAction
          label={t("home.labResults", "Lab results")}
          hint={t("home.labResultsHint", "Confirmed values & trends")}
          icon="lab"
          onPress={() => router.push("/(patient)/lab-results" as any)}
        />
        <QuickAction
          label={t("home.visitPrep", "Visit prep")}
          hint={t("home.visitPrepHint", "Questions for your clinician")}
          icon="clipboard"
          onPress={() => router.push("/(patient)/visit-prep" as any)}
        />
      </View>

      {needsConfirmation.length ? (
        <Banner
          tone="warning"
          icon="clipboard"
          title={t("home.confirmBadge", "Values need your confirmation")}
          body={`${t("home.confirmBody", "Extracted values must be confirmed by you before any explanation.")} (${needsConfirmation.length})`}
          action={
            <Button
              label={t("home.reviewValues", "Review extracted values")}
              variant="secondary"
              size="sm"
              icon="edit"
              onPress={() => router.push({ pathname: "/(patient)/extraction-review", params: { documentId: needsConfirmation[0].id } } as any)}
            />
          }
        />
      ) : null}

      {flagged.length ? (
        <Banner
          tone="warning"
          icon="lab"
          title={t("home.flagged", "Values outside printed range")}
          body={`${plural(flagged.length, t("home.flaggedOne", "confirmed value falls outside the range printed on the report."), t("home.flaggedMany", "confirmed values fall outside the range printed on the report."))} ${t("home.flaggedNote", "This is a deterministic check, not a diagnosis. Discuss it with your clinician.")}`}
          actionLabel={t("home.openLabResults", "Open lab results")}
          onAction={() => router.push("/(patient)/lab-results" as any)}
        />
      ) : null}

      {upcoming ? (
        <>
          <SectionHeader title={t("home.nextVisit", "Next visit")} icon="calendar" />
          <ListItem
            icon="calendar"
            iconTone="accent"
            title={upcoming.title}
            subtitle={formatDateTime(upcoming.startsAt)}
            meta={[upcoming.clinicianName, upcoming.location].filter(Boolean).join(" · ") || undefined}
            onPress={() => router.push("/(shared)/appointments" as any)}
          />
        </>
      ) : null}

      <SectionHeader
        title={t("home.recent", "Recent documents")}
        actionLabel={t("home.allRecords", "All records")}
        onAction={() => router.push("/(patient)/records" as any)}
      />
      {documents.isLoading ? <LoadingRows rows={2} />
        : (documents.data ?? []).length === 0 ? (
          <EmptyState
            icon="document"
            title={t("home.emptyTitle", "No documents yet")}
            body={t("home.emptyBody", "Scan or import a lab report, letter or prescription. Values are confirmed by you before any explanation.")}
            actionLabel={t("home.scan", "Scan a report")}
            onAction={() => router.push("/(patient)/scanner" as any)}
          />
        ) : (documents.data ?? []).slice(0, 4).map((d: any) => (
          <ListItem
            key={d.id}
            icon="document"
            title={d.title}
            subtitle={`${documentKindLabel(d.kind)} · ${formatDate(d.importedAt)}`}
            meta={extractionStateLabel(d.extractionState)}
            badge={d.extractionState === "extracted"
              ? t("home.needsReview", "Needs review")
              : d.extractionState === "confirmed" ? t("home.confirmed", "Confirmed") : undefined}
            badgeTone={d.extractionState === "extracted" ? "warning" : d.extractionState === "confirmed" ? "success" : "neutral"}
            onPress={() => router.push({ pathname: "/(patient)/document-preview", params: { id: d.id } } as any)}
          />
        ))}

      <DemoSeedButton />
    </Screen>
  );
}
