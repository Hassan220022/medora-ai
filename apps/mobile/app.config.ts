import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * Medora AI — Expo config (SDK 58 candidate, PRD_v2 §2/§3/§8).
 *
 * Variants (APP_VARIANT): development | preview | production (default).
 * Distinct bundle IDs + schemes so dev/preview/prod can coexist on a device
 * with isolated credentials and API origins (PRD §8).
 *
 * Backup exclusion: Android `allowBackup: false` is set here. Full exclusion
 * of the SQLCipher vault / encrypted file vault from iCloud + Android
 * Auto Backup / device-transfer additionally requires the native config
 * plugin owned by Team B (`plugins/`): NSURLIsExcludedFromBackupKey on vault
 * directories (iOS) and `dataExtractionRules` / `fullBackupContent` (Android).
 * That plugin is NOT in this partition — do not ship a store build until it
 * lands and is verified on a real device backup/restore cycle.
 */

type AppVariant = "development" | "preview" | "production";

const variant = (process.env.APP_VARIANT ?? "production") as AppVariant;

const VARIANTS: Record<
  AppVariant,
  { name: string; bundleId: string; scheme: string }
> = {
  development: {
    name: "Medora AI Dev",
    bundleId: "win.dingly.medora.dev",
    scheme: "medora-dev",
  },
  preview: {
    name: "Medora AI Preview",
    bundleId: "win.dingly.medora.preview",
    scheme: "medora-preview",
  },
  production: {
    name: "Medora AI",
    bundleId: "win.dingly.medora",
    scheme: "medora",
  },
};

const v = VARIANTS[variant] ?? VARIANTS.production;

const CAMERA_PERMISSION =
  "Medora AI uses the camera only when you choose to scan a medical document. Scans stay on this device unless you explicitly share them.";
const PHOTOS_PERMISSION =
  "Medora AI accesses only the photos you select, to import a medical document onto this device.";
const MICROPHONE_PERMISSION =
  "Medora AI uses the microphone only when you choose to record a voice note or dictate. Recordings stay on this device unless you explicitly share them.";
const FACE_ID_PERMISSION =
  "Medora AI uses Face ID to unlock your encrypted local health vault on this device.";

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: v.name,
  slug: "medora-ai",
  owner: "mikawi",
  scheme: v.scheme,
  version: "0.1.0",
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  icon: "./assets/icon.png",
  backgroundColor: "#FAFAF7",
  runtimeVersion: { policy: "appVersion" },
  // OTA updates stay off until signed, gated update infrastructure exists
  // (PRD §8: no bypass of store review or clinical validation).
  updates: { enabled: false },
  experiments: { typedRoutes: true },
  ios: {
    bundleIdentifier: v.bundleId,
    supportsTablet: true,
    config: { usesNonExemptEncryption: false },
    infoPlist: {
      NSCameraUsageDescription: CAMERA_PERMISSION,
      NSPhotoLibraryUsageDescription: PHOTOS_PERMISSION,
      NSMicrophoneUsageDescription: MICROPHONE_PERMISSION,
      NSFaceIDUsageDescription: FACE_ID_PERMISSION,
      // No arbitrary loads: the optional API is HTTPS-only.
      NSAppTransportSecurity: { NSAllowsArbitraryLoads: false },
    },
  },
  android: {
    package: v.bundleId,
    allowBackup: false,
    // Minimal permission set (PRD §3/§8). No location, contacts, SMS, or
    // broad storage access; document/photo import goes through system
    // pickers which need no storage permission.
    permissions: [
      "android.permission.CAMERA",
      "android.permission.RECORD_AUDIO",
      "android.permission.POST_NOTIFICATIONS",
      "android.permission.USE_BIOMETRIC",
    ],
    blockedPermissions: [
      "android.permission.ACCESS_FINE_LOCATION",
      "android.permission.ACCESS_COARSE_LOCATION",
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
      "android.permission.READ_MEDIA_IMAGES",
      "android.permission.READ_MEDIA_VIDEO",
      "android.permission.READ_CONTACTS",
      "android.permission.SEND_SMS",
      "android.permission.SYSTEM_ALERT_WINDOW",
    ],
    adaptiveIcon: { foregroundImage: "./assets/adaptive-icon.png", backgroundColor: "#0E6B5C" },
  },
  web: {
    favicon: "./assets/favicon.png",
    bundler: "metro",
    output: "static",
  },
  plugins: [
    "expo-router",
    "expo-dev-client",
    // SQLCipher encrypted local vault (PRD §2/§3). Verify SQLCipher is
    // actually linked in the dev build — not standard unencrypted SQLite.
    ["expo-sqlite", { useSQLCipher: true }],
    "expo-secure-store",
    [
      "expo-local-authentication",
      { faceIDPermission: FACE_ID_PERMISSION },
    ],
    [
      "expo-camera",
      {
        cameraPermission: CAMERA_PERMISSION,
        microphonePermission: MICROPHONE_PERMISSION,
        recordAudioAndroid: true,
      },
    ],
    [
      "expo-image-picker",
      { photosPermission: PHOTOS_PERMISSION, cameraPermission: CAMERA_PERMISSION },
    ],
    "expo-document-picker",
    // Local notifications only (offline-first, no push server): omits
      // aps-environment, which the dev provisioning profile lacks.
      ["expo-notifications", { enableRemoteNotifications: false }],
    "expo-localization",
    "expo-font",
    ["expo-splash-screen", { image: "./assets/splash.png", backgroundColor: "#FAFAF7" }],
    // Team B native requirements: backup exclusion, Data Protection,
    // LiteRT-LM SPM linkage, SQLCipher assertion (throws if unencrypted).
    // dataProtection "none" until App ID has Data Protection capability
      // + regenerated profile; MEDORA_IOS_DATA_PROTECTION=1 re-enables.
      [
        "./plugins/withMedoraNative",
        {
          dataProtection:
            process.env.MEDORA_IOS_DATA_PROTECTION === "1"
              ? "completeUntilFirstUserAuthentication"
              : "none",
        },
      ],
  ],
  extra: {
    appVariant: variant,
    // Optional backend (PRD §6). Empty/unset = local-only guest mode; the
    // API client then fails closed with ApiError code "offline".
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? "",
    // Set EXPO_PUBLIC_SUPPORT_EMAIL to a real monitored mailbox before release.
    supportEmail: process.env.EXPO_PUBLIC_SUPPORT_EMAIL ?? "",
    oidc: {
      issuer: process.env.EXPO_PUBLIC_OIDC_ISSUER ?? "",
      clientId: process.env.EXPO_PUBLIC_OIDC_CLIENT_ID ?? "",
      redirectUri: process.env.EXPO_PUBLIC_OIDC_REDIRECT_URI ?? "",
      scopes: process.env.EXPO_PUBLIC_OIDC_SCOPES ?? "",
    },
    eas: {
      // Placeholder: set EAS_PROJECT_ID after `eas init` (orchestrator).
      projectId: process.env.EAS_PROJECT_ID ?? "add63378-3b91-4b32-aae1-26e54db7a054",
    },
  },
});
