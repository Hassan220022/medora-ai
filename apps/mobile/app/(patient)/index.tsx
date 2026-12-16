import React, { useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { flagObservation } from "@medora/contracts";
import { minTouchTarget, radius, spacing, textStyles } from "@medora/design-system";
import { Badge, Button, Card, EmptyState, ListRow, Screen, SectionTitle } from "../../src/ui/components";
import { Icon, type IconName } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useApp, useDocuments, useEncounters, useObservations, usePatientScope } from "../../src/features/hooks";
import { DemoSeedButton, EngineBanner, LoadingRows } from "../../src/features/common";
import { documentKindLabel, extractionStateLabel, formatDate, formatDateTime } from "../../src/features/format";

export default function PatientHome() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId, current } = usePatientScope();
  const documents = useDocuments(scopeId);
  const observations = useObservations(scopeId);
  const encounters = useEncounters(scopeId);

  const flagged = useMemo(() => (observations.data ?? []).filter((o: any) =>
    o.validationState === "confirmed" && ["below", "above"].includes(flagObservation(o))), [observations.data]);
  const needsConfirmation = useMemo(() => (documents.data ?? []).filter((d: any) => d.extractionState === "extracted"), [documents.data]);
  const upcoming = useMemo(() => (encounters.data ?? [])
    .filter((e: any) => e.status === "scheduled" && e.startsAt && new Date(e.startsAt) >= new Date())
    .sort((a: any, b: any) => String(a.startsAt).localeCompare(String(b.startsAt)))[0], [encounters.data]);

  return (
    <Screen title={current?.displayName ? `${t("home.hello", "Hello")}, ${current.displayName}` : t("home.title", "Your health, organized")}
      subtitle={app.localOnly
        ? t("home.localOnly", "Local-only mode: records and AI stay on this device.")
        : t("home.subtitle", "Explain reports, prepare visits, keep records organized.")}>
      {app.demoMode ? <Badge label="SYNTHETIC DEMO MODE" tone="warning" /> : null}
      <EngineBanner compact />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing[100] }}>
        {([
          { label: t("home.scan", "Scan a report"), icon: "camera" as IconName, route: "/(patient)/scanner", primary: true },
          { label: t("home.ask", "Ask Medora"), icon: "chat" as IconName, route: "/(patient)/chat" },
          { label: t("home.visitPrep", "Prepare a visit"), icon: "calendar" as IconName, route: "/(patient)/visit-prep" },
          { label: t("home.timeline", "Timeline"), icon: "clock" as IconName, route: "/(patient)/timeline" },
        ]).map((item) => (
          <Pressable
            key={item.route}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            onPress={() => router.push(item.route as any)}
            style={({ pressed }) => ({
              flexBasis: "47%",
              flexGrow: 1,
              minHeight: minTouchTarget + 24,
              borderRadius: radius.lg,
              padding: spacing[200],
              gap: spacing[100],
              backgroundColor: item.primary ? theme.accent : theme.surface,
              borderWidth: item.primary ? 0 : 1,
              borderColor: theme.border,
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <Icon name={item.icon} size={22} color={item.primary ? theme.onAccent : theme.accent} />
            <Text style={{
              ...textStyles.title4,
              color: item.primary ? theme.onAccent : theme.text,
              fontFamily: "Manrope_600SemiBold",
            }}>
              {item.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {needsConfirmation.length ? (
        <Card>
          <Badge label={t("home.confirmBadge", "Action needed")} tone="warning" />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
            {t("home.confirmBody", "Extracted values must be confirmed by you before any explanation.")} ({needsConfirmation.length})
          </Text>
          <Button label={t("home.reviewValues", "Review extracted values")}
            onPress={() => router.push({ pathname: "/(patient)/extraction-review", params: { documentId: needsConfirmation[0].id } } as any)} />
        </Card>
      ) : null}

      {flagged.length ? (
        <Card onPress={() => router.push("/(patient)/lab-results" as any)} accessibilityLabel={t("home.flagged", "Values outside printed range")}>
          <Badge label={t("home.flaggedBadge", "Outside printed range")} tone="warning" />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
            {flagged.length} {t("home.flaggedBody", "confirmed value(s) fall outside the range printed on the report. This is a deterministic check, not a diagnosis — discuss with your clinician.")}
          </Text>
        </Card>
      ) : null}

      {upcoming ? (
        <>
          <SectionTitle title={t("home.nextVisit", "Next visit")} />
          <ListRow title={upcoming.title} subtitle={formatDateTime(upcoming.startsAt)}
            meta={[upcoming.clinicianName, upcoming.location].filter(Boolean).join(" · ")}
            onPress={() => router.push("/(shared)/appointments" as any)} />
        </>
      ) : null}

      <SectionTitle title={t("home.recent", "Recent documents")} actionLabel={t("home.allRecords", "All records")}
        onAction={() => router.push("/(patient)/records" as any)} />
      {documents.isLoading ? <LoadingRows rows={2} />
        : (documents.data ?? []).length === 0 ? (
          <EmptyState title={t("home.emptyTitle", "No documents yet")}
            body={t("home.emptyBody", "Scan or import a lab report, letter or prescription. Values are confirmed by you before any explanation.")}
            actionLabel={t("home.scan", "Scan a report")} onAction={() => router.push("/(patient)/scanner" as any)} />
        ) : (documents.data ?? []).slice(0, 4).map((d: any) => (
          <ListRow key={d.id} title={d.title}
            subtitle={`${documentKindLabel(d.kind)} · ${formatDate(d.importedAt)}`}
            meta={extractionStateLabel(d.extractionState)}
            onPress={() => router.push({ pathname: "/(patient)/document-preview", params: { id: d.id } } as any)} />
        ))}

      <DemoSeedButton />
    </Screen>
  );
}
