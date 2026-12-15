import assert from "node:assert/strict";
// Jest global test() — unified runner, see jest.config.js.
import {
  bboxFromBottomLeft,
  bboxFromPixels,
  detectMimeFromMagic,
  DOCUMENT_CAPS,
  isArabicLanguage,
  normalizeBbox,
  sourceSpanFromLine,
  validateAudioDurationMs,
  validateImportCandidate,
  validatePageCount,
  validatePixelCount,
} from "../validation.ts";
import { DocumentProcessingError } from "../types.ts";

const PDF_HEADER = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const JPEG_HEADER = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP_HEADER = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
]);
const HEIC_HEADER = new Uint8Array([
  0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
]);

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof DocumentProcessingError);
    return e.code;
  }
  throw new Error("expected throw");
}

test("magic-byte detection for supported types, null otherwise", () => {
  assert.equal(detectMimeFromMagic(PDF_HEADER), "application/pdf");
  assert.equal(detectMimeFromMagic(JPEG_HEADER), "image/jpeg");
  assert.equal(detectMimeFromMagic(PNG_HEADER), "image/png");
  assert.equal(detectMimeFromMagic(WEBP_HEADER), "image/webp");
  assert.equal(detectMimeFromMagic(HEIC_HEADER), "image/heic");
  assert.equal(detectMimeFromMagic(new Uint8Array([0x4d, 0x5a, 0x90, 0])), null); // MZ exe
  assert.equal(detectMimeFromMagic(new Uint8Array([])), null);
});

test("import validation enforces caps and claimed-vs-actual MIME", () => {
  assert.deepEqual(
    validateImportCandidate({ claimedMimeType: "application/pdf", sizeBytes: 1024, headerBytes: PDF_HEADER }),
    { mimeType: "application/pdf", sizeBytes: 1024 },
  );
  assert.equal(
    codeOf(() => validateImportCandidate({
      sizeBytes: DOCUMENT_CAPS.maxPdfBytes + 1, headerBytes: PDF_HEADER,
    })),
    "file_too_large",
  );
  assert.equal(
    codeOf(() => validateImportCandidate({
      sizeBytes: DOCUMENT_CAPS.maxImageBytes + 1, headerBytes: JPEG_HEADER,
    })),
    "file_too_large",
  );
  // Renamed executable claiming to be a PDF.
  assert.equal(
    codeOf(() => validateImportCandidate({
      claimedMimeType: "application/pdf", sizeBytes: 100,
      headerBytes: new Uint8Array([0x4d, 0x5a, 0x90, 0]),
    })),
    "unsupported_mime",
  );
  // Real JPEG mislabelled as PDF.
  assert.equal(
    codeOf(() => validateImportCandidate({
      claimedMimeType: "application/pdf", sizeBytes: 100, headerBytes: JPEG_HEADER,
    })),
    "magic_mismatch",
  );
  assert.equal(
    codeOf(() => validateImportCandidate({ sizeBytes: 0, headerBytes: PDF_HEADER })),
    "invalid_argument",
  );
});

test("page and pixel caps", () => {
  validatePageCount(1);
  validatePageCount(DOCUMENT_CAPS.maxPages);
  assert.equal(codeOf(() => validatePageCount(0)), "corrupt_document");
  assert.equal(codeOf(() => validatePageCount(DOCUMENT_CAPS.maxPages + 1)), "too_many_pages");
  validatePixelCount(2480, 3508, "page");
  assert.equal(codeOf(() => validatePixelCount(6000, 4000, "page")), "image_too_large");
  assert.equal(codeOf(() => validatePixelCount(0, 100, "image")), "corrupt_document");
});

test("audio duration is capped at 30s", () => {
  assert.equal(validateAudioDurationMs(10_000), 10_000);
  assert.equal(validateAudioDurationMs(120_000), 30_000);
  assert.equal(codeOf(() => validateAudioDurationMs(0)), "invalid_argument");
});

test("bbox normalization clamps into unit square", () => {
  assert.deepEqual(normalizeBbox({ x: -0.5, y: 0.2, width: 2, height: 0.5 }),
    { x: 0, y: 0.2, width: 1, height: 0.5 });
  const clamped = normalizeBbox({ x: 0.9, y: 0.9, width: 0.5, height: 0.5 });
  assert.equal(clamped.x, 0.9);
  assert.ok(Math.abs(clamped.width - 0.1) < 1e-9 && Math.abs(clamped.height - 0.1) < 1e-9);
});

test("pixel bbox (ML Kit) converts to normalized top-left", () => {
  assert.deepEqual(bboxFromPixels(100, 50, 300, 150, 1000, 500),
    { x: 0.1, y: 0.1, width: 0.2, height: 0.2 });
});

test("bottom-left bbox (Vision/PDFKit) flips to top-left", () => {
  // Box occupying bottom-left quarter in Vision coords is top-left y=0.75.
  assert.deepEqual(bboxFromBottomLeft({ x: 0, y: 0, width: 0.5, height: 0.25 }),
    { x: 0, y: 0.75, width: 0.5, height: 0.25 });
  // Full page is invariant.
  assert.deepEqual(bboxFromBottomLeft({ x: 0, y: 0, width: 1, height: 1 }),
    { x: 0, y: 0, width: 1, height: 1 });
});

test("source span matches contracts shape", () => {
  const span = sourceSpanFromLine(2, {
    text: "Glucose 5.4 mmol/L",
    bbox: { x: 0.1, y: 0.2, width: 0.3, height: 0.04 },
    confidence: 0.98,
  });
  assert.deepEqual(span, { page: 2, x: 0.1, y: 0.2, width: 0.3, height: 0.04, text: "Glucose 5.4 mmol/L" });
});

test("arabic language detection", () => {
  assert.equal(isArabicLanguage("ar"), true);
  assert.equal(isArabicLanguage("ar-EG"), true);
  assert.equal(isArabicLanguage("en-US"), false);
});
