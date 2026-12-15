import type { EngineErrorCode } from "./types";

export const ENGINE_ERROR_CODES: readonly EngineErrorCode[] = [
  "unsupported_device",
  "low_storage",
  "memory_pressure",
  "thermal_limit",
  "integrity_failure",
  "offline_asset_unavailable",
  "cancelled",
  "invalid_input",
  "runtime_failure",
  "license_not_accepted",
] as const;

export function isEngineErrorCode(value: unknown): value is EngineErrorCode {
  return typeof value === "string" && (ENGINE_ERROR_CODES as readonly string[]).includes(value);
}

/**
 * Typed engine error. Messages must never contain PHI, prompt text, file
 * contents, or patient identifiers — codes + generic text only (PRD §5).
 */
export class EngineError extends Error {
  readonly code: EngineErrorCode;

  constructor(code: EngineErrorCode, message?: string) {
    super(message ?? defaultMessage(code));
    this.name = "EngineError";
    this.code = code;
    Object.setPrototypeOf(this, EngineError.prototype);
  }
}

export function defaultMessage(code: EngineErrorCode): string {
  switch (code) {
    case "unsupported_device":
      return "This device does not meet the on-device AI requirements.";
    case "low_storage":
      return "Not enough free storage for the on-device model.";
    case "memory_pressure":
      return "Not enough available memory to run the on-device model safely.";
    case "thermal_limit":
      return "The device is too warm to run on-device AI right now.";
    case "integrity_failure":
      return "The installed model failed integrity verification.";
    case "offline_asset_unavailable":
      return "The model file is not installed on this device.";
    case "cancelled":
      return "The request was cancelled.";
    case "invalid_input":
      return "The request was rejected as invalid.";
    case "runtime_failure":
      return "The on-device AI runtime failed.";
    case "license_not_accepted":
      return "The model license has not been accepted.";
  }
}

/**
 * Map anything thrown across the native bridge to a typed EngineError.
 * Native sides reject with `code` set to an EngineErrorCode and/or a message
 * prefixed `"<code>: ..."`. Unknown failures become `runtime_failure`; the
 * original message is only reused when it is short and carries a known code
 * prefix, so arbitrary native strings (which could echo paths) are dropped.
 */
export function mapNativeError(error: unknown): EngineError {
  if (error instanceof EngineError) return error;

  if (error !== null && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (isEngineErrorCode(code)) {
      return new EngineError(code);
    }
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") {
      const prefixed = parseCodedMessage(message);
      if (prefixed) return prefixed;
    }
  }

  if (typeof error === "string") {
    const prefixed = parseCodedMessage(error);
    if (prefixed) return prefixed;
  }

  return new EngineError("runtime_failure");
}

function parseCodedMessage(message: string): EngineError | null {
  const match = /^([a-z_]+):\s*(.*)$/.exec(message.trim());
  if (!match) return null;
  const [, code] = match;
  if (!isEngineErrorCode(code)) return null;
  // Deliberately discard the native suffix: it may contain file paths.
  return new EngineError(code);
}
