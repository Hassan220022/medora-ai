#!/usr/bin/env node
/**
 * validate-manifest.mjs — dependency-free validator for Medora AI model
 * manifests (and, by auto-detection, reference packs).
 *
 * It enforces the key rules of manifests/model-manifest.schema.json that a
 * plain JSON Schema cannot express on its own: chunk byte sum equals
 * downloadBytes, chunk indexes are contiguous from 0, hex hash patterns,
 * HTTPS URLs, runtime semver floor, supported-feature enum, and placeholder
 * detection.
 *
 * Placeholders (all-zero hashes, example.invalid URLs, PLACEHOLDER strings)
 * are WARNINGS by default so the checked-in example can be validated in CI,
 * and ERRORS under --strict. A real release manifest MUST pass --strict.
 * Passing this script does NOT verify the signature, the hashes against real
 * weights, or license/redistribution approval — see ../README.md.
 *
 * Usage:
 *   node scripts/validate-manifest.mjs [--strict] <manifest.json> [...]
 *   node scripts/validate-manifest.mjs --help
 *
 * Exit codes: 0 = valid (warnings allowed unless --strict),
 *             1 = validation failed, 2 = usage / IO / JSON parse error.
 */
import { readFileSync } from "node:fs";

const HEX64 = /^[A-Fa-f0-9]{64}$/;
const ZERO_HASH = /^0{64}$/;
const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
const FEATURES = new Set(["text", "vision", "audio", "tool_calling"]);
const MODEL_FIELDS = new Set([
  "modelId", "revision", "runtimeMinVersion", "downloadBytes", "sha256",
  "chunks", "licenseNotice", "policyVersion", "supportedFeatures",
  "signedAt", "signature", "signatureAlgorithm", "keyId", "hardwareVariants", "revoked",
]);
const CHUNK_FIELDS = new Set(["index", "bytes", "sha256", "url"]);
const PACK_FIELDS = new Set([
  "packId", "version", "jurisdiction", "language", "clinicalOwner",
  "review", "rights", "chunks", "signedAt", "signature", "revoked",
]);
const MIB = 1024 * 1024;
const MIN_CHUNK = 128 * MIB;
const MAX_CHUNK = 256 * MIB;
// MedGemma 2 requires LiteRT-LM >= 0.20.1 (PRD section 4).
const RUNTIME_FLOOR = [0, 20, 1];

function isPlaceholderString(value) {
  return typeof value === "string" && /placeholder/i.test(value);
}

function parseSemver(value) {
  const m = typeof value === "string" ? value.match(SEMVER) : null;
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function semverLt(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

function isValidDateTime(value) {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}

class Report {
  constructor(strict) {
    this.strict = strict;
    this.errors = [];
    this.warnings = [];
    this.placeholders = [];
  }
  error(msg) { this.errors.push(msg); }
  warn(msg) { this.warnings.push(msg); }
  placeholder(msg) {
    // Placeholder findings are warnings normally, errors under --strict.
    if (this.strict) this.errors.push(`PLACEHOLDER (strict): ${msg}`);
    else this.placeholders.push(msg);
  }
  get ok() { return this.errors.length === 0; }
}

function checkNoExtraFields(obj, allowed, where, report) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) report.error(`${where}: unexpected field "${key}" (additionalProperties: false)`);
  }
}

function checkSignatureAndDates(doc, report) {
  if (typeof doc.signature !== "string" || doc.signature.length === 0) {
    report.error("signature: required non-empty string");
  } else if (isPlaceholderString(doc.signature)) {
    report.placeholder("signature is a placeholder, not a real signature");
  }
  if (!isValidDateTime(doc.signedAt)) {
    report.error(`signedAt: must be an RFC 3339 date-time, got ${JSON.stringify(doc.signedAt)}`);
  }
  if (doc.revoked !== undefined && typeof doc.revoked !== "boolean") {
    report.error("revoked: must be a boolean when present");
  }
  if (doc.revoked === true) {
    report.warn("revoked: true — this revision/pack must not be installed or used");
  }
}

