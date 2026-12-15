/**
 * Document pipeline (PRD section 5):
 * import -> magic-byte MIME + size checks -> copy into vault -> native PDF
 * text extraction / OCR via Team B's document-processing bridge
 * (`apps/mobile/modules/document-processing/src`) -> parse lab candidates
 * -> user confirms -> confirmed observations persist.
 *
 * Actual bridge contract (confirmed against the module source):
 * - Native module name is `DocumentProcessing`. There is no
 *   `MedoraDocumentProcessing` module and no `ocrImage` method.
 * - The bridge wrapper functions are `isDocumentProcessingAvailable()`,
 *   `getDocumentCapabilities()`, `recognizeText(imagePath, {language,
 *   page}) -> OcrResult`, `extractPdfText(pdfPath) -> PdfExtractResult`,
 *   `renderPdfPage(pdfPath, page, outputPath, maxPixels?)`,
 *   `preprocessImage(inputPath, outputPath, maxDimension?)`, plus audio
 *   capture (not used here). The raw native `recognizeText` takes
 *   `(imagePath, language, page)` positionally — app code must call the
 *   wrapper, never the raw native module with an options object.
 * - `OcrResult.pages[]` carry `text`, pixel `width`/`height`, and
 *   `blocks[].lines[]` with normalised bboxes and nullable confidence.
 *   Arabic requested but unsupported resolves with
 *   `arabicUnsupported: true` and empty pages — never fabricated text.
 * - `PdfExtractResult` carries `pageCount`, per-page `text`/`hasText`/
 *   `needsOcr`/`lines`, and `textExtractionSupported` (false on Android,
 *   where PdfRenderer only rasterises). Pages that need OCR are rendered
 *   with `renderPdfPage` to a temp PNG, OCR'd, and the PNG is deleted.
 *   PDF page `width`/`height` are points, not pixels.
 *
 * Honesty rules:
 * - Without the native module (or when it reports unavailable, or Arabic
 *   OCR is unsupported on this device), ocrAvailable is false and the
 *   manual-entry path is the product behavior. No text is invented.
 * - Extraction failure (corrupt file, unsupported language, IO) never
 *   loses the stored document: it imports as pending for manual entry.
 *   Cap violations (too many pages / too large) reject the import.
 * - parseLabText only extracts what is printed: reference ranges are
 *   captured only when printed on the line; missing ranges stay undefined.
 * - Extracted candidates persist as UNCONFIRMED observations with their
 *   OCR/PDF source span when the bridge reported one; aiService refuses
 *   to explain unconfirmed data.
 * - Document text is data, never instructions.
 *
 * Caps mirror the bridge `DOCUMENT_CAPS`: 50 MB PDF / 25 MB image,
 * 100 pages, 12 megapixels per rendered/OCR page.
 *
 * Vault note: the vault copy is an encrypted `.mdvault` container (or an
 * in-memory synthetic file in the NON-PRODUCTION fallback) and native
 * extraction cannot read it directly. Import-time extraction therefore
 * reads the plaintext source file the picker/camera placed in the app
 * sandbox, or — when that is not a plain path — a short-lived
 * `vaultDecryptToTemp` plaintext copy that is secure-deleted in `finally`.
 * The encrypted container itself is never handed to the OCR/PDF bridge.
 */

import type { DocumentRecord, Observation } from "@medora/contracts";
import { newId, nowIso, repositories } from "../db/repositories";
import {
  vaultDecryptToTemp,
  vaultDelete,
  vaultImportFile,
  vaultReadText,
  vaultSecureDeleteTemp,
} from "../security/vault";
import type { DocumentPage, ExtractedCandidate, ImportResult } from "../shared/types";
import type {
  DocumentCapabilities,
  OcrLine,
  OcrResult,
  PdfExtractResult,
  PreprocessImageResult,
  RenderPdfPageResult,
} from "../../modules/document-processing/src/index";

declare const require: (id: string) => unknown;

function optionalRequire<T>(load: () => unknown): T | null {
  // Metro requires static literal require() calls; callers pass a thunk
  // containing one, e.g. optionalRequire(() => require("expo-sqlite")).
  try {
    if (typeof require !== "function") return null;
    return load() as T;
  } catch {
    return null;
  }
}

