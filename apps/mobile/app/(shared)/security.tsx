import React, { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { fontFace, spacing, textStyles } from "@medora/design-system";
import {
  Badge, Button, Card, HeroHeader, InlineAlert, ListItem, Screen, SectionHeader,
  type BadgeTone,
} from "../../src/ui/components";
import { Icon } from "../../src/ui/icons";
import { useTheme } from "../../src/theme/ThemeProvider";
import { useApp } from "../../src/features/hooks";
import { confirmAction } from "../../src/features/common";
import { errorMessage } from "../../src/features/format";
import * as keysModule from "../../src/security/keys";
import * as dbModule from "../../src/db/database";

const keys: any = keysModule as any;
const db: any = dbModule as any;

export default function Security() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  const app = useApp();
  const [biometric, setBiometric] = useState<boolean | null>(null);
  const [vaultReady, setVaultReady] = useState<boolean | null>(null);
  const [vaultStatus, setVaultStatus] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try { setBiometric(typeof keys.isBiometricAvailable === "function" ? !!(await keys.isBiometricAvailable()) : false); }
      catch { setBiometric(false); }
      // Keys stay native (Team B architecture): report service status and
      // native key state only — never probe for or display key material.
      try { setVaultStatus(keys.getVaultServiceStatus?.() ?? null); } catch { setVaultStatus(null); }
      try {
        const state = typeof keys.getVaultKeyState === "function" ? await keys.getVaultKeyState() : null;
        setVaultReady(state ? state.status !== "absent" && state.status !== "invalidated" : false);
      } catch { setVaultReady(false); }
    })();
  }, []);

  const lockNow = async () => {
    try { if (typeof keys.lockApp === "function") await keys.lockApp(); } catch { /* store lock still applies */ }
    app.set({ locked: true });
  };

  const testUnlock = async () => {
    setBusy("unlock"); setError(null); setNotice(null);
    try {
      const ok = typeof keys.unlockWithBiometrics === "function" ? await keys.unlockWithBiometrics() : false;
      if (ok) setNotice(t("security.unlockOk", "Biometric unlock works on this device."));
      else setError(t("security.unlockFailed", "Unlock was not completed."));
    } catch (err) { setError(errorMessage(err, "Unlock failed.")); }
    finally { setBusy(null); }
  };

  const wipeKeys = () => confirmAction(
    t("security.wipeKeysTitle", "Destroy vault keys?"),
    t("security.wipeKeysBody", "Without the vault key, encrypted local records become permanently unreadable. This is equivalent to deleting them. Export first if you need a copy."),
    t("security.wipeKeys", "Destroy keys"),
    () => confirmAction(
      t("storage.wipeConfirmTitle", "Are you absolutely sure?"),
      t("storage.wipeConfirmBody", "This cannot be undone and local-only data cannot be recovered."),
      t("security.wipeKeys", "Destroy keys"),
      async () => {
        setBusy("wipe"); setError(null);
        try {
          if (typeof db.deleteAllLocalData === "function") await db.deleteAllLocalData();
          if (typeof keys.wipeKeys === "function") await keys.wipeKeys();
          app.set({ locked: false, onboarded: false, role: "guest" as any, profileId: null, patientScopeId: null });
          router.replace("/(onboarding)/welcome" as any);
        } catch (err) { setError(errorMessage(err, "Key destruction failed.")); }
        finally { setBusy(null); }
      }, true), true);

  const checking = vaultReady === null;
  const isFallback = vaultStatus?.mode === "non_production_fallback";
  const vaultReadyNow = vaultStatus?.canStoreRealRecords === true && vaultReady === true;
  const vaultBadge =
    checking ? t("scanner.checkingPermission", "Checking…")
      : isFallback
        ? (typeof vaultStatus?.label === "string" && vaultStatus.label
          ? vaultStatus.label
          : t("storage.vaultUnavailable", "Encrypted database unavailable in this build"))
        : vaultReadyNow
          ? t("storage.vaultReady", "Encrypted vault available")
          : t("security.vaultKeyMissing", "Not available in this build");
  const vaultTone: BadgeTone = vaultReadyNow ? "success" : checking ? "neutral" : "warning";

  return (
    <Screen>
      <HeroHeader
        icon={app.locked ? "lock" : "shield"}
        tone={vaultReadyNow ? "success" : checking ? "accent" : "warning"}
        eyebrow={t("security.vaultKey", "Encrypted vault")}
        title={t("shared.security", "Security")}
        subtitle={t("security.subtitle", "Random per-vault keys in the platform key store. Records never live in SecureStore.")}
        badge={vaultBadge}
        badgeTone={vaultTone}
        meta={[
          { label: t("security.lockState", "App lock"), value: app.locked ? t("security.locked", "Locked") : t("security.unlocked", "Unlocked") },
          { label: t("security.biometrics", "Biometric unlock"), value: biometric === null ? t("scanner.checkingPermission", "Checking…") : biometric ? "On" : "Off" },
        ]}
      />

      <View style={{ gap: spacing[75] }}>
        <ListItem
          icon="unlock"
          iconTone={biometric ? "success" : "neutral"}
          title={t("security.biometrics", "Biometric unlock")}
          subtitle={biometric === null ? t("scanner.checkingPermission", "Checking…")
            : biometric ? t("security.biometricsOn", "Available on this device")
            : t("security.biometricsOff", "Not available. Device passcode fallback applies.")}
          right={<Badge label={biometric ? "On" : "Off"} tone={biometric ? "success" : "neutral"} />}
        />
        <ListItem
          icon="key"
          iconTone={vaultReadyNow ? "success" : "warning"}
          title={t("security.vaultKey", "Encrypted vault")}
          subtitle={vaultStatus?.mode === "non_production_fallback"
            ? `${vaultStatus.label}. ${vaultStatus.message}`
            : vaultReady === null ? t("scanner.checkingPermission", "Checking…")
            : vaultReady ? t("security.vaultKeyReady", "Per-vault keys held in the platform key store (values never shown or stored by the app)")
            : t("security.vaultKeyMissing", "Not available in this build")}
          right={<Badge label={vaultStatus?.canStoreRealRecords && vaultReady ? t("doctor.current", "Current") : t("common.offline", "Unavailable")} tone={vaultStatus?.canStoreRealRecords && vaultReady ? "success" : "warning"} />}
        />
        <ListItem
          icon={app.locked ? "lock" : "unlock"}
          iconTone={app.locked ? "warning" : "success"}
          title={t("security.lockState", "App lock")}
          subtitle={app.locked ? t("security.locked", "Locked") : t("security.unlocked", "Unlocked")}
          right={<Badge label={app.locked ? t("security.locked", "Locked") : t("security.unlocked", "Unlocked")} tone={app.locked ? "warning" : "success"} />}
        />
      </View>

      {notice ? <Badge label={notice} tone="success" icon="check-circle" /> : null}
      {error ? <InlineAlert tone="danger" body={error} /> : null}

      <View style={{ gap: spacing[100] }}>
        <Button
          label={t("security.testUnlock", "Test biometric unlock")}
          variant="secondary"
          icon="shield"
          loading={busy === "unlock"}
          onPress={testUnlock}
        />
        <Button label={t("security.lockNow", "Lock Medora now")} icon="lock" onPress={lockNow} />
      </View>

      <SectionHeader
        title={t("storage.danger", "Danger zone")}
        subtitle={t("security.dangerSub", "Destructive actions on the local vault are permanent.")}
        icon="warning"
      />
      <Card variant="danger" padding="lg">
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing[75] }}>
          <Icon name="key" size={20} color={theme.danger} />
          <Text style={{ ...textStyles.title3, fontWeight: "600", color: theme.danger, fontFamily: fontFace.semibold, flex: 1 }}>
            {t("security.wipeKeys", "Destroy keys and local data")}
          </Text>
        </View>
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: fontFace.regular }}>
          {t("security.dangerBody", "Destroying keys deletes access to the encrypted vault. Key loss, biometric enrollment changes and uninstall behavior are part of the security model. There is no backdoor recovery.")}
        </Text>
        <Button label={t("security.wipeKeys", "Destroy keys and local data")} variant="danger" icon="trash"
          loading={busy === "wipe"} onPress={wipeKeys} />
      </Card>
    </Screen>
  );
}
