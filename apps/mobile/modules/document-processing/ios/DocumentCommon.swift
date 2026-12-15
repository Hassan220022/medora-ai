import ExpoModulesCore
import Foundation
import ImageIO

/// Caps mirrored from `src/validation.ts` DOCUMENT_CAPS. Enforced natively
/// before any parser/OCR touches a file, regardless of JS-side checks.
enum DocumentCaps {
  static let maxPdfBytes: UInt64 = 50 * 1024 * 1024
  static let maxImageBytes: UInt64 = 25 * 1024 * 1024
  static let maxPages = 100
  static let maxPixelsPerPage = 12_000_000
  static let maxImagePixels = 50_000_000
  static let maxImageDimension = 4096
  static let maxAudioDurationMs = 30_000
  static let audioSampleRate = 16_000
}

/// Single adapter point for Expo coded errors (vendor API isolation).
/// https://docs.expo.dev/modules/module-api/#error-handling
/// Messages must never contain paths, document text, or PHI.
func documentError(_ code: String, _ message: String) -> Exception {
  // Pass `code:` explicitly: without it ExpoModulesCore derives
  // ERR_<NAME> from the name, and JS would never see the contract code.
  Exception(name: code, description: message, code: code)
}

enum DocumentPaths {
  static func sandboxURL(_ path: String) throws -> URL {
    let raw = path.hasPrefix("file://") ? String(path.dropFirst("file://".count)) : path
    let decoded = raw.removingPercentEncoding ?? raw
    let url = URL(fileURLWithPath: decoded).standardizedFileURL.resolvingSymlinksInPath()
    let home = URL(fileURLWithPath: NSHomeDirectory()).standardizedFileURL
      .resolvingSymlinksInPath()
    guard url.path == home.path || url.path.hasPrefix(home.path + "/") else {
      throw documentError("path_outside_sandbox", "Path is outside the app sandbox.")
    }
    return url
  }

  /// Temp renders/previews/recordings: backup-excluded, complete protection.
  static func applyProtection(_ url: URL) {
    var mutable = url
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? mutable.setResourceValues(values)
    try? FileManager.default.setAttributes(
      [.protectionKey: FileProtectionType.complete], ofItemAtPath: url.path)
  }

  static func fileSize(_ url: URL) throws -> UInt64 {
    guard FileManager.default.fileExists(atPath: url.path) else {
      throw documentError("io_error", "File does not exist.")
    }
    let attrs = try FileManager.default.attributesOfItem(atPath: url.path)
    return (attrs[.size] as? NSNumber)?.uint64Value ?? 0
  }

  static func checkSize(_ url: URL, cap: UInt64, message: String) throws {
    if try fileSize(url) > cap {
      throw documentError("file_too_large", message)
    }
  }
}

enum BBox {
  /// Normalized bottom-left (Vision/PDFKit) -> normalized top-left dict.
  static func topLeft(x: Double, y: Double, width: Double, height: Double) -> [String: Double] {
    normalize(x: x, y: 1 - y - height, width: width, height: height)
  }

  static func normalize(x: Double, y: Double, width: Double, height: Double) -> [String: Double] {
    let cx = min(1, max(0, x))
    let cy = min(1, max(0, y))
    return [
      "x": cx, "y": cy,
      "width": min(min(1, max(0, width)), 1 - cx),
      "height": min(min(1, max(0, height)), 1 - cy),
    ]
  }
}

enum ImageInfo {
  struct Info {
    var width: Int
    var height: Int
    var orientation: Int
  }

  /// Header-only inspection (no full decode) for pixel-cap enforcement.
  static func inspect(_ url: URL) throws -> Info {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
      let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = props[kCGImagePropertyPixelWidth] as? Int,
      let height = props[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0
    else {
      throw documentError("corrupt_document", "Image header is unreadable.")
    }
    let orientation = props[kCGImagePropertyOrientation] as? Int ?? 1
    return Info(width: width, height: height, orientation: orientation)
  }

  static func checkPixels(width: Int, height: Int, cap: Int) throws {
    // Division form: width * height can overflow Int for hostile headers.
    if width > 0, height > 0, width > cap / height {
      throw documentError("image_too_large", "Image exceeds the pixel limit.")
    }
  }
}
