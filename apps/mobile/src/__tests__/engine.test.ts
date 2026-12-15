/**
 * Engine event handling tests with a mocked native `Medgemma` module.
 *
 * The mock speaks the ACTUAL native contract: one event name per type
 * (downloadProgress, engineState, tokenBatch, inferenceComplete,
 * inferenceError, thermalWarning, memoryWarning), payloads without a
 * `type` field. src/ai/engine.ts must route through Team B's bridge
 * (modules/medgemma), which normalises these into the contracts
 * EngineEvent union. There is no `onEngineEvent` event.
 */

import type { EngineEvent, InferenceRequest } from "@medora/contracts";
import { POLICY_VERSION } from "@medora/medical-policy";

const mockListeners = new Map<string, Set<(payload: unknown) => void>>();
let mockNativeAvailable = true;

function emitNative(name: string, payload: unknown): void {
  for (const listener of [...(mockListeners.get(name) ?? [])]) {
    listener(payload);
  }
}

const mockCapabilities = {
  platform: "ios",
  osVersion: "26.0",
  totalRamBytes: 12_000_000_000,
  freeStorageBytes: 20_000_000_000,
  gpuSupported: true,
  tpuSupported: false,
  thermalState: "nominal",
  certifiedProfile: "certified",
  features: { text: true, vision: false, audio: false, toolCalling: false },
};

const mockNative = {
  probe: jest.fn(async () => mockCapabilities),
  install: jest.fn(async (modelId: string) => ({
    modelId,
    revision: "r1",
    bytes: 4_690_000_000,
    sha256: "a".repeat(64),
    installedAt: "2026-12-15T00:00:00.000Z",
    runtimeMinVersion: "0.20.1",
    policyVersion: "1.1.0",
  })),
  load: jest.fn(async () => undefined),
  createSession: jest.fn(async () => "session-1"),
  generate: jest.fn(async (request: { requestId: string }) => ({
    requestId: request.requestId,
  })),
  cancel: jest.fn(async () => undefined),
  closeSession: jest.fn(async () => undefined),
  unload: jest.fn(async () => undefined),
  remove: jest.fn(async () => undefined),
  addListener: jest.fn(
    (name: string, listener: (payload: unknown) => void) => {
      if (!mockListeners.has(name)) mockListeners.set(name, new Set());
      mockListeners.get(name)!.add(listener);
      return {
        remove: () => {
          mockListeners.get(name)?.delete(listener);
        },
      };
    },
  ),
};

jest.mock("expo-modules-core", () => ({
  requireOptionalNativeModule: jest.fn((name: string) =>
    name === "Medgemma" && mockNativeAvailable ? mockNative : null,
  ),
  requireNativeModule: jest.fn(() => mockNative),
  EventEmitter: class {
    addListener(name: string, listener: (payload: unknown) => void) {
      return mockNative.addListener(name, listener);
    }
  },
}));

jest.mock("../security/keys", () => ({
  onAppLock: jest.fn(),
}));

// Required (not imported) so the mock factories above — which close over
// mockNative/mockListeners — are initialized before ../ai/engine loads
// its mocked expo-modules-core dependency.
const {
  EngineUnavailableError,
  ensureEngineLoaded,
  generateAndCollect,
  generateInSession,
  getEngine,
  isEngineAvailable,
  resetEngineCache,
  subscribeEngineEvents,
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- see comment above: mocks must initialize before engine loads
} = require("../ai/engine") as typeof import("../ai/engine");

const REQUEST_ID = "123e4567-e89b-42d3-a456-426614174000";

function request(overrides: Partial<InferenceRequest> = {}): InferenceRequest {
  return {
    requestId: REQUEST_ID,
    sessionId: "session-1",
    patientScope: "patient-1",
    policyId: POLICY_VERSION,
    systemPrompt: "system",
    userPrompt: "Explain this result.",
    imagePaths: [],
    toolNames: [],
    ...overrides,
  };
}

beforeEach(() => {
  mockNativeAvailable = true;
  mockListeners.clear();
  jest.clearAllMocks();
  mockNative.probe.mockResolvedValue(mockCapabilities as never);
  mockNative.createSession.mockResolvedValue("session-1");
  mockNative.generate.mockImplementation(
    async (req: { requestId: string }) => ({ requestId: req.requestId }),
  );
  resetEngineCache();
});

