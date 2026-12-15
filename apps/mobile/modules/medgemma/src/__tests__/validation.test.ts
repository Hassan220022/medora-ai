import { EngineError } from "../errors";
import type { EngineConfig, InferenceRequest } from "../types";
import { validateEngineConfig, validateInferenceRequest } from "../validation";

const config: EngineConfig = {
  modelId: "medgemma-2-e4b",
  backend: "gpu",
  contextTokens: 8192,
  maxOutputTokens: 1024,
  temperature: 0.2,
  thinkingEnabled: false,
};

const request: InferenceRequest = {
  requestId: "123e4567-e89b-42d3-a456-426614174000",
  sessionId: "session-1",
  patientScope: "patient-a",
  policyId: "policy-v1",
  systemPrompt: "system",
  userPrompt: "Explain this result.",
  imagePaths: ["/var/mobile/Containers/Data/Application/x/Documents/vault/page1.jpg"],
  toolNames: [],
};

function expectInvalid(fn: () => unknown): void {
  try {
    fn();
    throw new Error("expected validation to throw");
  } catch (error) {
    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).code).toBe("invalid_input");
  }
}

describe("validateEngineConfig", () => {
  it("accepts a contract-valid config", () => {
    expect(validateEngineConfig(config)).toBe(config);
    expect(validateEngineConfig({ ...config, contextTokens: 4096 })).toBeDefined();
  });

  it("rejects out-of-contract values", () => {
    expectInvalid(() => validateEngineConfig({ ...config, contextTokens: 2048 as never }));
    expectInvalid(() => validateEngineConfig({ ...config, backend: "cloud" as never }));
    expectInvalid(() => validateEngineConfig({ ...config, maxOutputTokens: 63 }));
    expectInvalid(() => validateEngineConfig({ ...config, maxOutputTokens: 4097 }));
    expectInvalid(() => validateEngineConfig({ ...config, temperature: 1.01 }));
    expectInvalid(() => validateEngineConfig({ ...config, temperature: Number.NaN }));
    expectInvalid(() => validateEngineConfig({ ...config, modelId: "../escape" }));
    expectInvalid(() => validateEngineConfig({ ...config, modelId: "" }));
  });
});

describe("validateInferenceRequest", () => {
  it("accepts a contract-valid request and defaults arrays", () => {
    const validated = validateInferenceRequest(request, config);
    expect(validated.requestId).toBe(request.requestId);
  });

  it("enforces prompt bounds", () => {
    expectInvalid(() =>
      validateInferenceRequest({ ...request, systemPrompt: "x".repeat(12_001) }, config),
    );
    expectInvalid(() =>
      validateInferenceRequest({ ...request, userPrompt: "x".repeat(24_001) }, config),
    );
    expectInvalid(() => validateInferenceRequest({ ...request, userPrompt: "   " }, config));
    expect(
      validateInferenceRequest({ ...request, userPrompt: "x".repeat(24_000) }, config),
    ).toBeDefined();
  });

  it("requires a UUID requestId and non-empty scopes", () => {
    expectInvalid(() => validateInferenceRequest({ ...request, requestId: "req-1" }, config));
    expectInvalid(() => validateInferenceRequest({ ...request, patientScope: "" }, config));
    expectInvalid(() => validateInferenceRequest({ ...request, sessionId: "" }, config));
  });

  it("rejects base64, remote and traversal media paths", () => {
    expectInvalid(() =>
      validateInferenceRequest({ ...request, imagePaths: ["data:image/jpeg;base64,AAAA"] }, config),
    );
    expectInvalid(() =>
      validateInferenceRequest({ ...request, imagePaths: ["https://example.com/x.jpg"] }, config),
    );
    expectInvalid(() =>
      validateInferenceRequest({ ...request, imagePaths: ["/sandbox/../etc/passwd"] }, config),
    );
    expectInvalid(() =>
      validateInferenceRequest({ ...request, imagePaths: ["relative/page.jpg"] }, config),
    );
    expectInvalid(() =>
      validateInferenceRequest({ ...request, audioPath: "data:audio/wav;base64,AAAA" }, config),
    );
  });

  it("caps image and tool counts", () => {
    expectInvalid(() =>
      validateInferenceRequest(
        { ...request, imagePaths: Array.from({ length: 5 }, (_, i) => `/sandbox/${i}.jpg`) },
        config,
      ),
    );
    expectInvalid(() =>
      validateInferenceRequest(
        { ...request, toolNames: Array.from({ length: 9 }, () => "get_profile") },
        { ...config, thinkingEnabled: true },
      ),
    );
  });

  it("only allows allowlisted tools, and only with thinking enabled", () => {
    expectInvalid(() =>
      validateInferenceRequest(
        { ...request, toolNames: ["run_sql"] },
        { ...config, thinkingEnabled: true },
      ),
    );
    expectInvalid(() =>
      validateInferenceRequest({ ...request, toolNames: ["get_profile"] }, config),
    );
    expect(
      validateInferenceRequest(
        { ...request, toolNames: ["get_profile"] },
        { ...config, thinkingEnabled: true },
      ),
    ).toBeDefined();
  });
});
