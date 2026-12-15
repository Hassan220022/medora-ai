/**
 * Pure manifest logic: structural validation, canonicalization for signing,
 * and signature verification delegated to native Ed25519.
 *
 * No I/O, no React Native imports — unit-testable in plain Node/vitest.
 * The signature covers canonicalizeManifestForSigning(manifest); the native
 * side verifies exactly those bytes with the embedded release public key, so
 * Swift/Kotlin never re-implement JSON canonicalization (a classic source of
 * cross-platform verification drift). Native additionally binds the canonical
 * payload to the manifest it acts on (modelId/revision/sha256/byte counts).
 */

import {
  ModelDownloadError,
  type EngineErrorCode,
  type ModelManifest,
  type SupportedFeature,
} from "./types";

/** LiteRT-LM floor from PRD §4. A manifest demanding less is not trustworthy. */
export const MIN_RUNTIME_VERSION = "0.20.1";

/** R2 CDN-cacheable object limit is 512 MB; chunks stay well under it. */
export const MAX_RECOMMENDED_CHUNK_BYTES = 256 * 1024 * 1024;
export const MIN_RECOMMENDED_CHUNK_BYTES = 128 * 1024 * 1024;

/**
 * REPLACE_BEFORE_RELEASE: the real Ed25519 release public key (base64, raw
 * 32 bytes) is embedded in native code (ManifestVerifier.swift /
 * ManifestVerifier.kt) — that copy is authoritative. This constant mirrors
 * its status for the TS layer and tests. While it holds the placeholder,
 * verification FAILS CLOSED on every build type: no manifest verifies, no
 * download starts. See README "Release key" for the rotation procedure.
 */
export const EMBEDDED_RELEASE_PUBLIC_KEY_BASE64 =
  "REPLACE_BEFORE_RELEASE:embed-ed25519-release-public-key-in-native-verifiers";

export function isPlaceholderReleaseKey(key: string): boolean {
  return key.startsWith("REPLACE_BEFORE_RELEASE");
}

const HEX64 = /^[a-f0-9]{64}$/i;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const FEATURES: readonly SupportedFeature[] = [
  "text",
  "vision",
  "audio",
  "tool_calling",
];

export interface ManifestIssue {
  code: EngineErrorCode;
  field: string;
  message: string;
}

export type ManifestValidationResult =
  | { ok: true; manifest: ModelManifest; warnings: ManifestIssue[] }
  | { ok: false; errors: ManifestIssue[]; warnings: ManifestIssue[] };

export interface ValidateManifestOptions {
  /** Installed LiteRT-LM runtime version; checked against runtimeMinVersion. */
  runtimeVersion?: string;
  /** Features the caller needs; manifest must declare all of them. */
  requiredFeatures?: readonly SupportedFeature[];
  /** Accept a revoked manifest structurally (revocation-record processing). */
  allowRevoked?: boolean;
  /** Clock override for tests. Defaults to Date.now(). */
  nowMs?: number;
  /** How far signedAt may be in the future (clock skew). Default 5 minutes. */
  maxClockSkewMs?: number;
}

/** Parse "x.y.z" (optional -prerelease/+build). Returns null if not semver. */
export function parseSemver(
  version: string,
): { major: number; minor: number; patch: number; prerelease: string } | null {
  const match =
    /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
      version.trim(),
    );
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? "",
  };
}

