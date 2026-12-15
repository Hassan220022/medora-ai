import React, { useEffect, useState } from "react";
import { Image, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { flagObservation } from "@medora/contracts";
import { useTranslation } from "react-i18next";
import { radius, spacing, textStyles } from "@medora/design-system";
import { Badge, Button, Card, EmptyState, ErrorState, ListRow, Screen, SectionTitle } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { repo, usePatientScope } from "../../src/features/hooks";
import { confirmAction, LoadingRows, shareText } from "../../src/features/common";
import { documentKindLabel, errorMessage, extractionStateLabel, flagLabel, flagTone, formatDateTime, referenceRangeText } from "../../src/features/format";
import { vaultDecryptToTemp, vaultSecureDeleteTemp } from "../../src/security/vault";

declare const require: ((id: string) => unknown) | undefined;

/** Team B document-processing bridge (renderPdfPage), lazy so web stays honest. */
function documentProcessingBridge(): any | null {
  try {
    if (typeof require !== "function") return null;
    const mod: any = require("../../modules/document-processing/src/index");
    return mod && typeof mod.renderPdfPage === "function" && mod.isDocumentProcessingAvailable?.()
      ? mod
      : null;
  } catch {
    return null;
  }
}

/** Identity of the previewable vault file; preview state is keyed by this so
 *  a document/kind change resets it during render instead of in an effect. */
function previewKeyFor(vaultPath: unknown, isImage: boolean, isPdf: boolean): string | null {
  return vaultPath && (isImage || isPdf)
    ? `${String(vaultPath)}|${isImage ? "image" : "pdf"}`
    : null;
}

export default function DocumentPreview() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const { scopeId } = usePatientScope();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = params.id ?? "";
  const queryClient = useQueryClient();
  const [preview, setPreview] = useState<{ key: string | null; uri: string | null; failed: boolean }>(
    { key: null, uri: null, failed: false },
  );

  const docQuery = useQuery({ queryKey: ["document", id], queryFn: async () => repo.getDocument(id), enabled: !!id });
  const obsQuery = useQuery({
    queryKey: ["documentObservations", id],
    queryFn: async () => (await repo.listObservationsForDocument(id)) ?? [],
    enabled: !!id,
  });
  const doc: any = docQuery.data;
  const observations: any[] = obsQuery.data ?? [];
  const isImage = typeof doc?.mimeType === "string" && doc.mimeType.startsWith("image/");
  const isPdf = doc?.mimeType === "application/pdf";
  const previewKey = previewKeyFor(doc?.vaultPath, isImage, isPdf);
  const previewUri = preview.key === previewKey ? preview.uri : null;
  const imageFailed = preview.key === previewKey ? preview.failed : false;

  // The vault copy is an encrypted .mdvault container — it must never be
  // handed to <Image> directly. Decrypt to a short-lived temp file through
  // the biometric gate; for PDFs render page 1 via the native bridge.
  // Both temp files are secure-deleted on unmount / document change. In
  // the NON-PRODUCTION fallback this returns null and the honest
  // stored-in-vault card below is shown instead.
  useEffect(() => {
    let cancelled = false;
    const temps: string[] = [];
    const effectPreviewKey = previewKeyFor(doc?.vaultPath, isImage, isPdf);
    (async () => {
      if (!doc?.vaultPath || (!isImage && !isPdf)) return;
      const decrypted = await vaultDecryptToTemp(doc.vaultPath).catch(() => null);
      if (!decrypted) return;
      temps.push(decrypted);
      if (cancelled) return;
      if (isImage) {
        setPreview({
          key: effectPreviewKey,
          uri: decrypted.startsWith("file://") ? decrypted : `file://${decrypted}`,
          failed: false,
        });
        return;
      }
      const bridge = documentProcessingBridge();
      if (!bridge) return;
      const renderedPath = `${decrypted}.page-0.png`;
      temps.push(renderedPath);
      try {
        const rendered = await bridge.renderPdfPage(
          decrypted.startsWith("file://") ? decodeURIComponent(decrypted.slice(7)) : decrypted,
          0,
          renderedPath,
        );
        if (!cancelled && rendered?.outputPath) {
          setPreview({
            key: effectPreviewKey,
            uri: rendered.outputPath.startsWith("file://")
              ? rendered.outputPath
              : `file://${rendered.outputPath}`,
            failed: false,
          });
        }
      } catch {
        if (!cancelled) setPreview({ key: effectPreviewKey, uri: null, failed: true });
      }
    })();
    return () => {
      cancelled = true;
      for (const temp of temps) void vaultSecureDeleteTemp(temp);
    };
  }, [doc?.vaultPath, isImage, isPdf]);

  if (!id) return <Screen title={t("preview.title", "Document")}><EmptyState title={t("preview.missing", "No document selected")} body={t("preview.missingBody", "Open a document from Records.")} actionLabel={t("tabs.records", "Records")} onAction={() => router.push("/(patient)/records" as any)} /></Screen>;
  if (docQuery.isLoading) return <Screen title={t("preview.title", "Document")}><LoadingRows rows={3} /></Screen>;
  if (docQuery.isError || !doc) return <Screen title={t("preview.title", "Document")}><ErrorState body={errorMessage(docQuery.error, "This document could not be found in the local vault.")} onRetry={() => docQuery.refetch()} /></Screen>;

  const remove = () => confirmAction(
    t("records.deleteTitle", "Delete document?"),
    t("records.deleteBody", "The document and its extracted values are removed from this device's vault. This cannot be undone."),
    t("common.delete", "Delete"),
    async () => {
      await repo.deleteDocument(id);
      await queryClient.invalidateQueries({ queryKey: ["documents", scopeId] });
      router.replace("/(patient)/records" as any);
    }, true);

  const shareSummary = async () => {
    const lines = [
      `${doc.title} (${documentKindLabel(doc.kind)})`,
      `${t("preview.imported", "Imported")}: ${formatDateTime(doc.importedAt)}`,
      ...observations.filter((o) => o.validationState === "confirmed")
        .map((o) => `${o.name}: ${o.value} ${o.unit} — ${flagLabel(flagObservation(o))}`),
      t("preview.shareNote", "Shared from Medora AI at your request. Confirm values against the original report."),
    ];
    await shareText(doc.title, lines.join("\n"));
  };

  return (
    <Screen title={doc.title} subtitle={`${documentKindLabel(doc.kind)} · ${doc.pageCount} ${t("records.pages", "page(s)")} · ${formatDateTime(doc.importedAt)}`}>
      <View style={{ flexDirection: "row", gap: spacing[75], flexWrap: "wrap" }}>
        <Badge label={extractionStateLabel(doc.extractionState)}
          tone={doc.extractionState === "confirmed" ? "success" : doc.extractionState === "failed" ? "danger" : "warning"} />
        <Badge label={String(doc.mimeType)} tone="neutral" />
      </View>

      {previewUri && !imageFailed ? (
        <Image source={{ uri: previewUri }} accessibilityLabel={t("preview.imageLabel", "Scanned document preview")}
          onError={() => setPreview({ key: previewKey, uri: previewUri, failed: true })} resizeMode="contain"
          style={{ width: "100%", height: 420, borderRadius: radius.lg, backgroundColor: theme.surfaceMuted }} />
      ) : (
        <Card>
          <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>
            {isPdf ? t("preview.pdfTitle", "PDF stored in encrypted vault") : t("preview.fileTitle", "File stored in encrypted vault")}
          </Text>
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
            {imageFailed
              ? t("preview.imageFailed", "The preview could not be rendered from the encrypted vault on this device. The document record and extracted values below are still available; verify against the original report.")
              : isPdf
                ? t("preview.pdfBody", "The original PDF stays encrypted in the vault. Page preview renders on-device after biometric unlock in a device build; use the extracted values below and verify against the original report.")
                : t("preview.fileBody", "This file type has no inline preview, or preview is unavailable in this build. Its record and extracted values are below.")}
          </Text>
          <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
            SHA-256: {String(doc.sha256 ?? "").slice(0, 16)}…
          </Text>
        </Card>
      )}

      <SectionTitle title={t("preview.values", "Extracted values")}
        subtitle={t("preview.valuesSub", "Only confirmed values are explained or charted.")} />
      {obsQuery.isLoading ? <LoadingRows rows={2} />
        : observations.length === 0 ? (
          <EmptyState title={t("preview.noValues", "No values extracted")}
            body={t("preview.noValuesBody", "OCR may be unavailable for this file, or no lab values were recognized. You can enter values manually in extraction review — Medora will not invent them.")}
            actionLabel={t("preview.review", "Open extraction review")}
            onAction={() => router.push({ pathname: "/(patient)/extraction-review", params: { documentId: id } } as any)} />
        ) : observations.map((o: any) => (
          <ListRow key={o.id} title={`${o.name}: ${o.value} ${o.unit}`}
            subtitle={referenceRangeText(o.referenceLow, o.referenceHigh, o.unit)}
            meta={`${o.validationState} · ${o.provenance}`}
            right={<Badge label={flagLabel(flagObservation(o))} tone={flagTone(flagObservation(o))} />} />
        ))}

      <View style={{ gap: spacing[100] }}>
        <Button label={t("preview.review", "Open extraction review")} variant="secondary"
          onPress={() => router.push({ pathname: "/(patient)/extraction-review", params: { documentId: id } } as any)} />
        <Button label={t("preview.labResults", "Lab results and trends")} variant="secondary"
          onPress={() => router.push("/(patient)/lab-results" as any)} />
        <Button label={t("preview.share", "Share confirmed summary")} variant="secondary" onPress={shareSummary} />
        <Button label={t("common.delete", "Delete document")} variant="danger" onPress={remove} />
      </View>
    </Screen>
  );
}
