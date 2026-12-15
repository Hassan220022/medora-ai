import Foundation
import PDFKit
import UIKit

/// PDF text extraction + page rendering via PDFKit.
/// Pages are processed one at a time under size/page/pixel caps. A page with
/// no text layer is flagged `needsOcr` so the app renders + OCRs it; text is
/// never invented for scanned pages.
enum PdfService {
  static func extractText(pdfURL: URL) throws -> [String: Any] {
    try DocumentPaths.checkSize(
      pdfURL, cap: DocumentCaps.maxPdfBytes, message: "PDF exceeds the 50 MB limit.")
    guard let document = PDFDocument(url: pdfURL) else {
      throw documentError("corrupt_document", "PDF could not be opened (corrupt or password-protected).")
    }
    if document.isLocked {
      throw documentError("corrupt_document", "PDF is password-protected.")
    }
    let pageCount = document.pageCount
    guard pageCount > 0 else {
      throw documentError("corrupt_document", "PDF has no pages.")
    }
    guard pageCount <= DocumentCaps.maxPages else {
      throw documentError(
        "too_many_pages", "PDF has \(pageCount) pages; the limit is \(DocumentCaps.maxPages).")
    }

    var pages: [[String: Any]] = []
    for index in 0..<pageCount {
      guard let page = document.page(at: index) else {
        pages.append([
          "page": index, "width": 0, "height": 0, "text": "",
          "hasText": false, "needsOcr": true, "lines": [[String: Any]](),
        ])
        continue
      }
      let bounds = page.bounds(for: .mediaBox)
      let text = page.string ?? ""
      let hasText = !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      var lines: [[String: Any]] = []
      if hasText, bounds.width > 0, bounds.height > 0,
        let selection = page.selection(for: bounds)
      {
        for lineSelection in selection.selectionsByLine() {
          guard let lineText = lineSelection.string,
            !lineText.trimmingCharacters(in: .whitespaces).isEmpty
          else { continue }
          let rect = lineSelection.bounds(for: page)
          // PDF page coordinates: bottom-left origin, in points.
          let bbox = BBox.topLeft(
            x: Double((rect.origin.x - bounds.origin.x) / bounds.width),
            y: Double((rect.origin.y - bounds.origin.y) / bounds.height),
            width: Double(rect.width / bounds.width),
            height: Double(rect.height / bounds.height))
          lines.append(["text": lineText, "bbox": bbox, "confidence": NSNull()])
        }
      }
      pages.append([
        "page": index,
        "width": Double(bounds.width),
        "height": Double(bounds.height),
        "text": text,
        "hasText": hasText,
        "needsOcr": !hasText,
        "lines": lines,
      ])
    }
    return [
      "pageCount": pageCount,
      "pages": pages,
      "textExtractionSupported": true,
      "warnings": [String](),
    ]
  }

  static func renderPage(
    pdfURL: URL, page index: Int, outputURL: URL, maxPixels: Int
  ) throws -> [String: Any] {
    try DocumentPaths.checkSize(
      pdfURL, cap: DocumentCaps.maxPdfBytes, message: "PDF exceeds the 50 MB limit.")
    guard let document = PDFDocument(url: pdfURL), !document.isLocked else {
      throw documentError("corrupt_document", "PDF could not be opened.")
    }
    guard index >= 0, index < document.pageCount, let page = document.page(at: index) else {
      throw documentError("invalid_argument", "Page index out of range.")
    }
    let bounds = page.bounds(for: .mediaBox)
    guard bounds.width > 0, bounds.height > 0 else {
      throw documentError("corrupt_document", "Page has invalid dimensions.")
    }
    let pixelCap = min(max(maxPixels, 1), DocumentCaps.maxPixelsPerPage)
    // ~300 dpi target, reduced to fit the pixel cap; never below 72 dpi.
    // CGFloat throughout: CGFloat * Double / scaleBy(Double) do not compile.
    let targetScale: CGFloat = 300.0 / 72.0
    let capScale = CGFloat(
      (Double(pixelCap) / Double(bounds.width * bounds.height)).squareRoot())
    let scale = max(CGFloat(1.0), min(targetScale, capScale))
    let pixelSize = CGSize(
      width: (bounds.width * scale).rounded(), height: (bounds.height * scale).rounded())
    try ImageInfo.checkPixels(
      width: Int(pixelSize.width), height: Int(pixelSize.height),
      cap: DocumentCaps.maxPixelsPerPage)

    // Format scale must be 1: the default is the screen scale (2x/3x), which
    // would render 4-9x the intended pixels and blow the pixel cap.
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = true
    let renderer = UIGraphicsImageRenderer(size: pixelSize, format: format)
    let image = renderer.image { context in
      UIColor.white.setFill()
      context.fill(CGRect(origin: .zero, size: pixelSize))
      let cg = context.cgContext
      cg.saveGState()
      // PDF drawing is bottom-left origin; flip into UIKit top-left space.
      cg.translateBy(x: 0, y: pixelSize.height)
      cg.scaleBy(x: scale, y: -scale)
      cg.translateBy(x: -bounds.origin.x, y: -bounds.origin.y)
      page.draw(with: .mediaBox, to: cg)
      cg.restoreGState()
    }
    guard let png = image.pngData() else {
      throw documentError("io_error", "Page render failed.")
    }
    do {
      try png.write(to: outputURL, options: [.atomic, .completeFileProtection])
    } catch {
      throw documentError("io_error", "Could not write rendered page.")
    }
    DocumentPaths.applyProtection(outputURL)
    return [
      "outputPath": outputURL.path,
      "page": index,
      "width": Int(pixelSize.width),
      "height": Int(pixelSize.height),
      "bytes": png.count,
    ]
  }
}