/** Image/text import cap (bridge DOCUMENT_CAPS.maxImageBytes). */
export const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
/** PDF import cap (bridge DOCUMENT_CAPS.maxPdfBytes). */
export const MAX_PDF_IMPORT_BYTES = 50 * 1024 * 1024;
export const MAX_IMPORT_PAGES = 100;
/** Per-page pixel cap for rendered/OCR pages (DOCUMENT_CAPS.maxPixelsPerPage). */
export const MAX_PAGE_PIXELS = 12_000_000;

const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/heic",
  "image/heif",
  "text/plain",
]);

/**
 * Detect MIME type from magic bytes. Returns null when unrecognized.
 * PDF %PDF, JPEG FFD8FF, PNG 89504E47, HEIC/HEIF ftyp box brands,
 * otherwise printable-text heuristic for text/plain.
 */
export function detectMimeFromMagic(bytes: Uint8Array): string | null {
  if (bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return "application/pdf"; // %PDF
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.length >= 12) {
    const boxType = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    if (boxType === "ftyp") {
      const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
      if (["heic", "heix", "hevc", "hevx"].includes(brand)) return "image/heic";
      if (["mif1", "mif2", "heif", "msf1"].includes(brand)) return "image/heif";
    }
  }
  if (bytes.length > 0) {
    const sample = bytes.slice(0, 1024);
    let printable = 0;
    for (const byte of sample) {
      if (byte === 0x09 || byte === 0x0a || byte === 0x0d || (byte >= 0x20 && byte < 0x7f) || byte >= 0x80) {
        printable++;
      }
    }
    if (printable / sample.length > 0.95) return "text/plain";
  }
  return null;
}

interface FileSystemModule {
  getInfoAsync(uri: string): Promise<{ exists: boolean; size?: number }>;
  readAsStringAsync(uri: string, options?: { encoding?: string; length?: number; position?: number }): Promise<string>;
  EncodingType: { Base64: string; UTF8: string };
}

async function readHeadBytes(uri: string, count = 1024): Promise<Uint8Array | null> {
  const fs =
    optionalRequire<FileSystemModule>(() => require("expo-file-system/legacy")) ??
    optionalRequire<FileSystemModule>(() => require("expo-file-system"));
  if (fs && !uri.startsWith("blob:") && !uri.startsWith("data:")) {
    try {
      const base64 = await fs.readAsStringAsync(uri, {
        encoding: fs.EncodingType.Base64,
        length: count,
        position: 0,
      });
      const binary = atobSafe(base64);
      return binary;
    } catch {
      return null;
    }
  }
  const fetchFn = (globalThis as {
    fetch?: (u: string) => Promise<{ arrayBuffer(): Promise<ArrayBuffer> }>;
  }).fetch;
  if (fetchFn) {
    try {
      const response = await fetchFn(uri);
      return new Uint8Array(await response.arrayBuffer()).slice(0, count);
    } catch {
      return null;
    }
  }
  return null;
}

function atobSafe(base64: string): Uint8Array {
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, "");
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64.indexOf(clean[i]);
    const b = B64.indexOf(clean[i + 1] ?? "=");
    const c = clean[i + 2] === "=" || clean[i + 2] === undefined ? -1 : B64.indexOf(clean[i + 2]);
    const d = clean[i + 3] === "=" || clean[i + 3] === undefined ? -1 : B64.indexOf(clean[i + 3]);
    out.push(((a << 2) | (b >> 4)) & 0xff);
    if (c >= 0) out.push((((b & 0x0f) << 4) | (c >> 2)) & 0xff);
    if (d >= 0) out.push((((c & 0x03) << 6) | d) & 0xff);
  }
  return new Uint8Array(out);
}

