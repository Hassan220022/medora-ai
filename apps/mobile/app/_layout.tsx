import React, { useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useFonts, Manrope_400Regular, Manrope_500Medium, Manrope_600SemiBold } from "@expo-google-fonts/manrope";
import { contentMaxWidth, radius, spacing, textStyles } from "@medora/design-system";
import { ThemeProvider, useTheme } from "../src/theme/ThemeProvider";
import { Badge, Banner, Button, Disclaimer, Skeleton } from "../src/ui/components";
import { Icon } from "../src/ui/icons";
import { initI18n } from "../src/i18n";
import { useApp } from "../src/features/hooks";
import { useAppStore } from "../src/state/store";
import * as keysModule from "../src/security/keys";

const keys: any = keysModule as any;

function LockGate({ children }: { children: React.ReactNode }) {
  const app = useApp();
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [biometric, setBiometric] = useState<boolean | null>(null);
  // Guest / patient / clinician / admin data live in separate native vaults
  // with separate keys (Team B architecture). Select the active vault whenever
  // the signed-in role/profile changes; the DB layer reopens the per-vault
  // SQLCipher database instead of reusing another vault's handle.
  useEffect(() => {
    try {
      if (app.role === "admin") {
        const suffix = app.profileId && /^[A-Za-z0-9-]{1,64}$/.test(app.profileId) ? `:${app.profileId}` : "";
        keys.setActiveVaultId?.(`admin${suffix}`);
      } else {
        keys.setActiveVaultId?.(keys.vaultIdForRole?.(app.role, app.profileId));
      }
    } catch { /* invalid id: stay on the previous vault rather than guessing */ }
  }, [app.role, app.profileId]);
  const vaultStatus = (() => { try { return keys.getVaultServiceStatus?.() ?? null; } catch { return null; } })();
  const demoFallback = vaultStatus?.mode === "non_production_fallback";
  useEffect(() => {
    if (!app.locked) return;
    let mounted = true;
    (async () => {
      try {
        const available = typeof keys.isBiometricAvailable === "function" ? await keys.isBiometricAvailable() : false;
        if (mounted) setBiometric(!!available);
      } catch { if (mounted) setBiometric(false); }
    })();
    return () => { mounted = false; };
  }, [app.locked]);

  if (!app.locked) return <>{children}</>;
  const unlock = async () => {
    setBusy(true); setError(null);
    try {
      const ok = typeof keys.unlockWithBiometrics === "function" ? await keys.unlockWithBiometrics() : false;
      if (ok) app.set({ locked: false });
      else setError(demoFallback
        ? "Unlock was not completed. This build has no encrypted vault, so only synthetic demo data is available here."
        : "Unlock was not completed. Your records stay encrypted and locked on this device.");
    } catch {
      setError("Biometric unlock failed. Try again, or use your device passcode when prompted.");
    } finally { setBusy(false); }
  };
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <View style={{
        flex: 1, justifyContent: "center",
        paddingHorizontal: spacing[300],
        paddingTop: Math.max(insets.top, spacing[300]),
        paddingBottom: Math.max(insets.bottom, spacing[300]),
      }}>
        <View style={{ width: "100%", maxWidth: contentMaxWidth, alignSelf: "center", gap: spacing[200] }}>
          <View style={{
            width: 56, height: 56, borderRadius: radius.full, backgroundColor: theme.accentSoft,
            alignItems: "center", justifyContent: "center",
          }}>
            <Icon name="lock" size={26} color={theme.accent} />
          </View>
          <Badge
            label={demoFallback ? "Non-production vault" : "Encrypted local vault"}
            tone={demoFallback ? "warning" : "accent"}
            icon="shield"
          />
          <Text accessibilityRole="header" style={{ ...textStyles.heading5, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>
            Medora is locked
          </Text>
          <Text style={{ ...textStyles.body3, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
            {demoFallback
              ? `${vaultStatus.label}. ${vaultStatus.message}`
              : biometric === false
                ? "Biometrics are not available on this device. Unlock with your device passcode to open your local vault."
                : "Unlock with biometrics or your device passcode to open your local vault. Records never leave this device in local-only mode."}
          </Text>
          {error ? <Banner tone="danger" body={error} /> : null}
          <Button label="Unlock Medora" icon="unlock" loading={busy} onPress={unlock} />
          <Disclaimer compact />
        </View>
      </View>
    </View>
  );
}

function RootNavigator() {
  const { theme, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <View style={{ flex: 1 }}>
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.background } }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="(onboarding)" />
          <Stack.Screen name="(patient)" />
          <Stack.Screen name="(doctor)" />
          <Stack.Screen name="(shared)" />
        </Stack>
      </View>
      <View style={{
        paddingHorizontal: spacing[200],
        paddingTop: spacing[75],
        paddingBottom: Math.max(insets.bottom, spacing[100]),
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: theme.border,
        backgroundColor: theme.background,
      }}>
        <View style={{ width: "100%", maxWidth: contentMaxWidth, alignSelf: "center" }}>
          <Disclaimer compact />
        </View>
      </View>
    </View>
  );
}

export default function RootLayout() {
  const queryClient = useMemo(() => new QueryClient({
    defaultOptions: { queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false } },
  }), []);
  const [fontsLoaded, fontError] = useFonts({ Manrope_400Regular, Manrope_500Medium, Manrope_600SemiBold });
  const [i18nReady, setI18nReady] = useState(false);
  useEffect(() => {
    let mounted = true;
    (async () => {
      try { await (useAppStore as any).getState?.().hydrate?.(); } catch { /* prefs are non-PHI; defaults apply */ }
      try { await initI18n(); } catch { /* English defaults in t() keep UI usable */ }
      if (mounted) setI18nReady(true);
    })();
    return () => { mounted = false; };
  }, []);
  // Never block the app on fonts: system font is the documented fallback.
  const ready = i18nReady && (fontsLoaded || !!fontError);
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          {ready ? (
            <LockGate><RootNavigator /></LockGate>
          ) : (
            <View
              style={{ flex: 1, padding: spacing[300], justifyContent: "center", alignItems: "center" }}
              accessibilityLabel="Loading Medora"
            >
              <View style={{ width: "100%", maxWidth: contentMaxWidth, gap: spacing[200] }}>
                <Skeleton height={36} width="60%" />
                <Skeleton height={20} />
                <Skeleton height={20} width="80%" />
              </View>
            </View>
          )}
        </ThemeProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

/** Expo Router error boundary: a render/native-bridge throw shows a
 * recoverable screen instead of killing the app on open. */
export function ErrorBoundary({ error, retry }: { error: Error; retry: () => void }) {
  const { theme } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: theme.background, padding: spacing[300], justifyContent: "center" }}>
      <View style={{ width: "100%", maxWidth: contentMaxWidth, alignSelf: "center", gap: spacing[200] }}>
        <View style={{
          width: 56, height: 56, borderRadius: radius.full, backgroundColor: theme.dangerSoft,
          alignItems: "center", justifyContent: "center",
        }}>
          <Icon name="alert-circle" size={26} color={theme.danger} />
        </View>
        <Badge label="Startup problem" tone="danger" icon="alert-circle" />
        <Text accessibilityRole="header" style={{ ...textStyles.heading5, color: theme.text, fontFamily: "Manrope_600SemiBold" }}>
          Medora hit a startup problem
        </Text>
        <Text style={{ ...textStyles.body3, color: theme.textMuted, fontFamily: "Manrope_400Regular" }}>
          {error?.message ?? "Unknown error"}
        </Text>
        <Button label="Try again" icon="refresh" onPress={retry} />
        <Disclaimer compact />
      </View>
    </View>
  );
}
