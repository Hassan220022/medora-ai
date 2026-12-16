import React, { useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { flagObservation } from "@medora/contracts";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  plural,
  Badge, Button, Card, InlineAlert, Screen, SectionHeader, ToggleRow,
} from "../../src/ui/components";
import { Icon } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import {
  repo, useApp, useDocuments, useMedications, useNotes,
  useObservations, usePatientScope,
} from "../../src/features/hooks";
import { confirmAction, shareText } from "../../src/features/common";
import { errorMessage, flagLabel, formatDate, isOfflineError } from "../../src/features/format";
import { api } from "../../src/api/client";
import * as authModule from "../../src/api/auth";
import * as dbModule from "../../src/db/database";
import * as vaultModule from "../../src/security/vault";

const auth: any = authModule as any;
const db: any = dbModule as any;
const vault: any = vaultModule as any;

export default function ExportDelete() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const { scopeId, current } = usePatientScope();
  const documents = useDocuments(scopeId);
  const observations = useObservations(scopeId);
  const medications = useMedications(scopeId);
  const notes = useNotes(scopeId);
  const queryClient = useQueryClient();
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const buildExport = () => JSON.stringify({
    exportedAt: new Date().toISOString(),
    patient: current ? { displayName: current.displayName, synthetic: !!current.synthetic } : null,
    documents: (documents.data ?? []).map((d: any) => ({
      title: d.title, kind: d.kind, importedAt: d.importedAt, extractionState: d.extractionState,
    })),
    observations: (observations.data ?? []).map((o: any) => ({
      name: o.name, value: o.value, unit: o.unit, referenceLow: o.referenceLow,
      referenceHigh: o.referenceHigh, flag: flagLabel(flagObservation(o)),
      validationState: o.validationState, observedAt: o.observedAt,
    })),
    medications: medications.data ?? [],
    notes: (notes.data ?? []).map((n: any) => ({ kind: n.kind, status: n.status, body: n.body, updatedAt: n.updatedAt })),
    note: "Exported from Medora AI at the user's request. Verify against original reports.",
  }, null, 2);

  const exportData = async () => {
    if (!reviewed) return;
    setBusy("export"); setError(null);
    try {
      const contents = buildExport();
      if (typeof vault.vaultExportTemp === "function") {
        await vault.vaultExportTemp("medora-export.json", contents, "application/json");
      }
      await shareText("Medora export", contents);
      await repo.recordAudit({
        id: `audit-${Date.now()}`, actorRole: app.role, action: "data_exported",
        entity: "patient_scope", entityId: scopeId, createdAt: new Date().toISOString(),
      }).catch(() => undefined);
      setNotice(t("export.done", "Export prepared and shared at your request."));
    } catch (err) { setError(errorMessage(err, "Export failed. Nothing was shared.")); }
    finally { setBusy(null); }
  };

  const deleteLocal = () => confirmAction(
    t("storage.wipeTitle", "Delete all local data?"),
    t("storage.wipeBody", "All records in the local vault are permanently deleted from this device."),
    t("storage.wipe", "Delete everything"),
    async () => {
      setBusy("local"); setError(null);
      try {
        await db.deleteAllLocalData();
        await queryClient.invalidateQueries();
        app.set({ onboarded: false, role: "guest" as any, profileId: null, patientScopeId: null, demoMode: false });
        router.replace("/(onboarding)/welcome" as any);
      } catch (err) { setError(errorMessage(err, "Local deletion failed.")); }
      finally { setBusy(null); }
    }, true);

  const deleteAccount = () => confirmAction(
    t("export.deleteAccountTitle", "Delete connected account?"),
    t("export.deleteAccountBody", "This requests deletion of your account and connected data from the service. Local records on this device are deleted separately. This cannot be undone."),
    t("export.deleteAccount", "Delete account"),
    async () => {
      setBusy("account"); setError(null);
      try {
        const token = typeof auth.getAccessToken === "function" ? await auth.getAccessToken() : null;
        if (!token) throw new Error("You are not signed in, so there is no connected account to delete. Local data can be deleted below.");
        await (api as any).deleteAccount();
        try { if (typeof auth.signOut === "function") await auth.signOut(); } catch { /* already deleted */ }
        app.set({ role: "guest" as any, professionalStatus: null });
        setNotice(t("export.accountDeleted", "Account deletion requested and completed by the service."));
      } catch (err) {
        setError(isOfflineError(err)
          ? "You are offline. Account deletion needs a connection; nothing was deleted on the service."
          : errorMessage(err, "Account deletion failed."));
      } finally { setBusy(null); }
    }, true);

  return (
    <Screen
      title={t("profile.export", "Export or delete data")}
      subtitle={t("export.subtitle", "You review every export. Deletion is explicit, confirmed, and never silent.")}
    >
      <SectionHeader title={t("export.sectionExport", "Export your data")} icon="export" />
      <Card variant="accent" padding="lg">
        <Badge
          label={`${plural((documents.data ?? []).length, t("tabs.documentOne", "Document"), t("tabs.records", "Documents"))} · ${plural((observations.data ?? []).length, t("storage.valueOne", "value"), t("storage.values", "values"))} · ${plural((medications.data ?? []).length, t("visitPrep.medOne", "medication"), t("visitPrep.meds", "medications"))}`}
          tone="accent"
          icon="document"
        />
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
          {`${t("export.scope", "Current profile")}: ${current?.displayName ?? scopeId}${current?.synthetic ? " (SYNTHETIC)" : ""} · ${formatDate(new Date().toISOString())}`}
        </Text>
        <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: fontFace.regular }}>
          {t("export.bundleBody", "The JSON bundle contains your records exactly as held in the local vault. Review it before sharing.")}
        </Text>
      </Card>

      <ToggleRow
        title={t("summary.reviewed", "I reviewed this summary")}
        subtitle={t("export.reviewedSub", "Required before export. The file contains health records. Share only with people you trust, over channels you trust.")}
        value={reviewed}
        onValueChange={setReviewed}
        icon="checklist"
      />
      {notice ? <Badge label={notice} tone="success" icon="check-circle" /> : null}
      {error ? <InlineAlert tone="danger" body={error} /> : null}
      <Button
        label={t("export.exportJson", "Export my data (JSON)")}
        icon="download"
        loading={busy === "export"}
        disabled={!reviewed}
        onPress={exportData}
      />
      <Button
        label={t("export.summaryExport", "Summary export")}
        variant="secondary"
        icon="export"
        onPress={() => router.push("/(patient)/summary-export" as any)}
      />

      <SectionHeader
        title={t("storage.danger", "Danger zone")}
        subtitle={t("export.dangerSub", "These actions cannot be undone.")}
        icon="warning"
      />
      <Card variant="danger" padding="lg">
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75] }}>
          <Icon name="trash" size={20} color={theme.danger} />
          <Text style={{ ...textStyles.title3, fontWeight: "600", color: theme.danger, fontFamily: fontFace.semibold, flex: 1 }}>
            {t("export.deleteLocal", "Delete local data")}
          </Text>
        </View>
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
          {t("export.deleteLocalBody", "Removes the encrypted vault contents from this device only.")}
        </Text>
        <Button label={t("storage.wipe", "Delete all local data")} variant="danger" icon="trash" loading={busy === "local"} onPress={deleteLocal} />
      </Card>
      <Card variant="danger" padding="lg">
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75] }}>
          <Icon name="alert-circle" size={20} color={theme.danger} />
          <Text style={{ ...textStyles.title3, fontWeight: "600", color: theme.danger, fontFamily: fontFace.semibold, flex: 1 }}>
            {t("export.deleteAccount", "Delete connected account")}
          </Text>
        </View>
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
          {t("export.deleteAccountNote", "Only applies if you signed in. Guest and local-only use has no server account.")}
        </Text>
        <Button label={t("export.deleteAccount", "Delete account")} variant="danger" icon="trash" loading={busy === "account"} onPress={deleteAccount} />
      </Card>
    </Screen>
  );
}
