/**
 * Document-processing bridge types (application contract, not a vendor API).
 *
 * Pipeline (PRD §5): import -> MIME/magic-byte/size checks -> copy into vault
 * (secure-vault module) -> PDF text extraction or page render + local OCR ->
 * page coordinates/source spans -> user confirmation in the app layer.
 * Extracted text is untrusted data: prompt injection inside a document must
 * be treated as data, never as instructions, by every downstream consumer.
 * OCR values require user confirmation before explanation (app layer).
 *
 * Arabic OCR must not be assumed: Android ML Kit bundled recognizer is Latin
 * script; iOS Vision language support is queried at runtime. When Arabic is
 * requested but unsupported, results carry `arabicUnsupported: true` and no
 * fabricated text — the app offers manual correction / text import instead.
 * No cloud OCR, no cloud speech, ever.
 */

/** Normalized bounding box, top-left origin, all fields in [0, 1]. */
export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrLine {
  text: string;
  bbox: BoundingBox;
  /** 0..1 when the engine reports it; null when it does not (ML Kit lines). */
  confidence: number | null;
}

export interface OcrBlock {
  text: string;
  bbox: BoundingBox;
  confidence: number | null;
  lines: OcrLine[];
}

export interface OcrPage {
  /** Zero-based page index within the source document. */
  page: number;
  /** Source image/page pixel dimensions the bboxes were normalized against. */
  width: number;
  height: number;
  blocks: OcrBlock[];
  /** Reading-order plain text for the page (blocks joined by blank lines). */
  text: string;
}

export interface OcrResult {
  pages: OcrPage[];
  /** Language actually used, BCP-47-ish ("en", "ar", ...). */
  language: string;
  /** "ios_vision" | "android_mlkit_latin" */
  engine: string;
  /** True when Arabic was requested but this device/engine cannot OCR it. */
  arabicUnsupported: boolean;
  warnings: string[];
}

export interface OcrOptions {
  /** Requested language, e.g. "en" or "ar". Default "en". */
  language?: string;
  /** Zero-based page index to stamp on the result. Default 0. */
  page?: number;
}

export interface PdfPageText {
  page: number;
  /** Page size in PDF points. */
  width: number;
  height: number;
  /** Extracted text layer; empty when the page has none / extraction unsupported. */
  text: string;
  hasText: boolean;
  /** True when the app should render this page and OCR it instead. */
  needsOcr: boolean;
  /** Line-level spans with normalized top-left bboxes, when available. */
  lines: OcrLine[];
}

export interface PdfExtractResult {
  pageCount: number;
  pages: PdfPageText[];
  /** False on Android (PdfRenderer rasterizes only; see README adapter note). */
  textExtractionSupported: boolean;
  warnings: string[];
}

export interface RenderPdfPageResult {
  outputPath: string;
  page: number;
  width: number;
  height: number;
  bytes: number;
}

export interface PreprocessImageResult {
  outputPath: string;
  width: number;
  height: number;
  bytes: number;
  /** Always true: output is re-encoded without EXIF/GPS metadata. */
  exifStripped: true;
  /** Orientation from EXIF was baked into pixels before stripping. */
  orientationApplied: boolean;
}

export interface AudioCaptureResult {
  path: string;
  sampleRate: 16000;
  channels: 1;
  bitsPerSample: 16;
  durationMs: number;
  bytes: number;
}

export interface DocumentCapabilities {
  platform: "ios" | "android";
  ocrEngine: string;
  /** Languages the on-device OCR engine reports, e.g. ["en-US", ...]. */
  ocrLanguages: string[];
  /** True only when the engine explicitly reports Arabic support. */
  arabicOcrSupported: boolean;
  pdfTextExtractionSupported: boolean;
  /** iOS VisionKit document scanner availability; false on Android. */
  visionKitAvailable: boolean;
  audioSampleRate: 16000;
  maxAudioDurationMs: 30000;
}

export type DocumentProcessingErrorCode =
  | "invalid_argument"
  | "unsupported"
  | "file_too_large"
  | "too_many_pages"
  | "image_too_large"
  | "unsupported_mime"
  | "magic_mismatch"
  | "corrupt_document"
  | "language_unsupported"
  | "path_outside_sandbox"
  | "microphone_permission_denied"
  | "recording_in_progress"
  | "no_recording"
  | "low_storage"
  | "io_error"
  | "cancelled"
  | "unknown";

export class DocumentProcessingError extends Error {
  readonly code: DocumentProcessingErrorCode;
  constructor(code: DocumentProcessingErrorCode, message: string) {
    super(message);
    this.name = "DocumentProcessingError";
    this.code = code;
  }
}

/**
 * Observation source span shape from @medora/contracts
 * (Observation.sourceSpan). Declared locally so this module has no workspace
 * dependency; keep fields identical to the contract.
 */
export interface SourceSpan {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
}

/** Native module surface implemented identically by Swift and Kotlin. */
export interface DocumentProcessingNativeModule {
  isAvailable(): boolean;
  getCapabilities(): Promise<DocumentCapabilities>;
  recognizeText(imagePath: string, language: string, page: number): Promise<OcrResult>;
  extractPdfText(pdfPath: string): Promise<PdfExtractResult>;
  renderPdfPage(
    pdfPath: string,
    page: number,
    outputPath: string,
    maxPixels: number,
  ): Promise<RenderPdfPageResult>;
  preprocessImage(
    inputPath: string,
    outputPath: string,
    maxDimension: number,
  ): Promise<PreprocessImageResult>;
  startAudioRecording(outputPath: string, maxDurationMs: number): Promise<void>;
  stopAudioRecording(): Promise<AudioCaptureResult>;
  cancelAudioRecording(): Promise<void>;
}
