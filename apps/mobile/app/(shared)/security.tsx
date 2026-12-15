import React, { useEffect, useState } from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { textStyles } from "@medora/design-system";
import { Badge, Button, Card, ListRow, Screen, SectionTitle } from "../../src/ui/components";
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
    t("security.wipeKeysBody", "Without the vault key, encrypted local records become permanently unreadable — equivalent to deleting them. Export first if you need a copy."),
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

  return (
    <Screen title={t("shared.security", "Security")}
      subtitle={t("security.subtitle", "Random per-vault keys in the platform key store. Records never live in SecureStore.")}>
      <ListRow title={t("security.biometrics", "Biometric unlock")}
        subtitle={biometric === null ? t("scanner.checkingPermission", "Checking…")
          : biometric ? t("security.biometricsOn", "Available on this device")
          : t("security.biometricsOff", "Not available — device passcode fallback applies")}
        right={<Badge label={biometric ? "On" : "Off"} tone={biometric ? "success" : "neutral"} />} />
      <ListRow title={t("security.vaultKey", "Encrypted vault")}
        subtitle={vaultStatus?.mode === "non_production_fallback"
          ? `${vaultStatus.label}. ${vaultStatus.message}`
          : vaultReady === null ? t("scanner.checkingPermission", "Checking…")
          : vaultReady ? t("security.vaultKeyReady", "Per-vault keys held in the platform key store (values never shown or stored by the app)")
          : t("security.vaultKeyMissing", "Not available in this build")}
        right={<Badge label={vaultStatus?.canStoreRealRecords && vaultReady ? t("doctor.current", "Current") : t("common.offline", "Unavailable")} tone={vaultStatus?.canStoreRealRecords && vaultReady ? "success" : "warning"} />} />
      <ListRow title={t("security.lockState", "App lock")}
        subtitle={app.locked ? t("security.locked", "Locked") : t("security.unlocked", "Unlocked")}
        right={<Badge label={app.locked ? t("security.locked", "Locked") : t("security.unlocked", "Unlocked")} tone={app.locked ? "warning" : "success"} />} />
      {notice ? <Badge label={notice} tone="success" /> : null}
      {error ? <Text accessibilityRole="alert" style={{ ...textStyles.body6, color: theme.danger, fontFamily: "Manrope_400Regular" }}>{error}</Text> : null}
      <Button label={t("security.testUnlock", "Test biometric unlock")} variant="secondary"
        loading={busy === "unlock"} onPress={testUnlock} />
      <Button label={t("security.lockNow", "Lock Medora now")} onPress={lockNow} />
      <SectionTitle title={t("storage.danger", "Danger zone")} />
      <Card>
        <Text style={{ ...textStyles.body6, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
          {t("security.dangerBody", "Destroying keys deletes access to the encrypted vault. Key loss, biometric enrollment changes and uninstall behavior are part of the security model — there is no backdoor recovery.")}
        </Text>
        <Button label={t("security.wipeKeys", "Destroy keys and local data")} variant="danger"
          loading={busy === "wipe"} onPress={wipeKeys} />
      </Card>
    </Screen>
  );
}
