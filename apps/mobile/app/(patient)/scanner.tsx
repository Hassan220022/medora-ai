import React, { useRef, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { radius, spacing, textStyles } from "@medora/design-system";
import { Badge, Button, Card, Chip, Screen, TextField } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
import { documentPipeline, newId, stashCandidates, useApp, usePatientScope } from "../../src/features/hooks";
import { documentKindLabel, errorMessage } from "../../src/features/format";

const KINDS = ["lab_report", "medical_letter", "prescription", "imaging_report", "other"] as const;
type Kind = (typeof KINDS)[number];

export default function Scanner() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const { scopeId } = usePatientScope();
  const app = useApp();
  const queryClient = useQueryClient();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<any>(null);
  const [kind, setKind] = useState<Kind>("lab_report");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [manualText, setManualText] = useState("");
  const [ocrNote, setOcrNote] = useState<string | null>(null);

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
        setOcrNote(t("scanner.ocrUnavailable", "On-device OCR is unavailable in this build, so no values were extracted automatically. You can review the document and enter values manually — Medora will not invent them."));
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
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ["application/pdf", "image/*", "text/plain"], copyToCacheDirectory: true, multiple: false,
      });
      const asset = (picked as any)?.assets?.[0];
      if (!picked.canceled && asset?.uri) await importFile(asset.uri, asset.name ?? "document", asset.mimeType);
    } catch (err) { setError(errorMessage(err, "Document import failed.")); }
  };

  const pickImage = async () => {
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
    <Screen title={t("scanner.title", "Scan or import")}
      subtitle={t("scanner.subtitle", "Files are checked, copied into the encrypted vault, and extracted on-device. You confirm every value before any explanation.")}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: spacing[75], alignItems: "center" }}>
        {KINDS.map((k) => <Chip key={k} label={documentKindLabel(k)} selected={kind === k} onPress={() => setKind(k)} />)}
      </ScrollView>

      {!permission ? (
        <Card><Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
          {t("scanner.checkingPermission", "Checking camera permission…")}
        </Text></Card>
      ) : !permission.granted ? (
        <Card>
          <Badge label={t("scanner.permissionTitle", "Camera permission")} tone="warning" />
          <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
            {permission.canAskAgain
              ? t("scanner.permissionBody", "Medora uses the camera only to scan documents into your local vault. Photos are not uploaded in local-only mode.")
              : t("scanner.permissionDenied", "Camera access is off for Medora. Enable it in system settings, or import a document or photo below.")}
          </Text>
          {permission.canAskAgain ? <Button label={t("scanner.allowCamera", "Allow camera")} onPress={requestPermission} /> : null}
        </Card>
      ) : (
        <View style={{ gap: spacing[100] }}>
          <View style={{ height: 360, borderRadius: radius.lg, overflow: "hidden", borderWidth: 1, borderColor: theme.border }}>
            <CameraView ref={cameraRef} style={{ flex: 1 }} facing="back" />
          </View>
          <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
            {t("scanner.tips", "Fill the frame with the report, avoid glare, and keep printed reference ranges visible.")}
          </Text>
          <Button label={t("scanner.capture", "Capture page")} loading={busy} onPress={capture} />
        </View>
      )}

      <View style={{ gap: spacing[100] }}>
        <Button label={t("scanner.importDocument", "Import PDF or document")} variant="secondary" loading={busy} onPress={pickDocument} />
        <Button label={t("scanner.importPhoto", "Import photo")} variant="secondary" loading={busy} onPress={pickImage} />
      </View>

      <Card>
        <Text style={{ ...textStyles.title2, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>
          {t("scanner.manualTitle", "Paste report text")}
        </Text>
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
          {t("scanner.manualBody", "Useful when OCR is unavailable. Parsed values still require your per-value confirmation.")}
        </Text>
        <TextField label={t("scanner.manualLabel", "Report text")} value={manualText} onChangeText={setManualText}
          placeholder={"Glucose 92 mg/dL 70-99\nHemoglobin 13.5 g/dL 12-15.5"} multiline autoCapitalize="none" />
        <Button label={t("scanner.parse", "Review parsed values")} variant="secondary"
          disabled={!manualText.trim()} onPress={parseManual} />
      </Card>

      {ocrNote ? <Text style={{ ...textStyles.body6, color: theme.warning, fontFamily: "Manrope_400Regular" }}>{ocrNote}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
    </Screen>
  );
}
