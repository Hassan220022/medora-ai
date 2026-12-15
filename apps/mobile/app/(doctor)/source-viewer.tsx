import React, { useState } from "react";
import { Image, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { flagObservation } from "@medora/contracts";
import { radius, spacing, textStyles } from "@medora/design-system";
import { Badge, Button, Card, EmptyState, ErrorState, ListRow, Screen, SectionTitle } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { repo } from "../../src/features/hooks";
import { LoadingRows } from "../../src/features/common";
import { documentKindLabel, errorMessage, extractionStateLabel, flagLabel, flagTone, formatDateTime, referenceRangeText } from "../../src/features/format";

export default function SourceViewer() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = params.id ?? "";
  const [imageFailed, setImageFailed] = useState(false);
  const docQuery = useQuery({ queryKey: ["document", id], queryFn: async () => repo.getDocument(id), enabled: !!id });
  const obsQuery = useQuery({
    queryKey: ["documentObservations", id],
    queryFn: async () => (await repo.listObservationsForDocument(id)) ?? [],
    enabled: !!id,
  });
  const doc: any = docQuery.data;
  const observations: any[] = obsQuery.data ?? [];
  const isImage = typeof doc?.mimeType === "string" && doc.mimeType.startsWith("image/");

  if (!id) return <Screen title={t("doctor.sourceViewer", "Source document")}><EmptyState title={t("preview.missing", "No document selected")} body={t("doctor.sourceMissingBody", "Open a source from a patient context or draft citation.")} actionLabel={t("tabs.patients", "Patients")} onAction={() => router.push("/(doctor)/patients" as any)} /></Screen>;
  if (docQuery.isLoading) return <Screen title={t("doctor.sourceViewer", "Source document")}><LoadingRows rows={3} /></Screen>;
  if (docQuery.isError || !doc) return <Screen title={t("doctor.sourceViewer", "Source document")}><ErrorState body={errorMessage(docQuery.error, "Source document not found in the local vault.")} onRetry={() => docQuery.refetch()} /></Screen>;

  return (
    <Screen title={doc.title}
      subtitle={`${documentKindLabel(doc.kind)} · ${t("doctor.sourceSub", "Original source — verify every cited value here")}`}>
      <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap" }}>
        <Badge label={extractionStateLabel(doc.extractionState)} tone={doc.extractionState === "confirmed" ? "success" : "warning"} />
        <Badge label={`${doc.pageCount} ${t("records.pages", "page(s)")}`} tone="neutral" />
        <Badge label={formatDateTime(doc.importedAt)} tone="neutral" />
      </View>
      {isImage && doc.vaultPath && !imageFailed ? (
        <Image source={{ uri: doc.vaultPath }} accessibilityLabel={t("preview.imageLabel", "Scanned document preview")}
          onError={() => setImageFailed(true)} resizeMode="contain"
          style={{ width: "100%", height: 460, borderRadius: radius.lg, backgroundColor: theme.surfaceMuted }} />
      ) : (
        <Card>
          <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>
            {doc.mimeType === "application/pdf" ? t("preview.pdfTitle", "PDF stored in encrypted vault") : t("preview.fileTitle", "File stored in encrypted vault")}
          </Text>
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
            {t("doctor.sourceBody", "The original stays encrypted in the vault. Evidence spans below link each extracted value to its page and source text.")}
          </Text>
          <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
            SHA-256: {String(doc.sha256 ?? "").slice(0, 16)}… · {doc.mimeType}
          </Text>
        </Card>
      )}
      <SectionTitle title={t("doctor.evidence", "Evidence spans")} />
      {observations.length === 0
        ? <EmptyState title={t("preview.noValues", "No values extracted")} body={t("doctor.noEvidenceBody", "No extracted values reference this document yet.")} />
        : observations.map((o: any) => (
          <ListRow key={o.id} title={`${o.name}: ${o.value} ${o.unit}`}
            subtitle={referenceRangeText(o.referenceLow, o.referenceHigh, o.unit)}
            meta={o.sourceSpan
              ? `${t("review.page", "Page")} ${o.sourceSpan.page + 1} · “${o.sourceSpan.text}” · ${o.validationState}`
              : `${o.validationState} · ${o.provenance}`}
            right={<Badge label={flagLabel(flagObservation(o))} tone={flagTone(flagObservation(o))} />} />
        ))}
      <Button label={t("preview.review", "Open extraction review")} variant="secondary"
        onPress={() => router.push({ pathname: "/(patient)/extraction-review", params: { documentId: id } } as any)} />
    </Screen>
  );
}
