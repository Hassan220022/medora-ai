import ExpoModulesCore
import Foundation

/// Expo module bridge. OCR/PDF/image/audio work lives in the service files;
/// this layer only validates arguments and shapes results. Extracted text is
/// returned as data for user confirmation — never logged, never treated as
/// instructions.
public class DocumentProcessingModule: Module {
  public func definition() -> ModuleDefinition {
    Name("DocumentProcessing")

    Function("isAvailable") { true }

    AsyncFunction("getCapabilities") { () async -> [String: Any] in
      let payload: [String: Any] = [
        "platform": "ios",
        "ocrEngine": "ios_vision",
        "ocrLanguages": OcrService.supportedLanguages(),
        "arabicOcrSupported": OcrService.arabicSupported(),
        "pdfTextExtractionSupported": true,
        "visionKitAvailable": OcrService.visionKitAvailable(),
        "audioSampleRate": DocumentCaps.audioSampleRate,
        "maxAudioDurationMs": DocumentCaps.maxAudioDurationMs,
      ]
      return payload
    }

    AsyncFunction("recognizeText") {
      (imagePath: String, language: String, page: Int) async throws -> [String: Any] in
      let url = try DocumentPaths.sandboxURL(imagePath)
      // Vision perform() blocks; keep it off the module/JS queues.
      let task = Task<[String: Any], Error>.detached(priority: .userInitiated) {
        try OcrService.recognize(imageURL: url, language: language, page: page)
      }
      let payload: [String: Any] = try await task.value
      return payload
    }

    AsyncFunction("extractPdfText") { (pdfPath: String) async throws -> [String: Any] in
      let url = try DocumentPaths.sandboxURL(pdfPath)
      let task = Task<[String: Any], Error>.detached(priority: .userInitiated) {
        try PdfService.extractText(pdfURL: url)
      }
      let payload: [String: Any] = try await task.value
      return payload
    }

    AsyncFunction("renderPdfPage") {
      (pdfPath: String, page: Int, outputPath: String, maxPixels: Int) async throws -> [String: Any] in
      let pdfURL = try DocumentPaths.sandboxURL(pdfPath)
      let outputURL = try DocumentPaths.sandboxURL(outputPath)
      let task = Task<[String: Any], Error>.detached(priority: .userInitiated) {
        try PdfService.renderPage(
          pdfURL: pdfURL, page: page, outputURL: outputURL, maxPixels: maxPixels)
      }
      let payload: [String: Any] = try await task.value
      return payload
    }

    AsyncFunction("preprocessImage") {
      (inputPath: String, outputPath: String, maxDimension: Int) async throws -> [String: Any] in
      let inputURL = try DocumentPaths.sandboxURL(inputPath)
      let outputURL = try DocumentPaths.sandboxURL(outputPath)
      let task = Task<[String: Any], Error>.detached(priority: .userInitiated) {
        try ImagePreprocessor.preprocess(
          inputURL: inputURL, outputURL: outputURL, maxDimension: maxDimension)
      }
      let payload: [String: Any] = try await task.value
      return payload
    }

    AsyncFunction("startAudioRecording") {
      (outputPath: String, maxDurationMs: Int) async throws in
      let url = try DocumentPaths.sandboxURL(outputPath)
      try await AudioRecorderService.shared.start(outputURL: url, maxDurationMs: maxDurationMs)
    }

    AsyncFunction("stopAudioRecording") { () async throws -> [String: Any] in
      let payload: [String: Any] = try AudioRecorderService.shared.stop()
      return payload
    }

    AsyncFunction("cancelAudioRecording") { () async in
      AudioRecorderService.shared.cancel()
    }
  }
}
