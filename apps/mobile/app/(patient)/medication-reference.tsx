import React, { useState } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { can } from "@medora/medical-policy";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Banner, Button, Card, EmptyState, Screen, SectionHeader, TextField,
} from "../../src/ui/components";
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

  const chunks: any[] = references.data ?? [];

  return (
    <Screen
      title={t("medRef.title", "Medication information")}
      subtitle={t("medRef.subtitle", "From vetted, licensed reference packs only. No dosage advice, no prescribing, no dose changes.")}
    >
      {!allowed ? (
        <Card padding="lg">
          <Badge label={t("medRef.guestBadge", "Patient account needed")} tone="warning" icon="lock" />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
            {t("medRef.guestBody", "Medication reference information is available in patient and clinician mode. Guest mode can still organize records and prepare visits.")}
          </Text>
          <Button
            label={t("medRef.switchRole", "Choose patient mode")}
            variant="secondary"
            icon="user"
            onPress={() => router.push("/(onboarding)/role" as any)}
          />
        </Card>
      ) : (
        <>
          <Banner
            tone="warning"
            icon="shield"
            title={t("medRef.safetyTitle", "Reference information only")}
            body={t("medRef.safetyBody", "No dosage advice, no prescribing and no dose changes. Ask your clinician or pharmacist about your own medicines.")}
          />

          <Card>
            <TextField
              label={t("medRef.searchLabel", "Medication name")}
              value={query}
              onChangeText={setQuery}
              placeholder="e.g. Metformin"
              autoCapitalize="words"
              icon="search"
            />
            <Button
              label={t("medRef.search", "Search references")}
              icon="search"
              disabled={query.trim().length < 2}
              onPress={() => { setSubmitted(query.trim()); setResult(null); }}
            />
          </Card>

          <SectionHeader
            title={t("medRef.sources", "Vetted sources")}
            count={submitted.trim().length >= 2 ? chunks.length : undefined}
            icon="book"
          />

          {references.isFetching ? <LoadingRows rows={2} />
            : submitted && chunks.length === 0 ? (
              <EmptyState
                title={t("medRef.noSources", "No vetted reference found")}
                body={t("medRef.noSourcesBody", "Medora will not invent medication information. Install a licensed reference pack from the reference library, or ask your clinician or pharmacist.")}
                icon="book"
                actionLabel={t("medRef.library", "Reference library")}
                onAction={() => router.push("/(doctor)/reference-library" as any)}
              />
            ) : chunks.map((chunk: any) => (
              <Card key={chunk.id}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75], flexWrap: "wrap" }}>
                  <Text style={{ ...textStyles.title3, color: theme.text, fontFamily: fontFace.semibold, flex: 1 }}>
                    {chunk.title}
                  </Text>
                  <Badge label={t("medRef.packBadge", "Vetted pack")} tone="success" icon="check-circle" />
                </View>
                <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
                  {chunk.body}
                </Text>
                <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
                  {chunk.sourceLabel} · {chunk.packId}
                </Text>
              </Card>
            ))}

          <SectionHeader
            title={t("medRef.explainTitle", "Plain-language summary")}
            subtitle={t("medRef.explainSub", "Generated on-device from the sources above; abstains without them.")}
            icon="sparkle"
          />
          <EngineBanner compact />
          <Button
            label={t("medRef.explain", "Summarize from sources")}
            icon="sparkle"
            loading={busy}
            disabled={submitted.trim().length < 2}
            onPress={explain}
          />
          <AiResultView result={result} />
        </>
      )}
    </Screen>
  );
}
