package win.medora.documentprocessing

import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Expo module bridge. OCR/PDF/image/audio work lives in the service files;
 * this layer only validates arguments and shapes results. Heavy work runs on
 * Dispatchers.IO. Extracted text is returned as data for user confirmation —
 * never logged, never treated as instructions.
 */
class DocumentProcessingModule : Module() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  private val context
    get() = appContext.reactContext
      ?: throw documentError("unsupported", "React context unavailable.")

  private fun async(promise: Promise, block: () -> Any?) {
    scope.launch {
      try {
        promise.resolve(block())
      } catch (e: Exception) {
        promise.reject(
          if (e is expo.modules.kotlin.exception.CodedException) e
          else documentError("io_error", "Document processing failed.")
        )
      }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("DocumentProcessing")

    Function("isAvailable") { true }

    AsyncFunction("getCapabilities") {
      mapOf<String, Any?>(
        "platform" to "android",
        "ocrEngine" to OcrService.ENGINE,
        // Bundled Latin recognizer; English verified target. Other
        // Latin-script languages are untested, Arabic is unsupported.
        "ocrLanguages" to listOf("en"),
        "arabicOcrSupported" to false,
        "pdfTextExtractionSupported" to PdfService.textExtractionSupported,
        "visionKitAvailable" to false,
        "audioSampleRate" to DocumentCaps.AUDIO_SAMPLE_RATE,
        "maxAudioDurationMs" to DocumentCaps.MAX_AUDIO_DURATION_MS
      )
    }

    AsyncFunction("recognizeText") { imagePath: String, language: String, page: Int, promise: Promise ->
      async(promise) {
        OcrService.recognize(
          context, DocumentPaths.sandboxFile(context, imagePath), language, page
        )
      }
    }

    AsyncFunction("extractPdfText") { pdfPath: String, promise: Promise ->
      async(promise) {
        PdfService.extractText(DocumentPaths.sandboxFile(context, pdfPath))
      }
    }

    AsyncFunction("renderPdfPage") {
      pdfPath: String, page: Int, outputPath: String, maxPixels: Int, promise: Promise ->
      async(promise) {
        PdfService.renderPage(
          DocumentPaths.sandboxFile(context, pdfPath), page,
          DocumentPaths.sandboxFile(context, outputPath), maxPixels
        )
      }
    }

    AsyncFunction("preprocessImage") {
      inputPath: String, outputPath: String, maxDimension: Int, promise: Promise ->
      async(promise) {
        ImagePreprocessor.preprocess(
          DocumentPaths.sandboxFile(context, inputPath),
          DocumentPaths.sandboxFile(context, outputPath), maxDimension
        )
      }
    }

    AsyncFunction("startAudioRecording") { outputPath: String, maxDurationMs: Int ->
      AudioRecorderService.start(
        context, DocumentPaths.sandboxFile(context, outputPath), maxDurationMs
      )
    }

    AsyncFunction("stopAudioRecording") {
      AudioRecorderService.stop()
    }

    AsyncFunction("cancelAudioRecording") {
      AudioRecorderService.cancel()
    }
  }
}