/**
 * Semver compare: -1 if a < b, 0 if equal, 1 if a > b. A prerelease sorts
 * before its release (1.0.0-rc.1 < 1.0.0). Throws invalid_input on garbage —
 * callers validating untrusted input should parseSemver first.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    throw new ModelDownloadError(
      "invalid_input",
      `Cannot compare non-semver versions: "${a}" vs "${b}".`,
    );
  }
  for (const key of ["major", "minor", "patch"] as const) {
    if (pa[key] !== pb[key]) return pa[key] < pb[key] ? -1 : 1;
  }
  if (pa.prerelease === pb.prerelease) return 0;
  if (pa.prerelease === "") return 1;
  if (pb.prerelease === "") return -1;
  const aParts = pa.prerelease.split(".");
  const bParts = pb.prerelease.split(".");
  for (let i = 0; i < Math.max(aParts.length, bParts.length); i += 1) {
    if (i >= aParts.length) return -1;
    if (i >= bParts.length) return 1;
    const an = /^\d+$/.test(aParts[i]) ? Number(aParts[i]) : null;
    const bn = /^\d+$/.test(bParts[i]) ? Number(bParts[i]) : null;
    if (an !== null && bn !== null) {
      if (an !== bn) return an < bn ? -1 : 1;
    } else if (aParts[i] !== bParts[i]) {
      return aParts[i] < bParts[i] ? -1 : 1;
    }
  }
  return 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPositiveSafeInteger(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isSafeInteger(value) && value > 0
  );
}

/** Decoded byte length of a base64/base64url string, or -1 if malformed. */
export function base64DecodedLength(value: string): number {
  if (!/^[A-Za-z0-9+/=_-]+$/.test(value) || value.length % 4 === 1) return -1;
  const unpadded = value.replace(/=+$/, "");
  if (unpadded.length === 0) return -1;
  return Math.floor((unpadded.length * 6) / 8);
}

/**
 * Structural validation of an untrusted manifest (network JSON). Collects
 * every problem instead of failing on the first, so release tooling can fix
 * a manifest in one pass. On success returns a normalized copy: chunks
 * sorted by index, hashes lowercased, features de-duplicated. The input is
 * never mutated.
 */