function validateModelManifest(doc, report) {
  if (typeof doc.keyId !== "string" || doc.keyId.length === 0) {
    report.error("keyId: required non-empty string (signing-key rotation)");
  } else if (isPlaceholderString(doc.keyId)) {
    report.placeholder("keyId is a placeholder; generate the real signing key after HAI-DEF approval");
  }
  if (doc.signatureAlgorithm !== undefined && doc.signatureAlgorithm !== "ed25519") {
    report.error(`signatureAlgorithm: only "ed25519" is supported, got ${JSON.stringify(doc.signatureAlgorithm)}`);
  }
  checkNoExtraFields(doc, MODEL_FIELDS, "manifest", report);

  for (const field of ["modelId", "revision", "licenseNotice", "policyVersion"]) {
    if (typeof doc[field] !== "string" || doc[field].length === 0) {
      report.error(`${field}: required non-empty string`);
    } else if (isPlaceholderString(doc[field])) {
      report.placeholder(`${field} contains a placeholder value`);
    }
  }
  if (typeof doc.modelId === "string" && !/^[a-z0-9][a-z0-9._-]*$/.test(doc.modelId)) {
    report.error(`modelId: must match ^[a-z0-9][a-z0-9._-]*$, got ${JSON.stringify(doc.modelId)}`);
  }

  const runtime = parseSemver(doc.runtimeMinVersion);
  if (!runtime) {
    report.error(`runtimeMinVersion: must be semver, got ${JSON.stringify(doc.runtimeMinVersion)}`);
  } else if (semverLt(runtime, RUNTIME_FLOOR)) {
    report.error(
      `runtimeMinVersion: ${doc.runtimeMinVersion} is below the LiteRT-LM floor ${RUNTIME_FLOOR.join(".")} required for MedGemma 2`,
    );
  }

  if (!Number.isInteger(doc.downloadBytes) || doc.downloadBytes <= 0) {
    report.error(`downloadBytes: must be a positive integer (exact measured bytes at signing time), got ${JSON.stringify(doc.downloadBytes)}`);
  }

  if (typeof doc.sha256 !== "string" || !HEX64.test(doc.sha256)) {
    report.error("sha256: must be 64 hex characters");
  } else if (ZERO_HASH.test(doc.sha256)) {
    report.placeholder("sha256 is the all-zero placeholder hash");
  }

  if (!Array.isArray(doc.supportedFeatures) || doc.supportedFeatures.length === 0) {
    report.error("supportedFeatures: must be a non-empty array");
  } else {
    const seen = new Set();
    for (const f of doc.supportedFeatures) {
      if (!FEATURES.has(f)) report.error(`supportedFeatures: unknown feature ${JSON.stringify(f)}`);
      if (seen.has(f)) report.error(`supportedFeatures: duplicate feature ${JSON.stringify(f)}`);
      seen.add(f);
    }
  }

  if (!Array.isArray(doc.chunks) || doc.chunks.length === 0) {
    report.error("chunks: must be a non-empty array");
  } else {
    let sum = 0;
    doc.chunks.forEach((chunk, position) => {
      const where = `chunks[${position}]`;
      if (chunk === null || typeof chunk !== "object" || Array.isArray(chunk)) {
        report.error(`${where}: must be an object`);
        return;
      }
      checkNoExtraFields(chunk, CHUNK_FIELDS, where, report);
      if (!Number.isInteger(chunk.index) || chunk.index < 0) {
        report.error(`${where}.index: must be a non-negative integer`);
      } else if (chunk.index !== position) {
        report.error(
          `${where}.index: indexes must be contiguous from 0 in file order; expected ${position}, got ${chunk.index}`,
        );
      }
      if (!Number.isInteger(chunk.bytes) || chunk.bytes <= 0) {
        report.error(`${where}.bytes: must be a positive integer`);
      } else {
        sum += chunk.bytes;
        const isLast = position === doc.chunks.length - 1;
        if (chunk.bytes > MAX_CHUNK) {
          report.error(
            `${where}.bytes: ${chunk.bytes} exceeds the 256 MiB chunk ceiling (512 MB CDN cacheable-object limit)`,
          );
        } else if (!isLast && chunk.bytes < MIN_CHUNK) {
          report.warn(
            `${where}.bytes: non-final chunk is below the 128 MiB floor of the 128-256 MiB chunking plan`,
          );
        }
      }
      if (typeof chunk.sha256 !== "string" || !HEX64.test(chunk.sha256)) {
        report.error(`${where}.sha256: must be 64 hex characters`);
      } else if (ZERO_HASH.test(chunk.sha256)) {
        report.placeholder(`${where}.sha256 is the all-zero placeholder hash`);
      }
      if (typeof chunk.url !== "string" || !/^https:\/\/[^\s]+$/.test(chunk.url)) {
        report.error(`${where}.url: must be an https:// URL, got ${JSON.stringify(chunk.url)}`);
      } else {
        let host = "";
        try { host = new URL(chunk.url).hostname; } catch { /* pattern above already gated shape */ }
        if (host === "example.invalid" || host.endsWith(".invalid") || host === "example.com") {
          report.placeholder(`${where}.url points at ${host} (example host, must never ship)`);
        }
        if (/[?&](token|sig|signature|key|password)=/i.test(chunk.url)) {
          report.warn(`${where}.url: looks like it embeds a credential in the query string; no long-lived secrets in URLs`);
        }
      }
    });
    if (Number.isInteger(doc.downloadBytes) && sum !== doc.downloadBytes) {
      report.error(
        `chunks: byte sum ${sum} does not equal downloadBytes ${doc.downloadBytes} (difference ${sum - doc.downloadBytes})`,
      );
    }
  }

  checkSignatureAndDates(doc, report);
}

