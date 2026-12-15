import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Image downscale + orientation bake + EXIF/GPS strip via ImageIO.
/// The output is re-encoded from decoded pixels with no metadata dictionary,
/// so EXIF, GPS, maker notes and thumbnails from the source cannot survive.
/// Pixel caps are checked from the header before any full decode.
enum ImagePreprocessor {
  static func preprocess(
    inputURL: URL, outputURL: URL, maxDimension: Int
  ) throws -> [String: Any] {
    try DocumentPaths.checkSize(
      inputURL, cap: DocumentCaps.maxImageBytes, message: "Image exceeds the 25 MB limit.")
    let info = try ImageInfo.inspect(inputURL)
    try ImageInfo.checkPixels(
      width: info.width, height: info.height, cap: DocumentCaps.maxImagePixels)
    guard let source = CGImageSourceCreateWithURL(inputURL as CFURL, nil) else {
      throw documentError("corrupt_document", "Image could not be opened.")
    }
    let dimensionCap = min(max(maxDimension, 1), DocumentCaps.maxImageDimension)
    let thumbnailOptions: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,  // bake EXIF orientation
      kCGImageSourceThumbnailMaxPixelSize: dimensionCap,
      kCGImageSourceShouldCacheImmediately: true,
    ]
    guard
      let image = CGImageSourceCreateThumbnailAtIndex(
        source, 0, thumbnailOptions as CFDictionary)
    else {
      throw documentError("corrupt_document", "Image could not be decoded.")
    }

    let isPng = outputURL.pathExtension.lowercased() == "png"
    let type: UTType = isPng ? .png : .jpeg
    guard
      let destination = CGImageDestinationCreateWithURL(
        outputURL as CFURL, type.identifier as CFString, 1, nil)
    else {
      throw documentError("io_error", "Could not create output image.")
    }
    // Deliberately no EXIF/GPS/TIFF dictionaries: metadata is stripped.
    let properties: [CFString: Any] = isPng
      ? [:]
      : [kCGImageDestinationLossyCompressionQuality: 0.9]
    CGImageDestinationAddImage(destination, image, properties as CFDictionary)
    guard CGImageDestinationFinalize(destination) else {
      throw documentError("io_error", "Could not write output image.")
    }
    DocumentPaths.applyProtection(outputURL)
    return [
      "outputPath": outputURL.path,
      "width": image.width,
      "height": image.height,
      "bytes": try DocumentPaths.fileSize(outputURL),
      "exifStripped": true,
      "orientationApplied": info.orientation != 1,
    ]
  }
}
