import React, { useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { flagObservation } from "@medora/contracts";
import { spacing, textStyles } from "@medora/design-system";
import { Badge, Button, Card, Chip, EmptyState, ErrorState, LabTrendChart, ListRow, Screen, SectionTitle } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { aiService, repo, runAi, useApp, useObservations, usePatientScope } from "../../src/features/hooks";
import { AiResultView, EngineBanner, LoadingRows } from "../../src/features/common";
import { errorMessage, flagLabel, flagTone, formatDate, referenceRangeText } from "../../src/features/format";
import type { AiResult } from "../../src/shared/types";

export default function LabResults() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const params = useLocalSearchParams<{ name?: string }>();
  const observations = useObservations(scopeId);
  const [selected, setSelected] = useState<string | null>(params.name ?? null);
  const [explaining, setExplaining] = useState(false);
  const [result, setResult] = useState<AiResult | null>(null);

  const confirmed = useMemo(() => (observations.data ?? []).filter((o: any) => o.validationState === "confirmed"), [observations.data]);
  const names = useMemo<string[]>(() => Array.from(new Set<string>(confirmed.map((o: any) => String(o.name)))).sort(), [confirmed]);
  const activeName = selected && names.includes(selected) ? selected : names[0] ?? null;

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
    <Screen title={t("lab.title", "Lab results and trends")}
      subtitle={t("lab.subtitle", "Confirmed values only. Flags compare against the range printed on your report — a deterministic check, not a diagnosis.")}>
      {observations.isError ? <ErrorState body={errorMessage(observations.error)} onRetry={() => observations.refetch()} />
        : observations.isLoading ? <LoadingRows rows={3} />
        : confirmed.length === 0 ? (
          <EmptyState title={t("lab.emptyTitle", "No confirmed values yet")}
            body={t("lab.emptyBody", "Scan a lab report and confirm each extracted value; trends and explanations appear here.")}
            actionLabel={t("home.scan", "Scan a report")} onAction={() => router.push("/(patient)/scanner" as any)} />
        ) : (
          <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: spacing[75], alignItems: "center" }}>
              {names.map((name) => (
                <Chip key={name} label={name} selected={name === activeName} onPress={() => setSelected(name)} />
              ))}
            </ScrollView>
            {activeName && latest ? (
              <Card>
                <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap", alignItems: "center" }}>
                  <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: "Manrope_600SemiBold", flex: 1 }}>
                    {activeName}: {latest.value} {latest.unit}
                  </Text>
                  <Badge label={flagLabel(flagObservation(latest))} tone={flagTone(flagObservation(latest))} />
                </View>
                <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
                  {referenceRangeText(latest.referenceLow, latest.referenceHigh, latest.unit)}
                  {latest.observedAt ? ` · ${formatDate(latest.observedAt)}` : ""}
                </Text>
                <LabTrendChart
                  points={series.map((o: any, i: number) => ({ label: o.observedAt ? formatDate(o.observedAt) : `#${i + 1}`, value: o.value }))}
                  referenceLow={latest.referenceLow} referenceHigh={latest.referenceHigh} unit={latest.unit} />
              </Card>
            ) : null}
            <SectionTitle title={t("lab.allValues", "All confirmed values")} />
            {confirmed.map((o: any) => (
              <ListRow key={o.id} title={`${o.name}: ${o.value} ${o.unit}`}
                subtitle={referenceRangeText(o.referenceLow, o.referenceHigh, o.unit)}
                meta={o.observedAt ? formatDate(o.observedAt) : undefined}
                onPress={() => setSelected(o.name)}
                right={<Badge label={flagLabel(flagObservation(o))} tone={flagTone(flagObservation(o))} />} />
            ))}
            <EngineBanner compact />
            <Button label={t("review.explain", "Explain in plain language")} loading={explaining} onPress={explain} />
            <AiResultView result={result} />
          </>
        )}
    </Screen>
  );
}