export function validateManifest(
  input: unknown,
  options: ValidateManifestOptions = {},
): ManifestValidationResult {
  const errors: ManifestIssue[] = [];
  const warnings: ManifestIssue[] = [];
  const err = (code: EngineErrorCode, field: string, message: string) =>
    errors.push({ code, field, message });
  const warn = (field: string, message: string) =>
    warnings.push({ code: "invalid_input", field, message });

  if (!isRecord(input)) {
    return {
      ok: false,
      errors: [
        { code: "invalid_input", field: "$", message: "Manifest is not an object." },
      ],
      warnings,
    };
  }

  const modelId = input.modelId;
  if (typeof modelId !== "string" || !SAFE_ID.test(modelId) || modelId.includes("..")) {
    err("invalid_input", "modelId", "modelId must be a path-safe identifier.");
  }
  const revision = input.revision;
  if (
    typeof revision !== "string" ||
    !SAFE_ID.test(revision) ||
    revision.includes("..")
  ) {
    err("invalid_input", "revision", "revision must be a path-safe identifier.");
  }

  const runtimeMinVersion = input.runtimeMinVersion;
  if (typeof runtimeMinVersion !== "string" || !parseSemver(runtimeMinVersion)) {
    err("invalid_input", "runtimeMinVersion", "runtimeMinVersion must be semver.");
  } else {
    if (compareSemver(runtimeMinVersion, MIN_RUNTIME_VERSION) < 0) {
      err(
        "invalid_input",
        "runtimeMinVersion",
        `runtimeMinVersion ${runtimeMinVersion} is below the ${MIN_RUNTIME_VERSION} floor.`,
      );
    }
    if (options.runtimeVersion !== undefined) {
      if (!parseSemver(options.runtimeVersion)) {
        err("invalid_input", "runtimeVersion", "Installed runtime version is not semver.");
      } else if (compareSemver(options.runtimeVersion, runtimeMinVersion) < 0) {
        err(
          "runtime_failure",
          "runtimeMinVersion",
          `Model needs runtime >= ${runtimeMinVersion}; installed is ${options.runtimeVersion}.`,
        );
      }
    }
  }

  const downloadBytes = input.downloadBytes;
  if (!isPositiveSafeInteger(downloadBytes)) {
    err("invalid_input", "downloadBytes", "downloadBytes must be a positive integer.");
  }

  const sha256 = input.sha256;
  if (typeof sha256 !== "string" || !HEX64.test(sha256)) {
    err("integrity_failure", "sha256", "sha256 must be 64 hex characters.");
  }

  // --- chunks ---
  const rawChunks = input.chunks;
  const chunks: ModelManifest["chunks"] = [];
  if (!Array.isArray(rawChunks) || rawChunks.length === 0) {
    err("invalid_input", "chunks", "chunks must be a non-empty array.");
  } else {
    const seenIndexes = new Set<number>();
    rawChunks.forEach((raw, position) => {
      const field = `chunks[${position}]`;
      if (!isRecord(raw)) {
        err("invalid_input", field, "Chunk is not an object.");
        return;
      }
      const { index, bytes, sha256: chunkSha, url } = raw;
      let valid = true;
      if (
        typeof index !== "number" ||
        !Number.isSafeInteger(index) ||
        index < 0 ||
        index >= rawChunks.length
      ) {
        err("invalid_input", `${field}.index`, "Chunk index out of range.");
        valid = false;
      } else if (seenIndexes.has(index)) {
        err("invalid_input", `${field}.index`, `Duplicate chunk index ${index}.`);
        valid = false;
      } else {
        seenIndexes.add(index);
      }
      if (!isPositiveSafeInteger(bytes)) {
        err("invalid_input", `${field}.bytes`, "Chunk bytes must be a positive integer.");
        valid = false;
      } else if (bytes > MAX_RECOMMENDED_CHUNK_BYTES) {
        warn(
          `${field}.bytes`,
          `Chunk exceeds 256 MiB; R2 caching/resume granularity suffers (512 MB cacheable limit).`,
        );
      }
      if (typeof chunkSha !== "string" || !HEX64.test(chunkSha)) {
        err("integrity_failure", `${field}.sha256`, "Chunk sha256 must be 64 hex characters.");
        valid = false;
      }
      if (typeof url !== "string") {
        err("invalid_input", `${field}.url`, "Chunk url must be a string.");
        valid = false;
      } else {
        let parsed: URL | null = null;
        try {
          parsed = new URL(url);
        } catch {
          err("invalid_input", `${field}.url`, "Chunk url is not a valid URL.");
          valid = false;
        }
        if (parsed) {
          if (parsed.protocol !== "https:") {
            err("invalid_input", `${field}.url`, "Chunk url must use https.");
            valid = false;
          }
          if (parsed.username || parsed.password) {
            err(
              "invalid_input",
              `${field}.url`,
              "Chunk url must not embed credentials.",
            );
            valid = false;
          }
          if (parsed.hash) {
            warn(`${field}.url`, "Chunk url carries a fragment; fragments are never sent and suggest a malformed signed URL.");
          }
        }
      }
      if (valid) {
        chunks.push({
          index: index as number,
          bytes: bytes as number,
          sha256: (chunkSha as string).toLowerCase(),
          url: url as string,
        });
      }
    });

    if (seenIndexes.size === rawChunks.length) {
      for (let i = 0; i < rawChunks.length; i += 1) {
        if (!seenIndexes.has(i)) {
          err("invalid_input", "chunks", `Chunk indexes are not contiguous: missing ${i}.`);
          break;
        }
      }
    }
    if (
      chunks.length === rawChunks.length &&
      isPositiveSafeInteger(downloadBytes)
    ) {
      const sum = chunks.reduce((total, chunk) => total + chunk.bytes, 0);
      if (sum !== downloadBytes) {
        err(
          "integrity_failure",
          "chunks",
          `Chunk bytes sum to ${sum}, manifest downloadBytes is ${downloadBytes}.`,
        );
      }
    }
  }

  const licenseNotice = input.licenseNotice;
  if (typeof licenseNotice !== "string" || licenseNotice.trim().length === 0) {
    err(
      "license_not_accepted",
      "licenseNotice",
      "Manifest must carry the license notice shown before consent.",
    );
  }
  const policyVersion = input.policyVersion;
  if (typeof policyVersion !== "string" || policyVersion.trim().length === 0) {
    err("invalid_input", "policyVersion", "policyVersion must be a non-empty string.");
  }

  const rawFeatures = input.supportedFeatures;
  const features: SupportedFeature[] = [];
  if (!Array.isArray(rawFeatures) || rawFeatures.length === 0) {
    err("invalid_input", "supportedFeatures", "supportedFeatures must be non-empty.");
  } else {
    for (const feature of rawFeatures) {
      if (!FEATURES.includes(feature as SupportedFeature)) {
        err("invalid_input", "supportedFeatures", `Unknown feature: ${String(feature)}.`);
      } else if (!features.includes(feature as SupportedFeature)) {
        features.push(feature as SupportedFeature);
      }
    }
    for (const required of options.requiredFeatures ?? []) {
      if (!features.includes(required)) {
        err(
          "offline_asset_unavailable",
          "supportedFeatures",
          `Model does not support required feature "${required}".`,
        );
      }
    }
  }

  const signedAt = input.signedAt;
  if (typeof signedAt !== "string" || Number.isNaN(Date.parse(signedAt))) {
    err("invalid_input", "signedAt", "signedAt must be an ISO-8601 datetime.");
  } else {
    const nowMs = options.nowMs ?? Date.now();
    const skew = options.maxClockSkewMs ?? 5 * 60 * 1000;
    if (Date.parse(signedAt) > nowMs + skew) {
      err("integrity_failure", "signedAt", "Manifest signedAt is in the future.");
    }
  }

  const signature = input.signature;
  if (typeof signature !== "string" || base64DecodedLength(signature) !== 64) {
    err(
      "integrity_failure",
      "signature",
      "signature must be base64 Ed25519 (64 bytes).",
    );
  }

  const revoked = input.revoked ?? false;
  if (typeof revoked !== "boolean") {
    err("invalid_input", "revoked", "revoked must be a boolean.");
  } else if (revoked && !options.allowRevoked) {
    err(
      "offline_asset_unavailable",
      "revoked",
      "This model revision has been revoked and must not be installed.",
    );
  }

  if (errors.length > 0) return { ok: false, errors, warnings };

  return {
    ok: true,
    warnings,
    manifest: {
      modelId: modelId as string,
      revision: revision as string,
      runtimeMinVersion: runtimeMinVersion as string,
      downloadBytes: downloadBytes as number,
      sha256: (sha256 as string).toLowerCase(),
      chunks: [...chunks].sort((a, b) => a.index - b.index),
      licenseNotice: licenseNotice as string,
      policyVersion: policyVersion as string,
      supportedFeatures: features,
      signedAt: signedAt as string,
      signature: signature as string,
      revoked: revoked as boolean,
    },
  };
}