function validateReferencePack(doc, report) {
  checkNoExtraFields(doc, PACK_FIELDS, "reference pack", report);
  for (const field of ["packId", "jurisdiction", "language"]) {
    if (typeof doc[field] !== "string" || doc[field].length === 0) {
      report.error(`${field}: required non-empty string`);
    }
  }
  if (!parseSemver(doc.version)) {
    report.error(`version: must be semver, got ${JSON.stringify(doc.version)}`);
  }
  const owner = doc.clinicalOwner;
  if (!owner || typeof owner.name !== "string" || typeof owner.role !== "string") {
    report.error("clinicalOwner: requires name and role (named accountable clinical owner)");
  } else if (isPlaceholderString(owner.name) || isPlaceholderString(owner.role)) {
    report.placeholder("clinicalOwner is a placeholder; no accountable clinical owner assigned");
  }
  const review = doc.review ?? {};
  if (!isValidDateTime(review.reviewedAt)) report.error("review.reviewedAt: must be an RFC 3339 date-time");
  if (!isValidDateTime(review.expiresAt)) {
    report.error("review.expiresAt: must be an RFC 3339 date-time");
  } else if (isValidDateTime(review.reviewedAt) && Date.parse(review.expiresAt) <= Date.parse(review.reviewedAt)) {
    report.error("review.expiresAt: must be after review.reviewedAt");
  } else if (Date.parse(review.expiresAt) <= Date.now()) {
    report.warn("review.expiresAt: pack is already expired; it must not ground answers (abstention path)");
  }
  const rights = doc.rights ?? {};
  if (typeof rights.license !== "string" || typeof rights.source !== "string") {
    report.error("rights: requires license and source");
  }
  if (rights.redistributionAllowed !== true) {
    report.warn("rights.redistributionAllowed is not true; this pack must not be published to the model bucket");
  }
  if (!Array.isArray(doc.chunks) || doc.chunks.length === 0) {
    report.error("chunks: must be a non-empty array");
  } else {
    const ids = new Set();
    doc.chunks.forEach((chunk, position) => {
      const where = `chunks[${position}]`;
      if (!chunk || typeof chunk.chunkId !== "string" || typeof chunk.text !== "string") {
        report.error(`${where}: requires chunkId and text`);
        return;
      }
      if (ids.has(chunk.chunkId)) report.error(`${where}.chunkId: duplicate ${JSON.stringify(chunk.chunkId)}`);
      ids.add(chunk.chunkId);
      if (typeof chunk.sha256 !== "string" || !HEX64.test(chunk.sha256)) {
        report.error(`${where}.sha256: must be 64 hex characters`);
      } else if (ZERO_HASH.test(chunk.sha256)) {
        report.placeholder(`${where}.sha256 is the all-zero placeholder hash`);
      }
      if (!chunk.sourceSpan || typeof chunk.sourceSpan.sourceId !== "string" ||
          typeof chunk.sourceSpan.locator !== "string") {
        report.error(`${where}.sourceSpan: requires sourceId and locator so citations can be verified`);
      }
      if (/not clinical content|synthetic placeholder/i.test(chunk.text)) {
        report.placeholder(`${where}.text is marked synthetic / not clinical content`);
      }
    });
  }
  checkSignatureAndDates(doc, report);
}

