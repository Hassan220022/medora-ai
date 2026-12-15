/**
 * Medora document processing — TS bridge over the native Swift/Kotlin module.
 * On web / Expo Go the native module is absent: calls fail with a typed
 * `unsupported` error instead of silently falling back to cloud OCR/speech.
 * Pure validation helpers (caps, magic bytes, bbox geometry) work everywhere.
 */
import { requireOptionalNativeModule } from "expo-modules-core";
import {
  DocumentProcessingError,
  type AudioCaptureResult,
  type DocumentCapabilities,
  type DocumentProcessingErrorCode,
  type DocumentProcessingNativeModule,
  type OcrOptions,
  type OcrResult,
  type PdfExtractResult,
  type PreprocessImageResult,
  type RenderPdfPageResult,
} from "./types";
import { DOCUMENT_CAPS, validateAudioDurationMs } from "./validation";

export * from "./types";
export * from "./validation";

const native = requireOptionalNativeModule<DocumentProcessingNativeModule>("DocumentProcessing");

const KNOWN_CODES: ReadonlySet<string> = new Set<DocumentProcessingErrorCode>([
  "invalid_argument", "unsupported", "file_too_large", "too_many_pages",
  "image_too_large", "unsupported_mime", "magic_mismatch", "corrupt_document",
  "language_unsupported", "path_outside_sandbox", "microphone_permission_denied",
  "recording_in_progress", "no_recording", "low_storage", "io_error",
  "cancelled", "unknown",
]);

function requireNative(): DocumentProcessingNativeModule {
  if (!native) {
    throw new DocumentProcessingError(
      "unsupported",
      "DocumentProcessing native module is unavailable (development build required). No cloud fallback.",
    );
  }
  return native;
}

async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof DocumentProcessingError) throw error;
    const code = (error as { code?: unknown })?.code;
    const mapped: DocumentProcessingErrorCode =
      typeof code === "string" && KNOWN_CODES.has(code)
        ? (code as DocumentProcessingErrorCode)
        : "unknown";
    throw new DocumentProcessingError(mapped, `Document processing failed (${mapped}).`);
  }
}

export function isDocumentProcessingAvailable(): boolean {
  try {
    return native?.isAvailable() ?? false;
  } catch {
    return false;
  }
}

export function getDocumentCapabilities(): Promise<DocumentCapabilities> {
  return call(() => requireNative().getCapabilities());
}

/**
 * OCR a sandbox image file on device. If Arabic is requested but unsupported,
 * resolves with `arabicUnsupported: true` and empty pages (manual correction
 * path) rather than fabricating text.
 */
export function recognizeText(imagePath: string, options: OcrOptions = {}): Promise<OcrResult> {
  return call(() =>
    requireNative().recognizeText(imagePath, options.language ?? "en", options.page ?? 0),
  );
}

/** Extract the PDF text layer page by page (iOS PDFKit; Android: see README). */
export function extractPdfText(pdfPath: string): Promise<PdfExtractResult> {
  return call(() => requireNative().extractPdfText(pdfPath));
}

/** Render one PDF page to a PNG in the sandbox for OCR. Caller deletes after use. */
export function renderPdfPage(
  pdfPath: string,
  page: number,
  outputPath: string,
  maxPixels: number = DOCUMENT_CAPS.maxPixelsPerPage,
): Promise<RenderPdfPageResult> {
  return call(() =>
    requireNative().renderPdfPage(
      pdfPath, page, outputPath,
      Math.min(maxPixels, DOCUMENT_CAPS.maxPixelsPerPage),
    ),
  );
}

/** Downscale, bake orientation, strip EXIF/GPS by re-encoding. */
export function preprocessImage(
  inputPath: string,
  outputPath: string,
  maxDimension: number = DOCUMENT_CAPS.maxImageDimension,
): Promise<PreprocessImageResult> {
  return call(() =>
    requireNative().preprocessImage(
      inputPath, outputPath,
      Math.min(maxDimension, DOCUMENT_CAPS.maxImageDimension),
    ),
  );
}

/** Start capturing 16 kHz mono 16-bit PCM WAV; auto-stops at the cap (max 30 s). */
export function startAudioRecording(
  outputPath: string,
  maxDurationMs: number = DOCUMENT_CAPS.maxAudioDurationMs,
): Promise<void> {
  const capped = validateAudioDurationMs(maxDurationMs);
  return call(() => requireNative().startAudioRecording(outputPath, capped));
}

export function stopAudioRecording(): Promise<AudioCaptureResult> {
  return call(() => requireNative().stopAudioRecording());
}

export function cancelAudioRecording(): Promise<void> {
  return call(() => requireNative().cancelAudioRecording());
}
