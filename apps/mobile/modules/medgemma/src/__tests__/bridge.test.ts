/**
 * Bridge behaviour with a fake native module. expo-modules-core is mocked
 * so the suite runs under plain Jest after install, without a device.
 */
import { MedgemmaEngine, type NativeMedgemmaModule } from "../MedgemmaModule";
import type { EngineEvent, InferenceRequest } from "../types";

// Hoisted above the imports by babel-plugin-jest-hoist; the factory is
// self-contained (closes over nothing), so the bridge still loads against
// this mock even though the import statements come first in source.
jest.mock("expo-modules-core", () => ({
  requireNativeModule: jest.fn(() => {
    throw new Error("native module not available in tests");
  }),
  EventEmitter: class {
    addListener(): { remove(): void } {
      return { remove: () => undefined };
    }
  },
}));

function makeHarness() {
  const handlers = new Map<string, (payload: unknown) => void>();
  const calls: string[] = [];
  const native: NativeMedgemmaModule = {
    probe: async () => ({
      platform: "ios",
      osVersion: "18.0",
      totalRamBytes: 12_000_000_000,
      freeStorageBytes: 20_000_000_000,
      gpuSupported: true,
      tpuSupported: false,
      thermalState: "nominal",
      certifiedProfile: "experimental",
      features: { text: true, vision: true, audio: true, toolCalling: true },
    }),
    install: async (modelId) => ({
      modelId,
      revision: "r1",
      bytes: 4_690_000_000,
      sha256: "a".repeat(64),
      installedAt: "2026-12-15T00:00:00.000Z",
      runtimeMinVersion: "0.20.1",
      policyVersion: "policy-v1",
    }),
    load: async () => {
      calls.push("load");
    },
    createSession: async () => "session-1",
    generate: async (request) => {
      calls.push(`generate:${request.requestId}`);
      return { requestId: request.requestId };
    },
    cancel: async (requestId) => {
      calls.push(`cancel:${requestId}`);
    },
    closeSession: async () => undefined,
    unload: async () => {
      calls.push("unload");
    },
    remove: async () => undefined,
  };
  const eventSource = {
    addListener: (name: string, listener: (payload: unknown) => void) => {
      handlers.set(name, listener);
      return { remove: () => handlers.delete(name) };
    },
  };
  const engine = new MedgemmaEngine(native, eventSource);
  const events: EngineEvent[] = [];
  engine.addEventListener((event) => events.push(event));
  const fire = (name: string, payload: unknown) => handlers.get(name)?.(payload);
  return { engine, events, fire, calls };
}

const baseRequest: InferenceRequest = {
  requestId: "123e4567-e89b-42d3-a456-426614174000",
  sessionId: "session-1",
  patientScope: "patient-a",
  policyId: "policy-v1",
  systemPrompt: "system",
  userPrompt: "hello",
  imagePaths: [],
  toolNames: [],
};

async function loadedEngine() {
  const harness = makeHarness();
  await harness.engine.load({
    modelId: "medgemma-2-e4b",
    backend: "gpu",
    contextTokens: 8192,
    maxOutputTokens: 1024,
    temperature: 0.2,
    thinkingEnabled: false,
  });
  await harness.engine.createSession("patient-a", "policy-v1");
  return harness;
}

describe("MedgemmaEngine bridge", () => {
  it("serializes generate calls until the terminal event", async () => {
    const { engine, fire, calls } = await loadedEngine();
    const second = { ...baseRequest, requestId: "123e4567-e89b-42d3-a456-426614174001" };
    await engine.generate(baseRequest);
    const pending = engine.generate(second);
    await Promise.resolve();
    expect(calls.filter((c) => c.startsWith("generate:"))).toHaveLength(1);
    fire("inferenceComplete", { requestId: baseRequest.requestId, finishReason: "stop" });
    await pending;
    expect(calls.filter((c) => c.startsWith("generate:"))).toHaveLength(2);
  });

  it("drops stale token/complete events for unknown requestIds", async () => {
    const { engine, events, fire } = await loadedEngine();
    await engine.generate(baseRequest);
    fire("tokenBatch", { requestId: "123e4567-e89b-42d3-a456-426614174099", text: "stale" });
    fire("tokenBatch", { requestId: baseRequest.requestId, text: "fresh" });
    fire("inferenceComplete", { requestId: baseRequest.requestId, finishReason: "stop" });
    fire("tokenBatch", { requestId: baseRequest.requestId, text: "after-complete" });
    const texts = events
      .filter((e) => e.type === "tokenBatch")
      .map((e) => (e.type === "tokenBatch" ? e.text : ""));
    expect(texts).toEqual(["fresh"]);
  });

  it("rejects cross-patient requests against a session", async () => {
    const { engine } = await loadedEngine();
    expect(() => engine.generate({ ...baseRequest, patientScope: "patient-b" })).toThrow(
      expect.objectContaining({ code: "invalid_input" }),
    );
  });

  it("cancels a queued request without calling native generate for it", async () => {
    const { engine, events, fire, calls } = await loadedEngine();
    const second = { ...baseRequest, requestId: "123e4567-e89b-42d3-a456-426614174002" };
    await engine.generate(baseRequest);
    const pending = engine.generate(second);
    await engine.cancel(second.requestId);
    fire("inferenceComplete", { requestId: baseRequest.requestId, finishReason: "stop" });
    await pending;
    expect(calls).not.toContain(`generate:${second.requestId}`);
    expect(events).toContainEqual({
      type: "inferenceComplete",
      requestId: second.requestId,
      finishReason: "cancelled",
    });
  });

  it("routes cancel of the active request to native code", async () => {
    const { engine, calls } = await loadedEngine();
    await engine.generate(baseRequest);
    await engine.cancel(baseRequest.requestId);
    expect(calls).toContain(`cancel:${baseRequest.requestId}`);
  });
});
