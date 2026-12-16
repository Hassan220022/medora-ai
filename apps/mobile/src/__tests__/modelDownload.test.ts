/**
 * Unit tests for the app-layer model download adapter
 * (`src/ai/modelDownload.ts`) against a mocked native `MedoraModelDownload`
 * module that speaks the real bridge contract.
 *
 * These prove honest fail-closed behavior and adapter wiring only; they say
 * nothing about real-device downloads, Ed25519 verification, or MedGemma
 * runtime performance.
 */

const HEX = "a".repeat(64);
const SIGNATURE = Buffer.alloc(64, 7).toString("base64");

function validManifest(overrides: Record<string, unknown> = {}) {
  return {
    modelId: "medgemma-1.5-4b-it",
    revision: "2026-12-01",
    runtimeMinVersion: "0.20.1",
    downloadBytes: 300,
    sha256: HEX,
    chunks: [
      { index: 0, bytes: 100, sha256: "b".repeat(64), url: "https://cdn.example.com/m/chunk-0" },
      { index: 1, bytes: 200, sha256: "c".repeat(64), url: "https://cdn.example.com/m/chunk-1" },
    ],
    licenseNotice: "HAI-DEF terms apply.",
    policyVersion: "2026.12.1",
    supportedFeatures: ["text", "vision"],
    signedAt: new Date(Date.now() - 60_000).toISOString(),
    signature: SIGNATURE,
    revoked: false,
    ...overrides,
  };
}

const mockInstalledRecord = {
  modelId: "medgemma-1.5-4b-it",
  revision: "2026-12-01",
  bytes: 300,
  sha256: HEX,
  installedAt: "2026-12-15T00:00:00.000Z",
  runtimeMinVersion: "0.20.1",
  policyVersion: "2026.12.1",
  state: "active" as const,
  relativePath: "models/medgemma-1.5-4b-it/2026-12-01/model.bin",
};

const mockListeners = new Map<string, Set<(payload: unknown) => void>>();
let mockNativeAvailable = true;

function emitNative(name: string, payload: unknown): void {
  for (const listener of [...(mockListeners.get(name) ?? [])]) {
    listener(payload);
  }
}

const mockNative = {
  getReleaseKeyStatus: jest.fn(
    async (): Promise<{ isPlaceholder: boolean; fingerprintSha256: string | null }> => ({
      isPlaceholder: false,
      fingerprintSha256: "ab".repeat(32),
    }),
  ),
  getFreeStorageBytes: jest.fn(async () => 10_000_000_000),
  verifyManifestSignature: jest.fn(async () => true),
  startDownload: jest.fn(
    async (
      _manifestJson: string,
      _canonicalPayload: string,
      _optionsJson: string,
    ) => mockInstalledRecord,
  ),
  pauseDownload: jest.fn(async () => undefined),
  resumeDownload: jest.fn(
    async (_modelId: string, _optionsJson: string) => mockInstalledRecord,
  ),
  cancelDownload: jest.fn(async () => undefined),
  discardDownload: jest.fn(async () => undefined),
  removeModel: jest.fn(async () => undefined),
  getInstalledModel: jest.fn(async () => null),
  listInstalledModels: jest.fn(async () => [mockInstalledRecord]),
  rollback: jest.fn(async () => mockInstalledRecord),
  applyRevocation: jest.fn(async () => null),
  getDownloadState: jest.fn(async (modelId: string) => ({ status: "idle", modelId })),
  addListener: jest.fn((name: string, listener: (payload: unknown) => void) => {
    if (!mockListeners.has(name)) mockListeners.set(name, new Set());
    mockListeners.get(name)!.add(listener);
    return {
      remove: () => {
        mockListeners.get(name)?.delete(listener);
      },
    };
  }),
};

jest.mock("expo-modules-core", () => ({
  requireOptionalNativeModule: jest.fn((name: string) =>
    name === "MedoraModelDownload" && mockNativeAvailable ? mockNative : null,
  ),
  requireNativeModule: jest.fn(() => {
    throw new Error("Native module unavailable in unit tests");
  }),
}));

const mockRepoUpsert = jest.fn(async () => undefined);
const mockRepoDelete = jest.fn(async () => undefined);
jest.mock("../db/repositories", () => ({
  repositories: {
    upsertModelInstallation: mockRepoUpsert,
    deleteModelInstallation: mockRepoDelete,
  },
}));

