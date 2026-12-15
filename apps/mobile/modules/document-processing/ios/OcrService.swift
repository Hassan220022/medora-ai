import Foundation
import Vision
#if canImport(VisionKit)
  import VisionKit
#endif

/// On-device OCR via Vision `VNRecognizeTextRequest` (accurate level).
/// Language support is queried at runtime from
/// `supportedRecognitionLanguages(for:revision:)` — Arabic is only claimed
/// when Vision explicitly lists an `ar` language on this OS/device. When
/// Arabic is requested but unsupported, the result carries
/// `arabicUnsupported: true` and no text, so the app can offer manual
/// correction instead of fabricated OCR. Language correction is disabled:
/// it can silently alter drug names, numbers and units in medical reports.
/// VisionKit document scanning (VNDocumentCameraViewController) is a UI
/// presentation owned by the app layer; this module only reports availability.
enum OcrService {
  static func supportedLanguages() -> [String] {
    (try? VNRecognizeTextRequest.supportedRecognitionLanguages(
      for: .accurate, revision: VNRecognizeTextRequest.currentRevision)) ?? []
  }

  static func arabicSupported() -> Bool {
    supportedLanguages().contains { $0.lowercased().hasPrefix("ar") }
  }

  static func visionKitAvailable() -> Bool {
    #if canImport(VisionKit)
      if #available(iOS 16.0, *) {
        return VNDocumentCameraViewController.isSupported
      }
    #endif
    return false
  }

  static func recognize(imageURL: URL, language: String, page: Int) throws -> [String: Any] {
    try DocumentPaths.checkSize(
      imageURL, cap: DocumentCaps.maxImageBytes, message: "Image exceeds the 25 MB limit.")
    let info = try ImageInfo.inspect(imageURL)
    try ImageInfo.checkPixels(
      width: info.width, height: info.height, cap: DocumentCaps.maxImagePixels)

    let requestedArabic = language.lowercased().split(separator: "-").first == "ar"
    let supported = supportedLanguages()
    if requestedArabic && !arabicSupported() {
      return [
        "pages": [[String: Any]](),
        "language": language,
        "engine": "ios_vision",
        "arabicUnsupported": true,
        "warnings": [
          "Arabic OCR is not supported by Vision on this device/OS. "
            + "Offer manual correction or text import; do not fabricate OCR."
        ],
      ]
    }

    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    // Prefer exact supported tag (e.g. en-US, ar-SA); fall back to any tag
    // with the same primary language, then to Vision's default.
    let primary = language.lowercased().split(separator: "-").first.map(String.init) ?? "en"
    if let match = supported.first(where: { $0.lowercased() == language.lowercased() })
      ?? supported.first(where: { $0.lowercased().hasPrefix(primary) })
    {
      request.recognitionLanguages = [match]
    }

    let handler = VNImageRequestHandler(url: imageURL, options: [:])
    do {
      try handler.perform([request])
    } catch {
      throw documentError("io_error", "OCR failed on this image.")
    }

    var blocks: [[String: Any]] = []
    var pageTextParts: [String] = []
    // Vision returns observations in reading order; sort top-to-bottom by
    // flipped y as a stabiliser without reordering same-line items.
    let observations = (request.results ?? []).sorted {
      (1 - $0.boundingBox.origin.y) < (1 - $1.boundingBox.origin.y)
    }
    for observation in observations {
      guard let candidate = observation.topCandidates(1).first else { continue }
      let box = observation.boundingBox
      let bbox = BBox.topLeft(
        x: Double(box.origin.x), y: Double(box.origin.y),
        width: Double(box.width), height: Double(box.height))
      let line: [String: Any] = [
        "text": candidate.string,
        "bbox": bbox,
        "confidence": Double(candidate.confidence),
      ]
      blocks.append([
        "text": candidate.string,
        "bbox": bbox,
        "confidence": Double(candidate.confidence),
        "lines": [line],
      ])
      pageTextParts.append(candidate.string)
    }

    // EXIF orientation swaps effective dimensions for display/OCR space.
    let rotated = [5, 6, 7, 8].contains(info.orientation)
    return [
      "pages": [[
        "page": page,
        "width": rotated ? info.height : info.width,
        "height": rotated ? info.width : info.height,
        "blocks": blocks,
        "text": pageTextParts.joined(separator: "\n"),
      ]],
      "language": language,
      "engine": "ios_vision",
      "arabicUnsupported": false,
      "warnings": [String](),
    ]
  }
}