afterEach(() => {
  resetEngineCache();
});

describe("engine availability", () => {
  it("resolves the Medgemma bridge when the native module exists", () => {
    expect(isEngineAvailable()).toBe(true);
    const engine = getEngine();
    expect(engine).not.toBeNull();
    for (const method of [
      "probe",
      "install",
      "load",
      "createSession",
      "generate",
      "cancel",
      "closeSession",
      "unload",
      "remove",
    ] as const) {
      expect(typeof engine?.[method]).toBe("function");
    }
    // The bridge subscribed to the per-type native event names.
    expect([...mockListeners.keys()].sort()).toEqual([
      "downloadProgress",
      "engineState",
      "inferenceComplete",
      "inferenceError",
      "memoryWarning",
      "thermalWarning",
      "tokenBatch",
    ]);
  });

  it("is honestly unavailable when the native module is absent", async () => {
    mockNativeAvailable = false;
    resetEngineCache();
    expect(isEngineAvailable()).toBe(false);
    expect(getEngine()).toBeNull();
    const events: EngineEvent[] = [];
    const unsubscribe = subscribeEngineEvents((event) => events.push(event));
    unsubscribe();
    expect(events).toEqual([]);
    await expect(
      generateInSession({
        requestId: REQUEST_ID,
        patientScope: "patient-1",
        systemPrompt: "system",
        userPrompt: "Explain this result.",
        imagePaths: [],
        toolNames: [],
      }),
    ).rejects.toBeInstanceOf(EngineUnavailableError);
    await expect(ensureEngineLoaded("medgemma-2-e4b")).resolves.toBe(false);
  });
});

describe("subscribeEngineEvents", () => {
  it("delivers downloadProgress, engineState and thermalWarning with exact shapes", () => {
    const events: EngineEvent[] = [];
    const unsubscribe = subscribeEngineEvents((event) => events.push(event));

    // Native payloads carry no `type` field; the bridge adds it.
    emitNative("downloadProgress", {
      modelId: "medgemma-2-e4b",
      receivedBytes: 1_000,
      totalBytes: 4_000,
    });
    emitNative("engineState", { state: "downloading" });
    emitNative("thermalWarning", { state: "fair" });

    expect(events).toEqual([
      {
        type: "downloadProgress",
        modelId: "medgemma-2-e4b",
        receivedBytes: 1_000,
        totalBytes: 4_000,
      },
      { type: "engineState", state: "downloading" },
      { type: "thermalWarning", state: "fair" },
    ]);

    unsubscribe();
    emitNative("thermalWarning", { state: "serious" });
    expect(events).toHaveLength(3);
  });
});