const mockEngineInstall = jest.fn(async (modelId: string) => ({
  modelId,
  revision: "2026-12-01",
}));
const mockEngineRemove = jest.fn(async () => undefined);
const mockEngineModule = {
  getEngine: jest.fn(() => ({
    install: mockEngineInstall,
    remove: mockEngineRemove,
  })),
};
jest.mock("../ai/engine", () => mockEngineModule);

const originalFetch = globalThis.fetch;

// Required (not imported) so the hoisted mocks above initialize first.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- mocks must initialize before the adapter loads
const adapter = require("../ai/modelDownload") as typeof import("../ai/modelDownload");
const {
  isModelDownloaderAvailable,
  getDownloaderDiagnostics,
  fetchManifestFromUrl,
  downloadAndInstallModel,
  pauseModelDownload,
  resumeModelDownload,
  cancelModelDownload,
  removeDownloadedModel,
  getModelDownloadState,
  listDownloadedModels,
  ModelDownloadAdapterError,
} = adapter;

beforeEach(() => {
  jest.clearAllMocks();
  mockNativeAvailable = true;
  mockListeners.clear();
  mockNative.getReleaseKeyStatus.mockResolvedValue({
    isPlaceholder: false,
    fingerprintSha256: "ab".repeat(32),
  });
  mockNative.getFreeStorageBytes.mockResolvedValue(10_000_000_000);
  mockNative.verifyManifestSignature.mockResolvedValue(true);
  mockNative.getInstalledModel.mockResolvedValue(null);
  mockNative.getDownloadState.mockImplementation(async (modelId: string) => ({
    status: "idle",
    modelId,
  }));
  mockNative.startDownload.mockResolvedValue(mockInstalledRecord);
  mockNative.resumeDownload.mockResolvedValue(mockInstalledRecord);
});

afterAll(() => {
  globalThis.fetch = originalFetch;
});

describe("isModelDownloaderAvailable", () => {
  it("is false when the native module is absent (Expo Go / web / unit tests)", () => {
    mockNativeAvailable = false;
    expect(isModelDownloaderAvailable()).toBe(false);
  });

  it("is true when MedoraModelDownload exposes the bridge methods", () => {
    mockNativeAvailable = true;
    expect(isModelDownloaderAvailable()).toBe(true);
  });
});

describe("getDownloaderDiagnostics", () => {
  it("reports the absent downloader honestly and never throws", async () => {
    mockNativeAvailable = false;
    const diag = await getDownloaderDiagnostics();
    expect(diag.nativeDownloaderAvailable).toBe(false);
    expect(diag.releaseKeyConfigured).toBe(false);
    expect(diag.releaseKeyFingerprint).toBeNull();
    expect(diag.freeStorageBytes).toBeNull();
    expect(diag.reason).toMatch(/MedoraModelDownload/);
    expect(diag.apiBaseUrlConfigured).toBe(false);
  });

  it("flags the REPLACE_BEFORE_RELEASE placeholder key as a blocker", async () => {
    mockNative.getReleaseKeyStatus.mockResolvedValueOnce({
      isPlaceholder: true,
      fingerprintSha256: null,
    });
    const diag = await getDownloaderDiagnostics();
    expect(diag.nativeDownloaderAvailable).toBe(true);
    expect(diag.releaseKeyConfigured).toBe(false);
    expect(diag.releaseKeyFingerprint).toBeNull();
    expect(diag.reason).toMatch(/REPLACE_BEFORE_RELEASE/);
  });

  it("reports a configured release key fingerprint and free storage", async () => {
    const diag = await getDownloaderDiagnostics();
    expect(diag.nativeDownloaderAvailable).toBe(true);
    expect(diag.releaseKeyConfigured).toBe(true);
    expect(diag.releaseKeyFingerprint).toBe("ab".repeat(32));
    expect(diag.freeStorageBytes).toBe(10_000_000_000);
    expect(diag.reason).toBeNull();
  });
});

