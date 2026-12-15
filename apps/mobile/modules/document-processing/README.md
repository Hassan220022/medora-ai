# medora-document-processing

On-device document pipeline for Medora AI (PRD §5). No cloud OCR, no cloud
speech, no silent downloads. Extracted text is untrusted data (prompt
injection in a document is data, not instructions) and OCR values require
user confirmation in the app layer before any explanation.

## Pipeline

1. **Validate import** (pure TS, `validateImportCandidate`): magic-byte MIME
   detection (PDF/JPEG/PNG/HEIC/WebP), claimed-vs-actual MIME cross-check,
   size caps. Never trust extension or picker MIME.
2. **Copy into vault** via `medora-secure-vault` (app layer), then decrypt to
   a sandbox temp only for processing; delete temps after use.
3. **Extract**: iOS PDFKit text layer per page with line spans; pages without
   text are flagged `needsOcr`. Android: render page → OCR (see limitation).
4. **OCR**: iOS Vision `VNRecognizeTextRequest` (accurate, language
   correction off so numbers/drug names are not silently altered); Android
   ML Kit bundled Latin recognizer. Results carry normalized top-left
   bounding boxes + confidence (null where the engine reports none) so the
   app can build `Observation.sourceSpan {page,x,y,width,height,text}` via
   `sourceSpanFromLine`.
5. **Confirm** (app layer): user confirms/corrects values; deterministic
   range checks only; never infer missing ranges or values.

## Caps (enforced in TS and again natively)

| Limit | Value |
|---|---|
| PDF size | 50 MB |
| Image size | 25 MB |
| PDF pages | 100 (rejected, not truncated) |
| Pixels per rendered page | 12 MP |
| Imported image pixels | 50 MP (header-checked before decode) |
| Preprocessed longest edge | 4096 px |
| Audio | 16 kHz mono PCM16 WAV, max 30 s |

## Arabic OCR — honest status

- **Android**: bundled ML Kit recognizer is Latin-script. Arabic requests
  resolve with `arabicUnsupported: true` and empty pages. The app must offer
  manual correction / text import. Do not add the unbundled Play Services
  recognizer or a cloud OCR fallback without a new product/privacy decision.
- **iOS**: Vision language support is queried at runtime
  (`supportedRecognitionLanguages`). Arabic is used only when Vision
  explicitly lists an `ar` language on that OS/device; otherwise the same
  `arabicUnsupported` result. Arabic printed/handwritten accuracy still
  needs the clinical evaluation corpus before the Arabic UI gate opens.

## Android PDF text limitation

The Android framework (`PdfRenderer`) rasterizes pages; it has no text-layer
API. `extractPdfText` therefore returns `textExtractionSupported: false`,
per-page dimensions, and `needsOcr: true` for every page — the complete
supported path is render → OCR → confirm. A text extractor (e.g.
PDFBox-Android) needs the dedicated compatibility/security/license spike the
PRD requires (§3); `PdfTextExtractor` in `PdfService.kt` is the single
adapter seam for it. Empty text is never presented as a blank document.

## Images & audio

- `preprocessImage`: header pixel-cap check, sampled decode, EXIF orientation
  baked into pixels, downscale, re-encode with **no metadata** (EXIF/GPS/
  maker notes/thumbnails stripped). No unencrypted thumbnails are cached by
  this module.
- Audio: 16 kHz mono 16-bit PCM WAV only, 30 s hard cap, header verified on
  iOS / written explicitly on Android. iOS recordings are backup-excluded
  with complete file protection. App owns consent, permission UX
  (`NSMicrophoneUsageDescription`, `RECORD_AUDIO`), and deleting recordings
  after inference. VisionKit document scanning is app-layer UI; this module
  only reports `visionKitAvailable`.

## App integration requirements

- Paths must be inside the app sandbox (enforced); process vault-decrypted
  temps, then secure-delete them via the secure-vault module.
- Keep original document in the vault for verification against OCR output.
- Treat all extracted text as data in prompts (source IDs, schema
  validation, abstention on invalid output — contracts/policy packages).

## Verification limits

No Xcode/Android SDK in the authoring environment: Swift/Kotlin are
compilable-in-principle against documented Vision/PDFKit/ImageIO/
AVFoundation and ML Kit/PdfRenderer/Bitmap/AudioRecord APIs, with vendor
error types isolated in `documentError(...)` adapters. TS validation/geometry
is unit-tested (`node --test src/__tests__/*.test.ts`). Required before
release: real-device OCR accuracy corpus (incl. Arabic on iOS), PDF text/
render tests (scanned, encrypted, 100+ pages, oversized), EXIF-strip
verification, WAV format verification into the audio model, and ML Kit
bundled-model APK size / 16 KB page-size checks.
