/**
 * Jest setup: in-memory mocks for Expo native modules so pure-logic tests
 * can import services without a device. These mocks prove nothing about
 * real-device behavior.
 */

(globalThis as Record<string, unknown>).__DEV__ = true;

jest.mock("expo-modules-core", () => ({
  // Native modules are absent in unit tests: bridges must take their
  // honest unavailable/fallback paths, never fake native behavior.
  requireOptionalNativeModule: jest.fn(() => null),
  requireNativeModule: jest.fn(() => {
    throw new Error("Native module unavailable in unit tests");
  }),
}));

jest.mock("expo-secure-store", () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    isAvailableAsync: jest.fn(async () => true),
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      store.delete(key);
    }),
  };
});

jest.mock("expo-localization", () => ({
  getLocales: jest.fn(() => [
    { languageCode: "en", languageTag: "en-US", textDirection: "ltr" },
  ]),
  getCalendars: jest.fn(() => []),
}));

jest.mock("expo-constants", () => ({
  __esModule: true,
  default: {
    expoConfig: { scheme: "medora", extra: { apiUrl: "", oidc: {} } },
    executionEnvironment: "storeClient",
  },
}));

jest.mock("expo-network", () => ({
  getNetworkStateAsync: jest.fn(async () => ({
    isConnected: true,
    isInternetReachable: true,
    type: "WIFI",
  })),
  NetworkStateType: { WIFI: "WIFI", NONE: "NONE", UNKNOWN: "UNKNOWN" },
}));

jest.mock("expo-crypto", () => {
  let counter = 0;
  return {
    randomUUID: jest.fn(
      () =>
        `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
    ),
    getRandomBytes: jest.fn((n: number) => new Uint8Array(n)),
    digestStringAsync: jest.fn(async () => "0".repeat(64)),
    CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  };
});

jest.mock("expo-auth-session", () => ({
  makeRedirectUri: jest.fn(
    (opts?: { scheme?: string; path?: string }) =>
      `${opts?.scheme ?? "medora"}://${opts?.path ?? "auth/callback"}`,
  ),
  AuthRequest: jest.fn().mockImplementation(() => ({
    codeVerifier: "test-code-verifier",
    promptAsync: jest.fn(async () => ({ type: "cancel" })),
  })),
  ResponseType: { Code: "code" },
}));

jest.mock("expo-web-browser", () => ({
  maybeCompleteAuthSession: jest.fn(() => ({ type: "success" })),
  openBrowserAsync: jest.fn(async () => ({ type: "cancel" })),
}));

jest.mock("expo-sqlite", () => ({
  openDatabaseAsync: jest.fn(async () => {
    throw new Error("SQLite unavailable in unit tests");
  }),
  deleteDatabaseAsync: jest.fn(async () => undefined),
}));

jest.mock("expo-file-system", () => ({
  documentDirectory: "file:///mock-documents/",
  cacheDirectory: "file:///mock-cache/",
  getInfoAsync: jest.fn(async () => ({ exists: false })),
  makeDirectoryAsync: jest.fn(async () => undefined),
  copyAsync: jest.fn(async () => undefined),
  deleteAsync: jest.fn(async () => undefined),
  readAsStringAsync: jest.fn(async () => ""),
  writeAsStringAsync: jest.fn(async () => undefined),
  EncodingType: { UTF8: "utf8", Base64: "base64" },
}));

jest.mock("expo-local-authentication", () => ({
  hasHardwareAsync: jest.fn(async () => false),
  isEnrolledAsync: jest.fn(async () => false),
  authenticateAsync: jest.fn(async () => ({ success: false })),
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2 },
}));

jest.mock("expo-device", () => ({
  isDevice: false,
  osName: "jest",
  osVersion: "0",
  totalMemory: 0,
}));

jest.mock("expo-battery", () => ({
  getBatteryLevelAsync: jest.fn(async () => 1),
  getBatteryStateAsync: jest.fn(async () => 2),
}));

jest.mock("expo-camera", () => ({
  CameraView: () => null,
  useCameraPermissions: jest.fn(() => [null, jest.fn()]),
}));

jest.mock("expo-document-picker", () => ({
  getDocumentAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
}));

jest.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
  launchCameraAsync: jest.fn(async () => ({ canceled: true, assets: [] })),
  requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: false })),
  requestCameraPermissionsAsync: jest.fn(async () => ({ granted: false })),
}));

jest.mock("expo-image-manipulator", () => ({
  manipulateAsync: jest.fn(async () => ({ uri: "", width: 0, height: 0 })),
  SaveFormat: { JPEG: "jpeg", PNG: "png" },
}));

jest.mock("expo-notifications", () => ({
  getPermissionsAsync: jest.fn(async () => ({ granted: false })),
  requestPermissionsAsync: jest.fn(async () => ({ granted: false })),
  scheduleNotificationAsync: jest.fn(async () => "mock-id"),
  setNotificationHandler: jest.fn(),
}));

jest.mock("expo-print", () => ({
  printToFileAsync: jest.fn(async () => ({ uri: "file:///mock.pdf" })),
}));

jest.mock("expo-sharing", () => ({
  isAvailableAsync: jest.fn(async () => false),
  shareAsync: jest.fn(async () => undefined),
}));

jest.mock("expo-speech", () => ({
  speak: jest.fn(),
  stop: jest.fn(async () => undefined),
}));

jest.mock("expo-audio", () => ({
  useAudioRecorder: jest.fn(() => ({})),
  AudioModule: { requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: false })) },
}));

jest.mock("expo-linking", () => ({
  createURL: jest.fn((path: string) => `medora://${path}`),
  parse: jest.fn(() => ({ path: null, queryParams: {} })),
}));

// Liquid Glass is an iOS 26 native view; unit tests take the frosted fallback
// path (isLiquidGlassAvailable() === false), exactly like web/Android/old iOS.
jest.mock("expo-glass-effect", () => ({
  GlassView: () => null,
  GlassContainer: () => null,
  isLiquidGlassAvailable: jest.fn(() => false),
  isGlassEffectAPIAvailable: jest.fn(() => false),
}));

jest.mock("expo-router/native-tabs", () => {
  const NativeTabTrigger = () => null;
  const NativeTabs = () => null;
  (NativeTabs as unknown as { Trigger: unknown }).Trigger = NativeTabTrigger;
  return { NativeTabs, NativeTabTrigger };
});

// SF Symbols are a native iOS view; in Jest SymbolView returns its SVG
// fallback so pure-logic suites see the same glyph path as web/Android.
jest.mock("expo-symbols", () => ({
  SymbolView: ({ fallback }: { fallback?: unknown }) => fallback ?? null,
}));

// Taptic Engine is native-only; unit tests assert the no-op safe wrapper.
jest.mock("expo-haptics", () => ({
  selectionAsync: jest.fn(async () => undefined),
  impactAsync: jest.fn(async () => undefined),
  notificationAsync: jest.fn(async () => undefined),
  ImpactFeedbackStyle: { Light: "light", Medium: "medium", Heavy: "heavy", Soft: "soft", Rigid: "rigid" },
  NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" },
}));