describe("fetchManifestFromUrl", () => {
  function mockFetchJson(body: unknown, ok = true, status = 200) {
    const mockFetch = jest.fn(async () => ({
      ok,
      status,
      json: async () => body,
    }));
    globalThis.fetch = mockFetch as unknown as typeof fetch;
    return mockFetch;
  }

  it("fetches and structurally validates a manifest over HTTPS", async () => {
    const body = validManifest();
    const mockFetch = mockFetchJson(body);
    const manifest = await fetchManifestFromUrl("https://cdn.example.com/manifest.json");
    expect(mockFetch).toHaveBeenCalledWith(
      "https://cdn.example.com/manifest.json",
      expect.objectContaining({ method: "GET" }),
    );
    expect(manifest.modelId).toBe("medgemma-1.5-4b-it");
    expect(manifest.chunks.map((c) => c.index)).toEqual([0, 1]);
  });

  it("unwraps a { manifest } envelope", async () => {
    mockFetchJson({ manifest: validManifest() });
    const manifest = await fetchManifestFromUrl("https://cdn.example.com/manifest.json");
    expect(manifest.modelId).toBe("medgemma-1.5-4b-it");
  });

  it("rejects non-HTTPS URLs (except localhost in dev) and credentialed URLs", async () => {
    await expect(
      fetchManifestFromUrl("http://cdn.example.com/manifest.json"),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      fetchManifestFromUrl("https://user:pass@cdn.example.com/manifest.json"),
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(fetchManifestFromUrl("ftp://cdn.example.com/manifest.json")).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(fetchManifestFromUrl("")).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("allows plain HTTP on localhost in development builds", async () => {
    const mockFetch = mockFetchJson(validManifest());
    const manifest = await fetchManifestFromUrl("http://localhost:8787/manifest.json");
    expect(mockFetch).toHaveBeenCalled();
    expect(manifest.modelId).toBe("medgemma-1.5-4b-it");
  });

  it("rejects invalid manifests from the URL", async () => {
    mockFetchJson({ modelId: "bad", chunks: [] });
    await expect(
      fetchManifestFromUrl("https://cdn.example.com/manifest.json"),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("rejects HTTP error responses", async () => {
    mockFetchJson({}, false, 404);
    await expect(
      fetchManifestFromUrl("https://cdn.example.com/manifest.json"),
    ).rejects.toThrow(/HTTP 404/);
  });
});

describe("downloadAndInstallModel fail-closed behavior", () => {
  it("fails closed when the native downloader is absent — no fake success", async () => {
    mockNativeAvailable = false;
    await expect(
      downloadAndInstallModel({
        manifest: validManifest(),
        wifiOnly: true,
        licenseAccepted: true,
      }),
    ).rejects.toMatchObject({ code: "runtime_failure" });
    expect(mockNative.startDownload).not.toHaveBeenCalled();
    expect(mockRepoUpsert).not.toHaveBeenCalled();
    expect(mockEngineInstall).not.toHaveBeenCalled();
  });

  it("fails closed while the release key is the REPLACE_BEFORE_RELEASE placeholder", async () => {
    mockNative.getReleaseKeyStatus.mockResolvedValueOnce({
      isPlaceholder: true,
      fingerprintSha256: null,
    });
    await expect(
      downloadAndInstallModel({
        manifest: validManifest(),
        wifiOnly: true,
        licenseAccepted: true,
      }),
    ).rejects.toMatchObject({ code: "integrity_failure" });
    expect(mockNative.startDownload).not.toHaveBeenCalled();
  });

  it("refuses to download without license acceptance", async () => {
    await expect(
      downloadAndInstallModel({
        manifest: validManifest(),
        wifiOnly: true,
        licenseAccepted: false,
      }),
    ).rejects.toMatchObject({ code: "license_not_accepted" });
    expect(mockNative.startDownload).not.toHaveBeenCalled();
  });

  it("refuses structurally invalid and revoked manifests", async () => {
    await expect(
      downloadAndInstallModel({
        manifest: validManifest({ downloadBytes: 999 }),
        wifiOnly: true,
        licenseAccepted: true,
      }),
    ).rejects.toBeInstanceOf(ModelDownloadAdapterError);
    expect(mockNative.startDownload).not.toHaveBeenCalled();

    await expect(
      downloadAndInstallModel({
        manifest: validManifest({ revoked: true }),
        wifiOnly: true,
        licenseAccepted: true,
      }),
    ).rejects.toMatchObject({ code: "offline_asset_unavailable" });
    expect(mockNative.startDownload).not.toHaveBeenCalled();
  });
});

describe("downloadAndInstallModel success path", () => {
  it("streams progress, runs native startDownload, verifies in Medgemma, persists metadata, and unsubscribes", async () => {
    mockNative.startDownload.mockImplementationOnce(async () => {
      emitNative("downloadProgress", {
        type: "downloadProgress",
        modelId: "medgemma-1.5-4b-it",
        receivedBytes: 120,
        totalBytes: 300,
      });
      emitNative("downloadProgress", {
        type: "downloadProgress",
        modelId: "different-model",
        receivedBytes: 1,
        totalBytes: 1,
      });
      emitNative("downloadProgress", {
        type: "downloadProgress",
        modelId: "medgemma-1.5-4b-it",
        receivedBytes: 300,
        totalBytes: 300,
      });
      return mockInstalledRecord;
    });

    const progress: { receivedBytes: number; totalBytes: number }[] = [];
    const outcome = await downloadAndInstallModel({
      manifest: validManifest(),
      wifiOnly: true,
      licenseAccepted: true,
      onProgress: (p) => progress.push({ receivedBytes: p.receivedBytes, totalBytes: p.totalBytes }),
    });

    expect(outcome.installed).toEqual(mockInstalledRecord);
    expect(outcome.engineVerified).toBe(true);
    expect(outcome.metadataPersisted).toBe(true);
    expect(progress).toEqual([
      { receivedBytes: 120, totalBytes: 300 },
      { receivedBytes: 300, totalBytes: 300 },
    ]);
    expect(mockNative.startDownload).toHaveBeenCalledTimes(1);
    const optionsJson = mockNative.startDownload.mock.calls[0][2];
    expect(JSON.parse(optionsJson)).toEqual({
      requireWifi: true,
      allowMetered: false,
      userConsented: true,
      licenseAccepted: true,
    });
    expect(mockEngineInstall).toHaveBeenCalledWith("medgemma-1.5-4b-it");
    expect(mockRepoUpsert).toHaveBeenCalledWith({
      modelId: "medgemma-1.5-4b-it",
      revision: "2026-12-01",
      bytes: 300,
      sha256: HEX,
      installedAt: "2026-12-15T00:00:00.000Z",
      state: "ready",
    });
    // Listener removed in finally.
    expect(mockListeners.get("downloadProgress")?.size ?? 0).toBe(0);
  });
});

describe("lifecycle wrappers", () => {
  it("delegates pause, cancel, state and list to the native bridge", async () => {
    await pauseModelDownload("medgemma-1.5-4b-it");
    expect(mockNative.pauseDownload).toHaveBeenCalledWith("medgemma-1.5-4b-it");

    await cancelModelDownload("medgemma-1.5-4b-it");
    expect(mockNative.cancelDownload).toHaveBeenCalledWith("medgemma-1.5-4b-it");

    const state = await getModelDownloadState("medgemma-1.5-4b-it");
    expect(state).toEqual({ status: "idle", modelId: "medgemma-1.5-4b-it" });

    const installed = await listDownloadedModels();
    expect(installed).toEqual([mockInstalledRecord]);
  });

  it("resumeModelDownload streams progress and finalizes the installation", async () => {
    mockNative.resumeDownload.mockImplementationOnce(async () => {
      emitNative("downloadProgress", {
        type: "downloadProgress",
        modelId: "medgemma-1.5-4b-it",
        receivedBytes: 300,
        totalBytes: 300,
      });
      return mockInstalledRecord;
    });
    const progress: number[] = [];
    const outcome = await resumeModelDownload("medgemma-1.5-4b-it", {
      wifiOnly: false,
      onProgress: (p) => progress.push(p.receivedBytes),
    });
    expect(progress).toEqual([300]);
    expect(outcome.engineVerified).toBe(true);
    expect(mockNative.resumeDownload).toHaveBeenCalledWith(
      "medgemma-1.5-4b-it",
      JSON.stringify({ requireWifi: false, allowMetered: true }),
    );
    expect(mockListeners.get("downloadProgress")?.size ?? 0).toBe(0);
  });

  it("removeDownloadedModel removes native weights, engine copies, and metadata", async () => {
    await removeDownloadedModel("medgemma-1.5-4b-it");
    expect(mockNative.removeModel).toHaveBeenCalledWith("medgemma-1.5-4b-it");
    expect(mockEngineRemove).toHaveBeenCalledWith("medgemma-1.5-4b-it");
    expect(mockRepoDelete).toHaveBeenCalledWith("medgemma-1.5-4b-it");
  });

  it("lifecycle wrappers fail closed when the downloader is absent", async () => {
    mockNativeAvailable = false;
    await expect(pauseModelDownload("medgemma-1.5-4b-it")).rejects.toMatchObject({
      code: "runtime_failure",
    });
  });
});