describe("generateAndCollect", () => {
  it("streams tokenBatch events, drops stale requestIds, resolves on inferenceComplete", async () => {
    mockNative.generate.mockImplementation(
      async (req: { requestId: string }) => {
        emitNative("tokenBatch", {
          requestId: "123e4567-e89b-42d3-a456-426614174999",
          text: "STALE",
        });
        emitNative("tokenBatch", { requestId: req.requestId, text: "<think>hidden</think>Hello " });
        emitNative("tokenBatch", { requestId: req.requestId, text: "world" });
        emitNative("inferenceComplete", {
          requestId: req.requestId,
          finishReason: "stop",
        });
        return { requestId: req.requestId };
      },
    );

    const text = await generateInSession({
      requestId: REQUEST_ID,
      patientScope: "patient-1",
      systemPrompt: "system",
      userPrompt: "Explain this result.",
      imagePaths: [],
      toolNames: [],
    });

    expect(text).toBe("Hello world");
    expect(mockNative.createSession).toHaveBeenCalledWith("patient-1", POLICY_VERSION);
    expect(mockNative.closeSession).toHaveBeenCalledWith("session-1");
  });

  it("rejects with the typed code on inferenceError and never forwards the native message", async () => {
    mockNative.generate.mockImplementation(
      async (req: { requestId: string }) => {
        emitNative("inferenceError", {
          requestId: req.requestId,
          code: "thermal_limit",
          message: "/private/sandbox/path with patient detail",
        });
        return { requestId: req.requestId };
      },
    );
    await getEngine()?.createSession("patient-1", POLICY_VERSION);

    await expect(generateAndCollect(request())).rejects.toMatchObject({
      code: "thermal_limit",
    });
    await expect(
      (async () => {
        mockNative.generate.mockImplementation(
          async (req: { requestId: string }) => {
            emitNative("inferenceError", {
              requestId: req.requestId,
              code: "runtime_failure",
              message: "/private/sandbox/path",
            });
            return { requestId: req.requestId };
          },
        );
        await getEngine()?.createSession("patient-1", POLICY_VERSION);
        return generateAndCollect(
          request({ requestId: "123e4567-e89b-42d3-a456-426614174001" }),
        );
      })(),
    ).rejects.not.toThrow(/private/);
  });

  it("preserves the bridge error code when generate() itself rejects", async () => {
    mockNative.generate.mockRejectedValue(
      Object.assign(new Error("license_not_accepted: detail"), {
        code: "license_not_accepted",
      }),
    );
    await getEngine()?.createSession("patient-1", POLICY_VERSION);

    await expect(generateAndCollect(request())).rejects.toMatchObject({
      code: "license_not_accepted",
    });
  });

  it("normalises the bridge's synchronous validation throw to a typed rejection", async () => {
    // No session was created: the bridge throws invalid_input synchronously.
    await expect(generateAndCollect(request())).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(mockNative.generate).not.toHaveBeenCalled();
  });

  it("cancels and rejects with thermal_limit on a serious thermalWarning", async () => {
    mockNative.generate.mockImplementation(
      () => new Promise<{ requestId: string }>(() => undefined), // never completes
    );
    await getEngine()?.createSession("patient-1", POLICY_VERSION);

    const pending = generateAndCollect(request());
    const assertion = expect(pending).rejects.toMatchObject({
      code: "thermal_limit",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    emitNative("thermalWarning", { state: "fair" }); // ignored
    emitNative("thermalWarning", { state: "serious" });
    await assertion;
    expect(mockNative.cancel).toHaveBeenCalledWith(REQUEST_ID);
  });

  it("cancels, rejects with memory_pressure and unloads on memoryWarning", async () => {
    mockNative.generate.mockImplementation(
      () => new Promise<{ requestId: string }>(() => undefined),
    );
    await getEngine()?.createSession("patient-1", POLICY_VERSION);

    const events: EngineEvent[] = [];
    subscribeEngineEvents((event) => events.push(event));
    const pending = generateAndCollect(request());
    const assertion = expect(pending).rejects.toMatchObject({
      code: "memory_pressure",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    emitNative("memoryWarning", {});
    await assertion;
    expect(events).toContainEqual({ type: "memoryWarning" });
    expect(mockNative.cancel).toHaveBeenCalledWith(REQUEST_ID);
    // Global handler releases sessions and unloads the model.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockNative.unload).toHaveBeenCalled();
  });

  it("times out, cancels, and rejects with runtime_failure", async () => {
    mockNative.generate.mockImplementation(
      () => new Promise<{ requestId: string }>(() => undefined),
    );
    await getEngine()?.createSession("patient-1", POLICY_VERSION);

    await expect(
      generateAndCollect(request(), { timeoutMs: 20 }),
    ).rejects.toMatchObject({ code: "runtime_failure" });
    expect(mockNative.cancel).toHaveBeenCalledWith(REQUEST_ID);
  });
});

describe("ensureEngineLoaded", () => {
  it("loads with a full EngineConfig, 4096 context on experimental profiles", async () => {
    mockNative.probe.mockResolvedValue({
      ...mockCapabilities,
      certifiedProfile: "experimental",
    } as never);

    await expect(ensureEngineLoaded("medgemma-2-e4b")).resolves.toBe(true);
    expect(mockNative.load).toHaveBeenCalledWith({
      modelId: "medgemma-2-e4b",
      backend: "gpu",
      contextTokens: 4096,
      maxOutputTokens: 1024,
      temperature: 0.2,
      thinkingEnabled: false,
    });

    // Already loaded: no second native load.
    await expect(ensureEngineLoaded("medgemma-2-e4b")).resolves.toBe(true);
    expect(mockNative.load).toHaveBeenCalledTimes(1);
  });

  it("does not load on an unsupported profile", async () => {
    mockNative.probe.mockResolvedValue({
      ...mockCapabilities,
      certifiedProfile: "unsupported",
    } as never);

    await expect(ensureEngineLoaded("medgemma-2-e4b")).resolves.toBe(false);
    expect(mockNative.load).not.toHaveBeenCalled();
  });
});
