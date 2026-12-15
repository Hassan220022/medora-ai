import { EngineError } from "./errors";
import type { EngineConfig, InferenceRequest } from "./types";

/** Bounds mirror `packages/contracts` InferenceRequestSchema / EngineConfigSchema. */
export const LIMITS = {
  systemPromptMaxChars: 12_000,
  userPromptMaxChars: 24_000,
  maxImagePaths: 4,
  maxToolNames: 8,
  maxOutputTokensMin: 64,
  maxOutputTokensMax: 4096,
  temperatureMin: 0,
  temperatureMax: 1,
  maxScopeChars: 256,
  maxModelIdChars: 128,
} as const;

/**
 * Allowlisted read-only tools (PRD §5). Anything else — arbitrary code, SQL,
 * network, export/write tools — is rejected before the native call. Native
 * sides enforce the same list; this is defence in depth, not the only gate.
 */
export const ALLOWED_TOOL_NAMES: readonly string[] = [
  "search_documents",
  "get_profile",
  "get_history",
  "retrieve_reference",
  "extract_observations",
  "compare_observations",
  "draft_visit_questions",
  "draft_note",
] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function invalid(reason: string): EngineError {
  // Reason strings are static developer text; never interpolate user input.
  return new EngineError("invalid_input", `Invalid engine input: ${reason}`);
}

export function assertModelId(modelId: string): void {
  if (
    typeof modelId !== "string" ||
    modelId.length === 0 ||
    modelId.length > LIMITS.maxModelIdChars ||
    !MODEL_ID_RE.test(modelId) ||
    modelId.includes("..")
  ) {
    throw invalid("modelId must be a plain identifier");
  }
}

export function assertScope(value: string, field: "patientScope" | "policyId" | "sessionId"): void {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > LIMITS.maxScopeChars) {
    throw invalid(`${field} must be a non-empty string`);
  }
}

/**
 * Media crosses the bridge as sandbox file paths only (PRD §4): no base64
 * data URIs, no remote URLs, no path traversal. Native sides additionally
 * canonicalise and require the resolved path to live inside the app sandbox.
 */
export function assertSandboxPath(path: string, field: string): void {
  if (typeof path !== "string" || path.length === 0 || path.length > 4096) {
    throw invalid(`${field} must be a non-empty sandbox path`);
  }
  if (/^(data:|https?:|blob:)/i.test(path)) {
    throw invalid(`${field} must be a sandbox file path, not inline or remote media`);
  }
  if (path.includes("\0")) {
    throw invalid(`${field} contains a NUL byte`);
  }
  const withoutScheme = path.startsWith("file://") ? path.slice("file://".length) : path;
  if (!withoutScheme.startsWith("/")) {
    throw invalid(`${field} must be an absolute sandbox path`);
  }
  if (withoutScheme.split("/").includes("..")) {
    throw invalid(`${field} must not contain path traversal`);
  }
}

export function validateEngineConfig(config: EngineConfig): EngineConfig {
  if (config === null || typeof config !== "object") throw invalid("config is required");
  assertModelId(config.modelId);
  if (config.backend !== "cpu" && config.backend !== "gpu" && config.backend !== "tpu") {
    throw invalid("backend must be cpu, gpu or tpu");
  }
  if (config.contextTokens !== 4096 && config.contextTokens !== 8192) {
    throw invalid("contextTokens must be 4096 or 8192");
  }
  if (
    !Number.isInteger(config.maxOutputTokens) ||
    config.maxOutputTokens < LIMITS.maxOutputTokensMin ||
    config.maxOutputTokens > LIMITS.maxOutputTokensMax
  ) {
    throw invalid("maxOutputTokens out of range");
  }
  if (
    typeof config.temperature !== "number" ||
    Number.isNaN(config.temperature) ||
    config.temperature < LIMITS.temperatureMin ||
    config.temperature > LIMITS.temperatureMax
  ) {
    throw invalid("temperature out of range");
  }
  if (typeof config.thinkingEnabled !== "boolean") {
    throw invalid("thinkingEnabled must be a boolean");
  }
  return config;
}

export function validateInferenceRequest(
  request: InferenceRequest,
  loadedConfig: EngineConfig | null,
): InferenceRequest {
  if (request === null || typeof request !== "object") throw invalid("request is required");
  if (typeof request.requestId !== "string" || !UUID_RE.test(request.requestId)) {
    throw invalid("requestId must be a UUID");
  }
  assertScope(request.sessionId, "sessionId");
  assertScope(request.patientScope, "patientScope");
  assertScope(request.policyId, "policyId");
  if (typeof request.systemPrompt !== "string" || request.systemPrompt.length > LIMITS.systemPromptMaxChars) {
    throw invalid("systemPrompt exceeds the maximum length");
  }
  if (
    typeof request.userPrompt !== "string" ||
    request.userPrompt.trim().length === 0 ||
    request.userPrompt.length > LIMITS.userPromptMaxChars
  ) {
    throw invalid("userPrompt is empty or exceeds the maximum length");
  }
  const imagePaths = request.imagePaths ?? [];
  if (!Array.isArray(imagePaths) || imagePaths.length > LIMITS.maxImagePaths) {
    throw invalid("imagePaths exceeds the maximum count");
  }
  for (const path of imagePaths) assertSandboxPath(path, "imagePaths[]");
  if (request.audioPath !== undefined) assertSandboxPath(request.audioPath, "audioPath");

  const toolNames = request.toolNames ?? [];
  if (!Array.isArray(toolNames) || toolNames.length > LIMITS.maxToolNames) {
    throw invalid("toolNames exceeds the maximum count");
  }
  for (const name of toolNames) {
    if (!ALLOWED_TOOL_NAMES.includes(name)) {
      throw invalid("toolNames contains a tool that is not allowlisted");
    }
  }
  // MedGemma tool calling requires thinking enabled (PRD §4).
  if (toolNames.length > 0 && loadedConfig !== null && !loadedConfig.thinkingEnabled) {
    throw invalid("tool calling requires thinkingEnabled in the loaded EngineConfig");
  }
  return { ...request, imagePaths, toolNames };
}
