import React, { useState } from "react";
import { Text } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { can } from "@medora/medical-policy";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, EmptyState, Screen, SectionTitle, TextField } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { aiService, repo, runAi, useApp, usePatientScope } from "../../src/features/hooks";
import { AiResultView, EngineBanner, LoadingRows } from "../../src/features/common";
import type { AiResult } from "../../src/shared/types";

export default function MedicationReference() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId } = usePatientScope();
  const params = useLocalSearchParams<{ name?: string }>();
  const [query, setQuery] = useState(params.name ?? "");
  const [submitted, setSubmitted] = useState(params.name ?? "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<AiResult | null>(null);
  const allowed = can(app.role, "medication_info");

  const references = useQuery({
    queryKey: ["referenceSearch", submitted],
    queryFn: async () => (submitted.trim() ? (await repo.searchReferences(submitted.trim(), 8)) ?? [] : []),
    enabled: submitted.trim().length >= 2,
  });

  const explain = async () => {
    if (!submitted.trim()) return;
    setBusy(true); setResult(null);
    try {
      setResult(await runAi(() => aiService.medicationInfo({
        role: app.role, locale: app.locale, patientScope: scopeId, medicationName: submitted.trim(), modelId: app.modelId ?? undefined,
      })));
    } finally { setBusy(false); }
  };

  return (
    <Screen title={t("medRef.title", "Medication information")}
      subtitle={t("medRef.subtitle", "From vetted, licensed reference packs only. No dosage advice, no prescribing, no dose changes.")}>
      {!allowed ? (
        <Card>
          <Badge label={t("medRef.guestBadge", "Patient account needed")} tone="warning" />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
            {t("medRef.guestBody", "Medication reference information is available in patient and clinician mode. Guest mode can still organize records and prepare visits.")}
          </Text>
          <Button label={t("medRef.switchRole", "Choose patient mode")} variant="secondary"
            onPress={() => router.push("/(onboarding)/role" as any)} />
        </Card>
      ) : (
        <>
          <TextField label={t("medRef.searchLabel", "Medication name")} value={query} onChangeText={setQuery}
            placeholder="e.g. Metformin" autoCapitalize="words" />
          <Button label={t("medRef.search", "Search references")} disabled={query.trim().length < 2}
            onPress={() => { setSubmitted(query.trim()); setResult(null); }} />
          {references.isFetching ? <LoadingRows rows={2} />
            : submitted && (references.data ?? []).length === 0 ? (
              <EmptyState title={t("medRef.noSources", "No vetted reference found")}
                body={t("medRef.noSourcesBody", "Medora will not invent medication information. Install a licensed reference pack from the reference library, or ask your clinician or pharmacist.")}
                actionLabel={t("medRef.library", "Reference library")}
                onAction={() => router.push("/(doctor)/reference-library" as any)} />
            ) : (references.data ?? []).map((chunk: any) => (
              <Card key={chunk.id}>
                <Text style={{ ...textStyles.title3, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>{chunk.title}</Text>
                <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>{chunk.body}</Text>
                <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
                  {chunk.sourceLabel} · {chunk.packId}
                </Text>
              </Card>
            ))}
          <SectionTitle title={t("medRef.explainTitle", "Plain-language summary")}
            subtitle={t("medRef.explainSub", "Generated on-device from the sources above; abstains without them.")} />
          <EngineBanner compact />
          <Button label={t("medRef.explain", "Summarize from sources")} loading={busy}
            disabled={submitted.trim().length < 2} onPress={explain} />
          <AiResultView result={result} />
        </>
      )}
    </Screen>
  );
}