export async function validateImport(input: {
  uri: string;
  name: string;
  mimeType?: string;
  size?: number;
}): Promise<{ ok: boolean; reason?: string; mimeType: string }> {
  let size = input.size;
  if (size === undefined) {
    const fs =
      optionalRequire<FileSystemModule>(() => require("expo-file-system/legacy")) ??
      optionalRequire<FileSystemModule>(() => require("expo-file-system"));
    if (fs) {
      try {
        const info = await fs.getInfoAsync(input.uri);
        if (info.exists && typeof info.size === "number") size = info.size;
      } catch { /* size unknown; post-import check still applies */ }
    }
  }
  const head = await readHeadBytes(input.uri);
  const detected = head ? detectMimeFromMagic(head) : null;
  const declared = input.mimeType?.split(";")[0].trim().toLowerCase();
  const mimeType = detected ?? declared ?? "application/octet-stream";

  const sizeCap = mimeType === "application/pdf" ? MAX_PDF_IMPORT_BYTES : MAX_IMPORT_BYTES;
  if (size !== undefined && size > sizeCap) {
    return {
      ok: false,
      reason: `File is larger than the ${Math.round(sizeCap / (1024 * 1024))} MB import limit.`,
      mimeType,
    };
  }

  if (detected && declared && detected !== declared) {
    // Magic bytes win over a spoofed/renamed declaration.
    if (!ALLOWED_MIME_TYPES.has(detected)) {
      return { ok: false, reason: "This file type is not supported.", mimeType: detected };
    }
    return { ok: true, mimeType: detected };
  }
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    return {
      ok: false,
      reason: "Only PDF, JPEG, PNG, HEIC, or plain-text documents can be imported.",
      mimeType,
    };
  }
  return { ok: true, mimeType };
}

/* ---------------- native OCR / PDF extraction (bridge) ---------------- */

interface DocumentProcessingBridge {
  isDocumentProcessingAvailable(): boolean;
  getDocumentCapabilities(): Promise<DocumentCapabilities>;
  recognizeText(
    imagePath: string,
    options?: { language?: string; page?: number },
  ): Promise<OcrResult>;
  extractPdfText(pdfPath: string): Promise<PdfExtractResult>;
  renderPdfPage(
    pdfPath: string,
    page: number,
    outputPath: string,
    maxPixels?: number,
  ): Promise<RenderPdfPageResult>;
  preprocessImage(
    inputPath: string,
    outputPath: string,
    maxDimension?: number,
  ): Promise<PreprocessImageResult>;
}

let cachedBridge: DocumentProcessingBridge | null | undefined;

function documentProcessing(): DocumentProcessingBridge | null {
  if (cachedBridge !== undefined) return cachedBridge;
  const mod = optionalRequire<DocumentProcessingBridge>(() => require("../../modules/document-processing/src/index"));
  cachedBridge =
    mod &&
    typeof mod.isDocumentProcessingAvailable === "function" &&
    typeof mod.recognizeText === "function" &&
    typeof mod.extractPdfText === "function" &&
    typeof mod.renderPdfPage === "function" &&
    typeof mod.preprocessImage === "function"
      ? mod
      : null;
  return cachedBridge;
}

/** Test/dev hook: forget the cached bridge lookup. */
export function resetDocumentProcessingCache(): void {
  cachedBridge = undefined;
}

export function isOcrAvailable(): boolean {
  try {
    return documentProcessing()?.isDocumentProcessingAvailable() ?? false;
  } catch {
    return false;
  }
}

function plainPath(uri: string): string {
  return uri.startsWith("file://") ? decodeURIComponent(uri.slice("file://".length)) : uri;
}

function isPlainFilePath(path: string): boolean {
  return path.startsWith("file://") || path.startsWith("/");
}

/**
 * Plaintext file the native module can read. The vault copy is an
 * encrypted `.mdvault` container (Team B architecture) or an in-memory
 * synthetic file — neither can be read by the native module, so extraction
 * reads the sandbox source file from the picker/camera. Returns null when
 * the source is not a plain path (e.g. `content://` or web blob); the
 * caller then decrypts the vault container to a short-lived temp file.
 */
function extractionSourcePath(sourceUri: string, vaultPath: string): string | null {
  void vaultPath; // encrypted container / memory path: never a native input
  if (isPlainFilePath(sourceUri)) return plainPath(sourceUri);
  return null;
}

interface TempFileSystemModule {
  cacheDirectory?: string | null;
  makeDirectoryAsync(uri: string, options?: { intermediates?: boolean }): Promise<void>;
  deleteAsync(uri: string, options?: { idempotent?: boolean }): Promise<void>;
}

