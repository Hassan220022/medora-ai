import React, { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { flagObservation } from "@medora/contracts";
import { fontFace, minTouchTarget, radius, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Button, Card, EmptyState, ErrorState, FilterChips, LabTrendChart, MetricRow,
  Screen, SectionHeader,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { aiService, repo, runAi, useApp, useObservations, usePatientScope } from "../../src/features/hooks";
import { AiResultView, EngineBanner, LoadingRows } from "../../src/features/common";
import { errorMessage, flagLabel, flagTone, formatDate, referenceRangeText } from "../../src/features/format";
import type { AiResult } from "../../src/shared/types";

type FlagFilter = "all" | "within" | "out_of_range" | "no_range";

function LabValueRow(props: { observation: any; active?: boolean; onPress: () => void }) {
  const { theme } = useTheme();
  const o = props.observation;
  const flag = flagObservation(o);
  const low = typeof o.referenceLow === "number" ? o.referenceLow : undefined;
  const high = typeof o.referenceHigh === "number" ? o.referenceHigh : undefined;
  const hasBand = low !== undefined && high !== undefined && high > low;
  const span = hasBand ? (high as number) - (low as number) : 1;
  const position = hasBand
    ? Math.max(0, Math.min(1, (Number(o.value) - ((low as number) - span * 0.35)) / (span * 1.7)))
    : 0;
  const markerColor = flag === "within" ? theme.success : flag === "below" || flag === "above" ? theme.warning : theme.textMuted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${o.name}: ${o.value} ${o.unit ?? ""} ${flagLabel(flag)}`}
      accessibilityState={{ selected: !!props.active }}
      onPress={props.onPress}
      style={({ pressed }) => ({
        minHeight: minTouchTarget,
        gap: spacing[75],
        backgroundColor: theme.surface,
        borderColor: props.active ? theme.accent : theme.border,
        borderWidth: 1,
        borderRadius: radius.lg,
        padding: spacing[200],
        opacity: pressed ? 0.88 : 1,
      })}
    >
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: spacing[100] }}>
        <Text style={{ ...textStyles.title3, color: theme.text, fontFamily: fontFace.medium, flex: 1, minWidth: 0 }}>
          {o.name}
        </Text>
        <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: fontFace.semibold }}>
          {o.value}
          {o.unit ? ` ${o.unit}` : ""}
        </Text>
      </View>

      {hasBand ? (
        <View
          accessibilityElementsHidden
          importantForAccessibility="no"
          style={{ height: 8, borderRadius: radius.full, backgroundColor: theme.surfaceMuted, overflow: "hidden" }}
        >
          <View
            style={{
              position: "absolute",
              left: "35%",
              width: "30%",
              top: 0,
              bottom: 0,
              backgroundColor: theme.successSoft,
              borderLeftWidth: 1,
              borderRightWidth: 1,
              borderColor: theme.success,
            }}
          />
          <View
            style={{
              position: "absolute",
              left: `${Math.max(0, Math.min(96, position * 100))}%`,
              top: 0,
              bottom: 0,
              width: 3,
              borderRadius: radius.full,
              backgroundColor: markerColor,
            }}
          />
        </View>
      ) : null}

      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75], flexWrap: "wrap" }}>
        <Badge label={flagLabel(flag)} tone={flagTone(flag)} />
        <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular, flex: 1 }}>
          {referenceRangeText(o.referenceLow, o.referenceHigh, o.unit)}
          {o.observedAt ? ` · ${formatDate(o.observedAt)}` : ""}
        </Text>
      </View>
    </Pressable>
  );
}

export default function LabResults() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const params = useLocalSearchParams<{ name?: string }>();
  const observations = useObservations(scopeId);
  const [selected, setSelected] = useState<string | null>(params.name ?? null);
  const [flagFilter, setFlagFilter] = useState<FlagFilter>("all");
  const [explaining, setExplaining] = useState(false);
  const [result, setResult] = useState<AiResult | null>(null);

  const confirmed = useMemo(() => (observations.data ?? []).filter((o: any) => o.validationState === "confirmed"), [observations.data]);
  const names = useMemo<string[]>(() => Array.from(new Set<string>(confirmed.map((o: any) => String(o.name)))).sort(), [confirmed]);
  const activeName = selected && names.includes(selected) ? selected : names[0] ?? null;

  const outOfRange = useMemo(
    () => confirmed.filter((o: any) => {
      const f = flagObservation(o);
      return f === "below" || f === "above";
    }).length,
    [confirmed],
  );

  const filtered = useMemo(() => {
    if (flagFilter === "all") return confirmed;
    return confirmed.filter((o: any) => {
      const f = flagObservation(o);
      if (flagFilter === "within") return f === "within";
      if (flagFilter === "out_of_range") return f === "below" || f === "above";
      return f === "unknown";
    });
  }, [confirmed, flagFilter]);

  const trend = useQuery({
    queryKey: ["trend", scopeId, activeName],
    queryFn: async () => (activeName ? (await repo.trendFor(scopeId, activeName)) ?? [] : []),
    enabled: !!activeName,
  });
  const series: any[] = useMemo(() => {
    const fromRepo = trend.data ?? [];
    const fallback = confirmed.filter((o: any) => o.name === activeName);
    const list = fromRepo.length ? fromRepo : fallback;
    return [...list].sort((a, b) => String(a.observedAt ?? "").localeCompare(String(b.observedAt ?? "")));
  }, [trend.data, confirmed, activeName]);
  const latest = series[series.length - 1];

  const explain = async () => {
    if (confirmed.length === 0) return;
    setExplaining(true); setResult(null);
    try {
      setResult(await runAi(() => aiService.explainObservations({
        role: app.role, locale: app.locale, patientScope: scopeId, observations: confirmed, modelId: app.modelId ?? undefined,
      })));
    } finally { setExplaining(false); }
  };

  return (
    <Screen
      title={t("lab.title", "Lab results and trends")}
      subtitle={t("lab.subtitle", "Confirmed values only. Flags compare against the range printed on your report. This is a deterministic check, not a diagnosis.")}
    >
      {observations.isError ? <ErrorState body={errorMessage(observations.error)} onRetry={() => observations.refetch()} />
        : observations.isLoading ? <LoadingRows rows={3} />
        : confirmed.length === 0 ? (
          <EmptyState
            title={t("lab.emptyTitle", "No confirmed values yet")}
            body={t("lab.emptyBody", "Scan a lab report and confirm each extracted value; trends and explanations appear here.")}
            icon="lab"
            actionLabel={t("home.scan", "Scan a report")}
            onAction={() => router.push("/(patient)/scanner" as any)}
          />
        ) : (
          <>
            <MetricRow
              items={[
                { label: t("lab.metricValues", "Confirmed values"), value: confirmed.length, icon: "lab" },
                { label: t("lab.metricOut", "Out of printed range"), value: outOfRange, tone: outOfRange > 0 ? "warning" : "success", icon: "heart-pulse" },
                { label: t("lab.metricAnalytes", "Analytes tracked"), value: names.length, icon: "checklist" },
              ]}
            />

            <SectionHeader title={t("lab.biomarkers", "Biomarkers")} count={names.length} />
            <FilterChips
              accessibilityLabel={t("lab.analytesFilter", "Choose a biomarker")}
              options={names.map((name) => ({ label: name, value: name }))}
              value={activeName ?? ""}
              onChange={setSelected}
            />

            {activeName && latest ? (
              <Card variant="elevated" padding="lg">
                <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap", alignItems: "center" }}>
                  <Text style={{ ...textStyles.heading6, color: theme.text, fontFamily: fontFace.semibold, flex: 1 }}>
                    {activeName}
                  </Text>
                  <Badge label={flagLabel(flagObservation(latest))} tone={flagTone(flagObservation(latest))} />
                </View>
                <View style={{ flexDirection: "row", alignItems: "baseline", gap: spacing[75] }}>
                  <Text style={{ ...textStyles.heading5, color: theme.text, fontFamily: fontFace.semibold }}>
                    {latest.value}
                  </Text>
                  {latest.unit ? (
                    <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.medium }}>
                      {latest.unit}
                    </Text>
                  ) : null}
                </View>
                <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
                  {referenceRangeText(latest.referenceLow, latest.referenceHigh, latest.unit)}
                  {latest.observedAt ? ` · ${formatDate(latest.observedAt)}` : ""}
                </Text>
                <LabTrendChart
                  points={series.map((o: any, i: number) => ({ label: o.observedAt ? formatDate(o.observedAt) : `#${i + 1}`, value: o.value }))}
                  referenceLow={latest.referenceLow}
                  referenceHigh={latest.referenceHigh}
                  unit={latest.unit}
                />
              </Card>
            ) : null}

            <SectionHeader
              title={t("lab.allValues", "All confirmed values")}
              subtitle={t("lab.allValuesSub", "Compared against the reference range printed on your report. Medora never interprets these as a diagnosis.")}
              count={filtered.length}
            />
            <FilterChips
              accessibilityLabel={t("lab.flagFilter", "Filter values by flag")}
              options={[
                { label: t("lab.filterAll", "All"), value: "all", count: confirmed.length },
                { label: t("lab.filterWithin", "Within printed range"), value: "within" },
                { label: t("lab.filterOut", "Out of range"), value: "out_of_range", count: outOfRange },
                { label: t("lab.filterNoRange", "No printed range"), value: "no_range" },
              ]}
              value={flagFilter}
              onChange={setFlagFilter}
            />
            {filtered.length === 0 ? (
              <Card variant="muted">
                <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
                  {t("lab.noFilterMatch", "No confirmed values match this filter.")}
                </Text>
              </Card>
            ) : filtered.map((o: any) => (
              <LabValueRow
                key={o.id}
                observation={o}
                active={o.name === activeName}
                onPress={() => setSelected(o.name)}
              />
            ))}

            <EngineBanner compact />
            <Button
              label={t("review.explain", "Explain in plain language")}
              icon="sparkle"
              loading={explaining}
              onPress={explain}
            />
            <AiResultView result={result} />
          </>
        )}
    </Screen>
  );
}
