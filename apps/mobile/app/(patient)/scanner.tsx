import React, { useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { fontFace, radius, spacing, textStyles } from "@medora/design-system";
import {
  Banner, Button, Card, FilterChips, HeroHeader, ListItem, Screen, SectionHeader, Skeleton, TextField,
} from "../../src/ui/components";
import { Icon, type IconName } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import {
  documentPipeline, newId, stashCandidates, useApp, useDocuments, usePatientScope,
} from "../../src/features/hooks";
import { LoadingRows } from "../../src/features/common";
import { documentKindLabel, errorMessage, extractionStateLabel, formatDate } from "../../src/features/format";

const KINDS = ["lab_report", "medical_letter", "prescription", "imaging_report", "other"] as const;
type Kind = (typeof KINDS)[number];

function ImportAction(props: { label: string; hint: string; icon: IconName; onPress: () => void; disabled?: boolean }) {
  const { theme } = useTheme();
  return (
    <Card
      onPress={props.disabled ? undefined : props.onPress}
      accessibilityLabel={props.label}
      style={{ flexBasis: "46%", flexGrow: 1, opacity: props.disabled ? 0.5 : 1 }}
    >
      <View style={{
        flexShrink: 0, width: 40, height: 40, borderRadius: radius.md, backgroundColor: theme.accentSoft,
        alignItems: "center", justifyContent: "center",
      }}>
        <Icon name={props.icon} size={20} color={theme.accent} />
      </View>
      <Text style={{ ...textStyles.title3, color: theme.text, fontFamily: fontFace.semibold }}>{props.label}</Text>
      <Text style={{ ...textStyles.caption5, color: theme.textMuted, fontFamily: fontFace.regular }}>{props.hint}</Text>
    </Card>
  );
}

export default function Scanner() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const { scopeId } = usePatientScope();
  const app = useApp();
  const queryClient = useQueryClient();
  const documents = useDocuments(scopeId);
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<any>(null);
  const [kind, setKind] = useState<Kind>("lab_report");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manualText, setManualText] = useState("");
  const [ocrNote, setOcrNote] = useState<string | null>(null);

  const recentScans = useMemo(() => (documents.data ?? []).slice(0, 3), [documents.data]);

  const importFile = async (uri: string, name: string, mimeType?: string) => {
    setBusy(true); setError(null); setOcrNote(null);
    try {
      const validation = await documentPipeline.validateImport({ uri, name, mimeType });
      if (validation && validation.ok === false) {
        throw new Error(validation.reason ?? "This file type or size is not supported. Import a PDF or image report.");
      }
      const result = await documentPipeline.importDocument({
        uri, name, mimeType: validation?.mimeType ?? mimeType, patientScope: scopeId, kind, language: app.locale,
      });
      const doc = result.document;
      const candidates = result.candidates ?? [];
      stashCandidates(doc.id, candidates);
      await queryClient.invalidateQueries({ queryKey: ["documents", scopeId] });
      if (!result.ocrAvailable) {
        setOcrNote(t("scanner.ocrUnavailable", "On-device OCR is unavailable in this build, so no values were extracted automatically. You can review the document and enter values manually. Medora will not invent them."));
      }
      if (candidates.length > 0) {
        router.push({ pathname: "/(patient)/extraction-review", params: { documentId: doc.id } } as any);
      } else {
        router.push({ pathname: "/(patient)/document-preview", params: { id: doc.id } } as any);
      }
    } catch (err) {
      setError(errorMessage(err, "Import failed. The file was not added to your records."));
    } finally { setBusy(false); }
  };

  const capture = async () => {
    if (!cameraRef.current?.takePictureAsync) {
      setError(t("scanner.cameraUnavailable", "Camera capture is unavailable here. Use document or photo import instead."));
      return;
    }
    try {
      const photo = await cameraRef.current.takePictureAsync({ quality: 0.85 });
      if (photo?.uri) await importFile(photo.uri, `scan-${Date.now()}.jpg`, "image/jpeg");
    } catch (err) { setError(errorMessage(err, "Capture failed.")); }
  };

  const pickDocument = async () => {
    if (busy) return;
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "image/*", "text/plain"], copyToCacheDirectory: true, multiple: false,
      });
      const asset = (picked as any)?.assets?.[0];
      if (!picked.canceled && asset?.uri) await importFile(asset.uri, asset.name ?? "document", asset.mimeType);
    } catch (err) { setError(errorMessage(err, "Document import failed.")); }
  };

  const pickImage = async () => {
    if (busy) return;
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) { setError(t("scanner.photoDenied", "Photo access was not granted. You can allow it in system settings or import a document instead.")); return; }
      const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.9 });
      const asset = picked.assets?.[0];
      if (!picked.canceled && asset?.uri) await importFile(asset.uri, asset.fileName ?? `photo-${Date.now()}.jpg`, asset.mimeType ?? "image/jpeg");
    } catch (err) { setError(errorMessage(err, "Photo import failed.")); }
  };

  const parseManual = () => {
    const text = manualText.trim();
    if (!text) return;
    try {
      const candidates = documentPipeline.parseLabText(text) ?? [];
      if (candidates.length === 0) {
        setError(t("scanner.noValues", "No lab values were recognized in that text. Check the format (for example: Glucose 92 mg/dL 70-99) or add values manually in review."));
        return;
      }
      const tempDocId = newId();
      stashCandidates(tempDocId, candidates);
      router.push({ pathname: "/(patient)/extraction-review", params: { documentId: tempDocId, manual: "1" } } as any);
    } catch (err) { setError(errorMessage(err, "Could not parse that text.")); }
  };

  return (
    <Screen>
      <HeroHeader
        illustration={require("../../assets/illustrations/scanner-hero.png")}
        icon="scan"
        eyebrow={t("scanner.eyebrow", "On-device capture")}
        title={t("scanner.title", "Scan or import")}
        subtitle={t("scanner.subtitle", "Files are checked, copied into the encrypted vault, and extracted on-device. You confirm every value before any explanation.")}
      />
      <Banner
        tone="info"
        icon="lock"
        title={t("scanner.pipelineTitle", "On-device OCR pipeline")}
        body={t("scanner.pipelineBody", "The file stays in your encrypted vault. Text extraction runs on this device. Nothing is uploaded in local-only mode. Extracted values are never explained until you confirm each one.")}
      />

      <SectionHeader title={t("scanner.docType", "Document type")} subtitle={t("scanner.docTypeSub", "Choose what you are adding so labels and fields match.")} />
      <FilterChips<Kind>
        accessibilityLabel={t("scanner.docType", "Document type")}
        scrollable={false}
        value={kind}
        onChange={setKind}
        options={KINDS.map((k) => ({ label: documentKindLabel(k), value: k }))}
      />

      <SectionHeader title={t("scanner.captureSection", "Capture or import")} icon="scan" />

      <Card padding="lg">
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: spacing[100] }}>
          <View style={{
            flexShrink: 0, width: 44, height: 44, borderRadius: radius.lg, backgroundColor: theme.accentSoft,
            alignItems: "center", justifyContent: "center",
          }}>
            <Icon name="camera" size={22} color={theme.accent} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: spacing[25] }}>
            <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: fontFace.semibold }}>
              {t("scanner.cameraTitle", "Camera scan")}
            </Text>
            <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
              {t("scanner.cameraBody", "Photograph a printed report. Keep reference ranges in frame.")}
            </Text>
          </View>
        </View>

        {!permission ? (
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
            {t("scanner.checkingPermission", "Checking camera permission…")}
          </Text>
        ) : !permission.granted ? (
          <Banner
            tone="warning"
            title={t("scanner.permissionTitle", "Camera permission")}
            body={permission.canAskAgain
              ? t("scanner.permissionBody", "Medora uses the camera only to scan documents into your local vault. Photos are not uploaded in local-only mode.")
              : t("scanner.permissionDenied", "Camera access is off for Medora. Enable it in system settings, or import a document or photo below.")}
            action={permission.canAskAgain ? (
              <Button
                label={t("scanner.allowCamera", "Allow camera")}
                variant="secondary"
                size="sm"
                icon="camera"
                onPress={requestPermission}
              />
            ) : undefined}
          />
        ) : (
          <>
            <View style={{ height: 320, borderRadius: radius.lg, overflow: "hidden", borderWidth: 1, borderColor: theme.border }}>
              <CameraView ref={cameraRef} style={{ flex: 1 }} facing="back" />
            </View>
            <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
              {t("scanner.tips", "Fill the frame with the report, avoid glare, and keep printed reference ranges visible.")}
            </Text>
            <Button label={t("scanner.capture", "Capture page")} icon="camera" loading={busy} onPress={capture} />
          </>
        )}
      </Card>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: spacing[100] }}>
        <ImportAction
          label={t("scanner.photoTitle", "Photo library")}
          hint={t("scanner.photoHint", "Pick an existing photo")}
          icon="eye"
          disabled={busy}
          onPress={pickImage}
        />
        <ImportAction
          label={t("scanner.fileTitle", "PDF or document")}
          hint={t("scanner.fileHint", "PDF, text or image file")}
          icon="document"
          disabled={busy}
          onPress={pickDocument}
        />
      </View>

      {busy ? (
        <Card variant="muted">
          <Text style={{ ...textStyles.title4, color: theme.text, fontFamily: fontFace.medium }}>
            {t("scanner.processing", "Importing and reading on this device…")}
          </Text>
          <Skeleton height={14} width="90%" />
          <Skeleton height={14} width="62%" />
        </Card>
      ) : null}

      {ocrNote ? (
        <Banner tone="warning" icon="info" title={t("scanner.ocrUnavailableTitle", "On-device OCR unavailable")} body={ocrNote} />
      ) : null}
      {error ? <Banner tone="danger" icon="alert-circle" body={error} /> : null}

      <SectionHeader
        title={t("scanner.manualTitle", "Paste report text")}
        subtitle={t("scanner.manualBody", "Useful when OCR is unavailable. Parsed values still require your per-value confirmation.")}
      />
      <Card>
        <TextField
          label={t("scanner.manualLabel", "Report text")}
          value={manualText}
          onChangeText={setManualText}
          placeholder={"Glucose 92 mg/dL 70-99\nHemoglobin 13.5 g/dL 12-15.5"}
          multiline
          autoCapitalize="none"
          helper={t("scanner.manualHelper", "One value per line, exactly as printed.")}
        />
        <Button
          label={t("scanner.parse", "Review parsed values")}
          variant="secondary"
          icon="clipboard"
          disabled={!manualText.trim()}
          onPress={parseManual}
        />
      </Card>

      <SectionHeader
        title={t("scanner.recent", "Recent scans")}
        icon="document"
        actionLabel={t("home.allRecords", "All records")}
        onAction={() => router.push("/(patient)/records" as any)}
      />
      {documents.isLoading ? <LoadingRows rows={2} />
        : recentScans.length === 0 ? (
          <Card variant="muted">
            <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
              {t("scanner.noRecent", "Nothing imported yet. Your first scan will appear here.")}
            </Text>
          </Card>
        ) : recentScans.map((d: any) => (
          <ListItem
            key={d.id}
            icon="document"
            title={d.title}
            subtitle={`${documentKindLabel(d.kind)} · ${formatDate(d.importedAt)}`}
            meta={extractionStateLabel(d.extractionState)}
            onPress={() => router.push({ pathname: "/(patient)/document-preview", params: { id: d.id } } as any)}
          />
        ))}
    </Screen>
  );
}