/** Deterministic JSON: object keys sorted recursively, arrays preserved. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

/**
 * The exact bytes the release key signs: canonical JSON of the manifest
 * without `signature`, chunks ordered by index, features sorted, hashes
 * lowercased. Release tooling and the app must produce identical output for
 * the same manifest — the unit tests pin this.
 */
export function canonicalizeManifestForSigning(manifest: ModelManifest): string {
  const { signature: _signature, ...rest } = manifest;
  return canonicalJson({
    ...rest,
    sha256: manifest.sha256.toLowerCase(),
    chunks: [...manifest.chunks]
      .sort((a, b) => a.index - b.index)
      .map((chunk) => ({ ...chunk, sha256: chunk.sha256.toLowerCase() })),
    supportedFeatures: [...manifest.supportedFeatures].sort(),
  });
}

/**
 * Native Ed25519 verification. Implemented by the bridge over
 * ManifestVerifier.swift/.kt with the embedded release public key.
 * Must fail closed (resolve false / throw) when the embedded key is the
 * REPLACE_BEFORE_RELEASE placeholder.
 */
export interface ManifestSignatureVerifier {
  verifySignature(
    canonicalPayload: string,
    signatureBase64: string,
  ): Promise<boolean>;
}

/**
 * Full trust check: structural validation, then signature over the canonical
 * payload. Throws ModelDownloadError with a stable EngineErrorCode.
 */
export async function verifyManifest(
  input: unknown,
  verifier: ManifestSignatureVerifier,
  options: ValidateManifestOptions = {},
): Promise<ModelManifest> {
  const result = validateManifest(input, options);
  if (!result.ok) {
    const first = result.errors[0];
    throw new ModelDownloadError(
      first.code,
      `Manifest rejected: ${result.errors.map((e) => `${e.field}: ${e.message}`).join("; ")}`,
    );
  }
  const canonical = canonicalizeManifestForSigning(result.manifest);
  let verified = false;
  try {
    verified = await verifier.verifySignature(canonical, result.manifest.signature);
  } catch (cause) {
    throw new ModelDownloadError(
      "integrity_failure",
      `Manifest signature verification failed to run: ${
        cause instanceof Error ? cause.message : "unknown native error"
      }`,
    );
  }
  if (!verified) {
    throw new ModelDownloadError(
      "integrity_failure",
      "Manifest signature does not verify against the embedded release key.",
    );
  }
  return result.manifest;
}