function main(argv) {
  const args = argv.slice(2);
  if (args.includes("--help") || args.includes("-h") || args.length === 0) {
    console.log(
      "Usage: node scripts/validate-manifest.mjs [--strict] <manifest.json> [...]\n" +
      "  --strict   fail on placeholders (all-zero hashes, example.invalid URLs,\n" +
      "             PLACEHOLDER strings). Required for any real release manifest.\n" +
      "Exit codes: 0 valid, 1 validation failed, 2 usage/IO/parse error.",
    );
    return args.length === 0 ? 2 : 0;
  }
  const strict = args.includes("--strict");
  const files = args.filter((a) => a !== "--strict");
  if (files.length === 0) {
    console.error("error: no manifest file given");
    return 2;
  }

  let exitCode = 0;
  for (const file of files) {
    let doc;
    try {
      doc = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      console.error(`${file}: cannot read/parse JSON: ${err.message}`);
      exitCode = 2;
      continue;
    }
    if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
      console.error(`${file}: top level must be a JSON object`);
      exitCode = 2;
      continue;
    }
    const report = new Report(strict);
    const kind = "packId" in doc ? "reference pack" : "model manifest";
    if (kind === "reference pack") validateReferencePack(doc, report);
    else validateModelManifest(doc, report);

    const label = doc.modelId ?? doc.packId ?? "(unknown id)";
    console.log(`${file} [${kind}: ${label}]${strict ? " (--strict)" : ""}`);
    for (const msg of report.errors) console.log(`  ERROR   ${msg}`);
    for (const msg of report.warnings) console.log(`  WARN    ${msg}`);
    // Collapse repetitive per-chunk placeholder findings into a count.
    if (report.placeholders.length > 0) {
      const shown = report.placeholders.slice(0, 5);
      for (const msg of shown) console.log(`  PLACEHOLDER ${msg}`);
      if (report.placeholders.length > shown.length) {
        console.log(`  PLACEHOLDER ... and ${report.placeholders.length - shown.length} more placeholder finding(s)`);
      }
    }
    if (report.ok) {
      console.log(
        `  OK${report.placeholders.length ? ` (with ${report.placeholders.length} placeholder finding(s); would FAIL --strict)` : ""}` +
        `${report.warnings.length ? `, ${report.warnings.length} warning(s)` : ""}`,
      );
    } else {
      console.log(`  FAILED (${report.errors.length} error(s))`);
      if (exitCode === 0) exitCode = 1;
    }
  }
  return exitCode;
}

process.exit(main(process.argv));
