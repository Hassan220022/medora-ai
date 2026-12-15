/**
 * Pure import-validation and geometry logic. The same caps are enforced again
 * natively before any parser/OCR touches the file (defence in depth against
 * decompression bombs and parser exploits); JS checks exist so the UI can
 * reject early with a clear message.
 */
import {
  DocumentProcessingError,
  type BoundingBox,
  type OcrLine,
  type SourceSpan,
} from "./types";

export const DOCUMENT_CAPS = {
  /** Max imported PDF size: 50 MB. */
  maxPdfBytes: 50 * 1024 * 1024,
  /** Max imported image size: 25 MB. */
  maxImageBytes: 25 * 1024 * 1024,
  /** Max PDF pages processed; larger documents are rejected, not truncated. */
  maxPages: 100,
  /** Max pixels per rendered/OCR page (e.g. 2480x3508 A4 @300dpi ≈ 8.7 MP). */
  maxPixelsPerPage: 12_000_000,
  /** Max pixels in an imported image before preprocessing downscale. */
  maxImagePixels: 50_000_000,
  /** Longest edge after preprocessing / before OCR. */
  maxImageDimension: 4096,
  /** Audio capture cap (PRD: bounded 30 s clips). */
  maxAudioDurationMs: 30_000,
  audioSampleRate: 16_000,
} as const;

export type SupportedMime =
  | "application/pdf"
  | "image/jpeg"
  | "image/png"
  | "image/heic"
  | "image/webp";

const MAGIC_SIGNATURES: readonly { mime: SupportedMime; bytes: number[]; offset?: number }[] = [
  { mime: "application/pdf", bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }, // %PDF-
  { mime: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
  { mime: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  // WebP: "RIFF" .... "WEBP" — checked specially below.
  // HEIC: ftyp box with heic/heix/mif1 brand — checked specially below.
];

/** Detect MIME from magic bytes; never trust the file extension or picker MIME. */
export function detectMimeFromMagic(bytes: Uint8Array): SupportedMime | null {
  for (const sig of MAGIC_SIGNATURES) {
    if (bytes.length >= sig.bytes.length && sig.bytes.every((b, i) => bytes[i] === b)) {
      return sig.mime;
    }
  }
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(4, 8)) === "ftyp") {
    const brand = String.fromCharCode(...bytes.subarray(8, 12));
    if (["heic", "heix", "hevc", "mif1", "mif2", "heim"].includes(brand)) return "image/heic";
  }
  return null;
}

export interface ImportCandidate {
  /** MIME claimed by picker/share sheet, if any. Cross-checked, never trusted. */
  claimedMimeType?: string;
  sizeBytes: number;
  /** First >= 16 bytes of the file. */
  headerBytes: Uint8Array;
}

export interface ValidatedImport {
  mimeType: SupportedMime;
  sizeBytes: number;
}

/**
 * Validate an import candidate against magic bytes and size caps.
 * Throws DocumentProcessingError with a typed code on rejection.
 */
export function validateImportCandidate(candidate: ImportCandidate): ValidatedImport {
  if (!Number.isSafeInteger(candidate.sizeBytes) || candidate.sizeBytes <= 0) {
    throw new DocumentProcessingError("invalid_argument", "Import size must be a positive byte count.");
  }
  const detected = detectMimeFromMagic(candidate.headerBytes);
  if (!detected) {
    throw new DocumentProcessingError(
      "unsupported_mime",
      "Only PDF, JPEG, PNG, HEIC and WebP documents can be imported.",
    );
  }
  if (candidate.claimedMimeType && candidate.claimedMimeType !== detected) {
    // A renamed/mislabelled file is a classic parser-confusion vector.
    throw new DocumentProcessingError(
      "magic_mismatch",
      "File contents do not match its declared type.",
    );
  }
  const cap = detected === "application/pdf" ? DOCUMENT_CAPS.maxPdfBytes : DOCUMENT_CAPS.maxImageBytes;
  if (candidate.sizeBytes > cap) {
    throw new DocumentProcessingError(
      "file_too_large",
      detected === "application/pdf"
        ? "PDF exceeds the 50 MB import limit."
        : "Image exceeds the 25 MB import limit.",
    );
  }
  return { mimeType: detected, sizeBytes: candidate.sizeBytes };
}

export function validatePageCount(pageCount: number): void {
  if (!Number.isSafeInteger(pageCount) || pageCount <= 0) {
    throw new DocumentProcessingError("corrupt_document", "Document has no readable pages.");
  }
  if (pageCount > DOCUMENT_CAPS.maxPages) {
    throw new DocumentProcessingError(
      "too_many_pages",
      `Document has ${pageCount} pages; the limit is ${DOCUMENT_CAPS.maxPages}.`,
    );
  }
}

export function validatePixelCount(width: number, height: number, kind: "page" | "image"): void {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) {
    throw new DocumentProcessingError("corrupt_document", "Invalid image dimensions.");
  }
  const cap = kind === "page" ? DOCUMENT_CAPS.maxPixelsPerPage : DOCUMENT_CAPS.maxImagePixels;
  if (width * height > cap) {
    throw new DocumentProcessingError(
      "image_too_large",
      kind === "page"
        ? "Page render exceeds the pixel limit."
        : "Image exceeds the pixel limit.",
    );
  }
}

export function validateAudioDurationMs(maxDurationMs: number): number {
  if (!Number.isFinite(maxDurationMs) || maxDurationMs <= 0) {
    throw new DocumentProcessingError("invalid_argument", "Recording duration must be positive.");
  }
  return Math.min(Math.floor(maxDurationMs), DOCUMENT_CAPS.maxAudioDurationMs);
}

// MARK: - Bounding-box geometry (all outputs normalized, top-left origin)

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Clamp a normalized box into [0,1] and guarantee non-negative extents. */
export function normalizeBbox(box: BoundingBox): BoundingBox {
  const x = clamp01(box.x);
  const y = clamp01(box.y);
  return {
    x,
    y,
    width: Math.min(clamp01(box.width), 1 - x),
    height: Math.min(clamp01(box.height), 1 - y),
  };
}

/** Pixel-space box (ML Kit) -> normalized top-left box. */
export function bboxFromPixels(
  left: number, top: number, right: number, bottom: number,
  imageWidth: number, imageHeight: number,
): BoundingBox {
  if (!(imageWidth > 0) || !(imageHeight > 0)) {
    throw new DocumentProcessingError("corrupt_document", "Invalid image dimensions.");
  }
  return normalizeBbox({
    x: left / imageWidth,
    y: top / imageHeight,
    width: (right - left) / imageWidth,
    height: (bottom - top) / imageHeight,
  });
}

/**
 * Vision / PDFKit normalized box (bottom-left origin) -> top-left origin.
 * Vision boundingBox and PDF page coordinates are both bottom-left based.
 */
export function bboxFromBottomLeft(box: BoundingBox): BoundingBox {
  return normalizeBbox({
    x: box.x,
    y: 1 - box.y - box.height,
    width: box.width,
    height: box.height,
  });
}

/** Build a contracts-shaped observation source span from an OCR/PDF line. */
export function sourceSpanFromLine(page: number, line: OcrLine): SourceSpan {
  const bbox = normalizeBbox(line.bbox);
  return { page, x: bbox.x, y: bbox.y, width: bbox.width, height: bbox.height, text: line.text };
}

/** True when the requested language is Arabic (any region/script variant). */
export function isArabicLanguage(language: string): boolean {
  return language.toLowerCase().split(/[-_]/)[0] === "ar";
}