function tempFileSystem(): TempFileSystemModule | null {
  // SDK 54+ moved the classic API to expo-file-system/legacy. Accept a
  // candidate only when it actually exposes the classic surface.
  const loaders = [
    () => require("expo-file-system/legacy"),
    () => require("expo-file-system"),
  ];
  for (const load of loaders) {
    const fs = optionalRequire<TempFileSystemModule>(load);
    if (
      fs &&
      typeof fs.cacheDirectory === "string" &&
      fs.cacheDirectory.length > 0 &&
      typeof fs.makeDirectoryAsync === "function" &&
      typeof fs.deleteAsync === "function"
    ) {
      return fs;
    }
  }
  return null;
}

/** Temp output path inside the app cache (sandbox) for rendered/preprocessed pages. */
async function tempOutputPath(documentId: string, fileName: string): Promise<string | null> {
  const fs = tempFileSystem();
  if (!fs?.cacheDirectory) return null;
  const dir = `${fs.cacheDirectory}medora-ocr/`;
  try {
    await fs.makeDirectoryAsync(dir, { intermediates: true });
  } catch {
    /* directory may already exist */
  }
  return plainPath(`${dir}${documentId}-${fileName}`);
}

async function deleteTempFile(path: string): Promise<void> {
  const fs = tempFileSystem();
  if (!fs) return;
  try {
    await fs.deleteAsync(path, { idempotent: true });
  } catch {
    /* best-effort cleanup of a page image that contains document content */
  }
}

/** Bridge error codes that reject the import instead of degrading to manual entry. */
const IMPORT_REJECT_CODES: ReadonlySet<string> = new Set([
  "file_too_large",
  "too_many_pages",
  "image_too_large",
]);

function isImportRejectError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && IMPORT_REJECT_CODES.has(code);
}

/* ---------------- lab text parser (pure) ---------------- */

/**
 * Parse lab-report text lines into candidates. Pure and unit-testable.
 *
 * Supported line shapes (range optional, only when printed):
 *   HbA1c 7.8 % 4.0-5.6
 *   Fasting Glucose: 142 mg/dL (70 - 99)
 *   Creatinine 0,9 mg/dL [0,5-1,1]        (comma decimals)
 *   CRP < 0.5 mg/L 0.0-1.0                 (< > qualifiers: numeric value is
 *                                           captured, qualifier preserved in
 *                                           sourceText, confidence lowered)
 *   WBC 7,200 /uL 4,000-11,000             (comma thousands: exactly 3 digits
 *                                           after the comma = separator)
 * Lines without a recognizable unit are skipped — a bare number is never
 * guessed into a medical value.
 */
export function parseLabText(text: string, page = 0): ExtractedCandidate[] {
  const candidates: ExtractedCandidate[] = [];
  const numberPattern = String.raw`[<>≤≥]?\s*-?\d+(?:[.,]\d+)?`;
  const unitPattern = String.raw`[A-Za-zµμ%][A-Za-z0-9µμ%/^.*+-]*|\/[A-Za-z]+|10\^\d+\/[A-Za-z]+`;
  const linePattern = new RegExp(
    String.raw`^(.+?)[\s:]+(${numberPattern})\s*(${unitPattern})(?:\s*(?:\(|\[|ref(?:erence)?\s*(?:range)?\s*:?)?\s*(-?\d+(?:[.,]\d+)?)\s*(?:-|–|—|to)\s*(-?\d+(?:[.,]\d+)?)\s*(?:\)|\])?)?\s*$`,
    "i",
  );

  const parseNumber = (raw: string): number => {
    const cleaned = raw.replace(/[<≤>≥\s]/g, "");
    // Comma rules: 1-2 digits after comma = decimal comma (0,9 / 5,25);
    // exactly 3 digits = thousands separator (7,200).
    if (/^-?\d+,\d{3}$/.test(cleaned)) return Number(cleaned.replace(",", ""));
    return Number(cleaned.replace(",", "."));
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/^[\s•\-*·]+/, "").trim();
    if (line.length < 4) continue;
    const match = linePattern.exec(line);
    if (!match) continue;
    const name = match[1].replace(/[:\s]+$/, "").trim();
    // Reject names that are mostly digits/punctuation (headers, dates).
    if (!/[A-Za-z]{2,}/.test(name) || name.length > 60) continue;
    const value = parseNumber(match[2]);
    if (!Number.isFinite(value)) continue;
    const unit = match[3].trim();
    const hasQualifier = /[<≤>≥]/.test(match[2]);
    const referenceLow = match[4] !== undefined ? parseNumber(match[4]) : undefined;
    const referenceHigh = match[5] !== undefined ? parseNumber(match[5]) : undefined;
    candidates.push({
      tempId: `candidate-${page}-${candidates.length}`,
      name,
      value,
      unit,
      referenceLow: Number.isFinite(referenceLow) ? referenceLow : undefined,
      referenceHigh: Number.isFinite(referenceHigh) ? referenceHigh : undefined,
      page,
      sourceText: line,
      confidence: hasQualifier ? 0.6 : referenceLow !== undefined ? 0.9 : 0.75,
    });
  }
  return candidates;
}

