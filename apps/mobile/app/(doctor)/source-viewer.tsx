import React, { useState } from "react";
import { Image, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { flagObservation } from "@medora/contracts";
import { fontFace, radius, spacing, textStyles } from "@medora/design-system";
import {
  plural,
  Badge, Banner, Button, Card, EmptyState, ErrorState, HeroHeader, ListItem, Screen,
  SectionHeader, SkeletonCard,
} from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { repo } from "../../src/features/hooks";
import {
  documentKindLabel, errorMessage, extractionStateLabel, flagLabel, flagTone, formatDateTime,
  referenceRangeText,
} from "../../src/features/format";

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

  if (!id) return (
    <Screen title={t("doctor.sourceViewer", "Source document")}>
      <EmptyState
        icon="document"
        title={t("preview.missing", "No document selected")}
        body={t("doctor.sourceMissingBody", "Open a source from a patient context or draft citation.")}
        actionLabel={t("tabs.patients", "Patients")}
        onAction={() => router.push("/(doctor)/patients" as any)}
      />
    </Screen>
  );
  if (docQuery.isLoading) return (
    <Screen title={t("doctor.sourceViewer", "Source document")}><SkeletonCard lines={3} /></Screen>
  );
  if (docQuery.isError || !doc) return (
    <Screen title={t("doctor.sourceViewer", "Source document")}>
      <ErrorState body={errorMessage(docQuery.error, "Source document not found in the local vault.")} onRetry={() => docQuery.refetch()} />
    </Screen>
  );

  return (
    <Screen
      footer={
        <Button
          label={t("preview.review", "Open extraction review")}
          variant="secondary"
          icon="checklist"
          onPress={() => router.push({ pathname: "/(patient)/extraction-review", params: { documentId: id } } as any)}
        />
      }
    >
      <HeroHeader
        eyebrow={t("doctor.sourceViewer", "Source document")}
        title={doc.title}
        subtitle={`${documentKindLabel(doc.kind)} · ${t("doctor.sourceSub", "Original source. Verify every cited value here.")}`}
        icon="document"
        tone="accent"
        badge={extractionStateLabel(doc.extractionState)}
        badgeTone={doc.extractionState === "confirmed" ? "success" : "warning"}
        meta={[
          { label: t("records.pages", "Pages"), value: String(doc.pageCount) },
          { label: t("doctor.imported", "Imported"), value: formatDateTime(doc.importedAt) },
        ]}
      />

      <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap" }}>
        <Badge label={plural(doc.pageCount, t("records.page", "page"), t("records.pages", "pages"))} tone="neutral" icon="document" />
        <Badge label={formatDateTime(doc.importedAt)} tone="neutral" icon="clock" />
        <Badge
          label={plural(observations.length, t("doctor.valueOne", "value"), t("doctor.values", "values"))}
          tone="accent"
          icon="lab"
        />
      </View>

      {isImage && doc.vaultPath && !imageFailed ? (
        <Card padding="sm">
          <Image
            source={{ uri: doc.vaultPath }}
            accessibilityLabel={t("preview.imageLabel", "Scanned document preview")}
            onError={() => setImageFailed(true)}
            resizeMode="contain"
            style={{ width: "100%", height: 460, borderRadius: radius.md, backgroundColor: theme.surfaceMuted }}
          />
        </Card>
      ) : (
        <Card>
          <Text style={{ ...textStyles.title3, color: theme.text, fontFamily: fontFace.semibold }}>
            {doc.mimeType === "application/pdf" ? t("preview.pdfTitle", "PDF stored in encrypted vault") : t("preview.fileTitle", "File stored in encrypted vault")}
          </Text>
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {t("doctor.sourceBody", "The original stays encrypted in the vault. Evidence spans below link each extracted value to its page and source text.")}
          </Text>
          <Text selectable style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {`SHA-256: ${String(doc.sha256 ?? "").slice(0, 16)}… · ${doc.mimeType}`}
          </Text>
        </Card>
      )}

      <Banner
        tone="accent"
        icon="lock"
        title={t("doctor.verifiedMetadata", "Verified local metadata")}
        body={t("doctor.verifiedMetadataBody", "This document never leaves the encrypted vault. Values below cite the exact page and source text.")}
      />

      <SectionHeader
        title={t("doctor.evidence", "Evidence spans")}
        subtitle={t("doctor.evidenceSub", "Confirm extracted values before they are used in explanations.")}
        count={observations.length}
        icon="lab"
      />

      {obsQuery.isLoading ? <SkeletonCard icon lines={2} />
        : observations.length === 0 ? (
          <EmptyState
            icon="lab"
            title={t("preview.noValues", "No values extracted")}
            body={t("doctor.noEvidenceBody", "No extracted values reference this document yet.")}
          />
        ) : observations.map((o: any) => (
          <ListItem
            key={o.id}
            icon="lab"
            iconTone={flagTone(flagObservation(o))}
            title={`${o.name}: ${o.value} ${o.unit}`}
            subtitle={referenceRangeText(o.referenceLow, o.referenceHigh, o.unit)}
            meta={o.sourceSpan
              ? `${t("review.page", "Page")} ${o.sourceSpan.page + 1} · "${o.sourceSpan.text}" · ${o.validationState}`
              : `${o.validationState} · ${o.provenance}`}
            badge={flagLabel(flagObservation(o))}
            badgeTone={flagTone(flagObservation(o))}
          />
        ))}
    </Screen>
  );
}