/* ---------------- import + confirm ---------------- */

export async function importDocument(input: {
  uri: string;
  name: string;
  mimeType?: string;
  size?: number;
  patientScope: string;
  kind: DocumentRecord["kind"];
  /** OCR language to request, e.g. "en" or "ar". Default "en". */
  language?: string;
}): Promise<ImportResult> {
  const validation = await validateImport(input);
  if (!validation.ok) {
    throw new Error(validation.reason ?? "This file cannot be imported.");
  }
  const documentId = newId();
  const vault = await vaultImportFile(input.uri, documentId);
  const sizeCap =
    validation.mimeType === "application/pdf" ? MAX_PDF_IMPORT_BYTES : MAX_IMPORT_BYTES;
  if (vault.bytes > sizeCap) {
    await vaultDelete(vault.vaultPath).catch(() => undefined);
    throw new Error("File is larger than the import limit.");
  }

  const language = input.language ?? "en";
  const bridge = isOcrAvailable() ? documentProcessing() : null;
  let sourcePath = extractionSourcePath(input.uri, vault.vaultPath);
  // Source is not a plain sandbox path (e.g. content://): decrypt the vault
  // container to a short-lived temp plaintext file for extraction, and
  // secure-delete it in the finally below. Null in the fallback (synthetic
  // only) — extraction then honestly degrades to manual entry.
  let decryptedTempPath: string | null = null;
  if (!sourcePath && bridge && validation.mimeType !== "text/plain") {
    decryptedTempPath = await vaultDecryptToTemp(vault.vaultPath).catch(() => null);
    if (decryptedTempPath) sourcePath = plainPath(decryptedTempPath);
  }
  let ocrAvailable = false;
  const pages: DocumentPage[] = [];
  const candidates: ExtractedCandidate[] = [];
  // Source span per candidate, index-aligned with `candidates`, when the
  // bridge reported line geometry for the candidate's printed line.
  const candidateSpans: (Observation["sourceSpan"] | undefined)[] = [];

  const addPage = (
    pageIndex: number,
    text?: string,
    width?: number,
    height?: number,
    lines: OcrLine[] = [],
  ) => {
    pages.push({
      id: newId(),
      documentId,
      pageIndex,
      vaultPath: vault.vaultPath,
      ocrText: text,
      width,
      height,
    });
    if (!text) return;
    const lineByText = new Map<string, OcrLine>();
    for (const line of lines) {
      const key = line.text.trim().toLowerCase();
      if (key && !lineByText.has(key)) lineByText.set(key, line);
    }
    for (const candidate of parseLabText(text, pageIndex)) {
      const line = lineByText.get(candidate.sourceText.trim().toLowerCase());
      if (line && line.confidence !== null && candidate.confidence !== undefined) {
        candidate.confidence = Math.min(candidate.confidence, line.confidence);
      }
      candidates.push(candidate);
      candidateSpans.push(
        line
          ? {
              page: pageIndex,
              x: line.bbox.x,
              y: line.bbox.y,
              width: line.bbox.width,
              height: line.bbox.height,
              text: candidate.sourceText,
            }
          : undefined,
      );
    }
  };

  /** OCR one image file; returns false when Arabic OCR is unsupported here. */
  const ocrImageFile = async (
    imagePath: string,
    pageIndex: number,
  ): Promise<boolean> => {
    if (!bridge) return false;
    const result = await bridge.recognizeText(imagePath, {
      language,
      page: pageIndex,
    });
    if (result.arabicUnsupported) return false;
    const page = result.pages.find((p) => p.page === pageIndex) ?? result.pages[0];
    const lines = (page?.blocks ?? []).flatMap((block) => block.lines);
    addPage(pageIndex, page?.text, page?.width, page?.height, lines);
    return true;
  };

  try {
    if (validation.mimeType === "text/plain") {
      const text = await vaultReadText(vault.vaultPath);
      ocrAvailable = true; // text layer read directly; no OCR needed
      addPage(0, text ?? undefined);
    } else if (validation.mimeType === "application/pdf" && bridge && sourcePath) {
      const result = await bridge.extractPdfText(sourcePath);
      if (result.pageCount > MAX_IMPORT_PAGES || result.pages.length > MAX_IMPORT_PAGES) {
        throw Object.assign(new Error(`PDF has more than ${MAX_IMPORT_PAGES} pages.`), {
          code: "too_many_pages",
        });
      }
      let extractedAnyPage = false;
      for (const page of result.pages) {
        const needsOcr =
          page.needsOcr || !page.hasText || !result.textExtractionSupported;
        if (!needsOcr) {
          // width/height are PDF points here, not pixels: no pixel cap.
          addPage(page.page, page.text, page.width, page.height, page.lines);
          extractedAnyPage = true;
          continue;
        }
        // Scanned page, or Android (no text layer): render + OCR.
        const renderedPath = await tempOutputPath(
          documentId,
          `page-${page.page}.png`,
        );
        if (!renderedPath) {
          addPage(page.page, undefined, page.width, page.height);
          continue;
        }
        let renderedOutputPath: string | null = null;
        try {
          const rendered = await bridge.renderPdfPage(
            sourcePath,
            page.page,
            renderedPath,
            MAX_PAGE_PIXELS,
          );
          if (rendered.width * rendered.height > MAX_PAGE_PIXELS) {
            throw Object.assign(
              new Error("A page image exceeds the maximum supported resolution."),
              { code: "image_too_large" },
            );
          }
          renderedOutputPath = rendered.outputPath;
          if (await ocrImageFile(rendered.outputPath, page.page)) {
            extractedAnyPage = true;
          } else if (!pages.some((p) => p.pageIndex === page.page)) {
            // Arabic OCR unsupported on this device: page kept for
            // manual entry, no text invented.
            addPage(page.page, undefined, page.width, page.height);
          }
        } catch (error) {
          if (isImportRejectError(error)) throw error;
          // This page could not be rendered/OCR'd; keep it for manual
          // entry instead of losing the whole document.
          if (!pages.some((p) => p.pageIndex === page.page)) {
            addPage(page.page, undefined, page.width, page.height);
          }
        } finally {
          await deleteTempFile(renderedPath);
          if (renderedOutputPath && renderedOutputPath !== renderedPath) {
            await deleteTempFile(renderedOutputPath);
          }
        }
      }
      ocrAvailable = extractedAnyPage;
    } else if (validation.mimeType.startsWith("image/") && bridge && sourcePath) {
      // Preprocess first (downscale, bake orientation, strip EXIF/GPS by
      // re-encoding). If preprocessing is unavailable for this file, OCR
      // the original on-device rather than failing the import.
      let ocrPath = sourcePath;
      let preprocessedOutputPath: string | null = null;
      const preprocessedPath = await tempOutputPath(documentId, "preprocessed.jpg");
      if (preprocessedPath) {
        try {
          const preprocessed = await bridge.preprocessImage(
            sourcePath,
            preprocessedPath,
          );
          ocrPath = preprocessed.outputPath;
          preprocessedOutputPath = preprocessed.outputPath;
        } catch (error) {
          if (isImportRejectError(error)) throw error;
          ocrPath = sourcePath;
        }
      }
      try {
        ocrAvailable = await ocrImageFile(ocrPath, 0);
      } finally {
        if (preprocessedPath) await deleteTempFile(preprocessedPath);
        if (preprocessedOutputPath && preprocessedOutputPath !== preprocessedPath) {
          await deleteTempFile(preprocessedOutputPath);
        }
      }
    } else {
      // No OCR on this build/device, or no readable plaintext source:
      // manual-entry path. Document is stored, no candidates invented.
      ocrAvailable = false;
      addPage(0, undefined);
    }
  } catch (error) {
    if (decryptedTempPath) {
      await vaultSecureDeleteTemp(decryptedTempPath).catch(() => undefined);
      decryptedTempPath = null;
    }
    if (isImportRejectError(error)) {
      await vaultDelete(vault.vaultPath).catch(() => undefined);
      throw error instanceof Error
        ? error
        : new Error("This file exceeds the import limits.");
    }
    // Extraction failed (corrupt document, unsupported language, IO):
    // the document still imports as pending for manual entry.
    ocrAvailable = false;
    if (pages.length === 0) addPage(0, undefined);
  }
  if (decryptedTempPath) {
    await vaultSecureDeleteTemp(decryptedTempPath).catch(() => undefined);
    decryptedTempPath = null;
  }
  if (pages.length === 0) addPage(0, undefined);
  pages.sort((a, b) => a.pageIndex - b.pageIndex);

  const document: DocumentRecord = {
    id: documentId,
    patientScope: input.patientScope,
    kind: input.kind,
    title: input.name,
    mimeType: validation.mimeType,
    pageCount: Math.min(pages.length, MAX_IMPORT_PAGES),
    vaultPath: vault.vaultPath,
    sha256: vault.sha256,
    importedAt: nowIso(),
    extractionState: candidates.length > 0 ? "extracted" : "pending",
  };
  await repositories.insertDocument(document, pages);

  if (candidates.length > 0) {
    // Persist as unconfirmed; confirmation is a separate explicit user step.
    await repositories.insertObservations(
      candidates.map((c, i) =>
        candidateToObservation(
          c,
          documentId,
          input.patientScope,
          "unconfirmed",
          candidateSpans[i],
        ),
      ),
    );
  }
  return { document, pages, candidates, ocrAvailable };
}

function candidateToObservation(
  candidate: ExtractedCandidate,
  documentId: string,
  patientScope: string,
  validationState: Observation["validationState"],
  sourceSpan?: Observation["sourceSpan"],
): Observation {
  return {
    id: newId(),
    patientScope,
    documentId,
    name: candidate.name,
    value: candidate.value,
    unit: candidate.unit,
    referenceLow: candidate.referenceLow,
    referenceHigh: candidate.referenceHigh,
    provenance: validationState === "confirmed" ? "ocr_confirmed" : "imported",
    validationState,
    sourceSpan: sourceSpan ?? {
      page: candidate.page,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      text: candidate.sourceText,
    },
  };
}

/**
 * Persist user-confirmed candidates as confirmed observations and mark the
 * document confirmed. Matches the unconfirmed rows created at import when
 * present (same name/value/unit), otherwise inserts fresh confirmed rows.
 */
export async function confirmCandidates(input: {
  documentId: string;
  patientScope: string;
  candidates: ExtractedCandidate[];
}): Promise<Observation[]> {
  const existing = await repositories.listObservationsForDocument(input.documentId);
  const confirmed: Observation[] = [];
  for (const candidate of input.candidates) {
    const match = existing.find(
      (o) =>
        o.patientScope === input.patientScope &&
        o.validationState === "unconfirmed" &&
        o.name.toLowerCase() === candidate.name.toLowerCase() &&
        o.value === candidate.value &&
        o.unit === candidate.unit,
    );
    if (match) {
      const updated = await repositories.confirmObservation(match.id, {
        name: candidate.name,
        value: candidate.value,
        unit: candidate.unit,
        referenceLow: candidate.referenceLow,
        referenceHigh: candidate.referenceHigh,
      });
      if (updated) confirmed.push(updated);
    } else {
      const observation = candidateToObservation(
        candidate,
        input.documentId,
        input.patientScope,
        "confirmed",
      );
      await repositories.insertObservations([observation]);
      confirmed.push(observation);
    }
  }
  await repositories.updateDocumentState(input.documentId, "confirmed");
  return confirmed;
}
