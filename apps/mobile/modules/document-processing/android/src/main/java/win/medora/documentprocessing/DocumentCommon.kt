package win.medora.documentprocessing

import android.content.Context
import android.graphics.BitmapFactory
import expo.modules.kotlin.exception.CodedException
import java.io.File

/** Caps mirrored from `src/validation.ts` DOCUMENT_CAPS, enforced natively. */
object DocumentCaps {
  const val MAX_PDF_BYTES = 50L * 1024 * 1024
  const val MAX_IMAGE_BYTES = 25L * 1024 * 1024
  const val MAX_PAGES = 100
  const val MAX_PIXELS_PER_PAGE = 12_000_000
  const val MAX_IMAGE_PIXELS = 50_000_000
  const val MAX_IMAGE_DIMENSION = 4096
  const val MAX_AUDIO_DURATION_MS = 30_000
  const val AUDIO_SAMPLE_RATE = 16_000
}

/**
 * Single adapter point for Expo coded errors (vendor API isolation).
 * https://docs.expo.dev/modules/module-api/#error-handling
 * Messages must never contain paths, document text, or PHI.
 */
fun documentError(code: String, message: String): CodedException =
  CodedException(code, message, null)

object DocumentPaths {
  fun sandboxFile(context: Context, path: String): File {
    val raw = if (path.startsWith("file://")) path.removePrefix("file://") else path
    val decoded = try {
      java.net.URLDecoder.decode(raw, "UTF-8")
    } catch (e: Exception) {
      raw
    }
    val file = File(decoded).canonicalFile
    val roots = listOfNotNull(context.filesDir, context.noBackupFilesDir, context.cacheDir)
      .map { it.canonicalFile }
    if (roots.none { root -> file.path == root.path || file.path.startsWith(root.path + File.separator) }) {
      throw documentError("path_outside_sandbox", "Path is outside private app storage.")
    }
    return file
  }

  fun checkSize(file: File, cap: Long, message: String) {
    if (!file.isFile) throw documentError("io_error", "File does not exist.")
    if (file.length() > cap) throw documentError("file_too_large", message)
  }
}

object BBox {
  /** Pixel-space rect (ML Kit) -> normalized top-left bbox map. */
  fun fromPixels(
    left: Int, top: Int, right: Int, bottom: Int, imageWidth: Int, imageHeight: Int
  ): Map<String, Double> = normalize(
    left.toDouble() / imageWidth,
    top.toDouble() / imageHeight,
    (right - left).toDouble() / imageWidth,
    (bottom - top).toDouble() / imageHeight
  )

  fun normalize(x: Double, y: Double, width: Double, height: Double): Map<String, Double> {
    val cx = x.coerceIn(0.0, 1.0)
    val cy = y.coerceIn(0.0, 1.0)
    return mapOf(
      "x" to cx, "y" to cy,
      "width" to width.coerceIn(0.0, 1.0).coerceAtMost(1 - cx),
      "height" to height.coerceIn(0.0, 1.0).coerceAtMost(1 - cy)
    )
  }
}

object ImageInfo {
  class Info(val width: Int, val height: Int)

  /** Header-only inspection (no full decode) for pixel-cap enforcement. */
  fun inspect(file: File): Info {
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.absolutePath, options)
    if (options.outWidth <= 0 || options.outHeight <= 0) {
      throw documentError("corrupt_document", "Image header is unreadable.")
    }
    return Info(options.outWidth, options.outHeight)
  }

  fun checkPixels(width: Int, height: Int, cap: Int) {
    if (width.toLong() * height.toLong() > cap) {
      throw documentError("image_too_large", "Image exceeds the pixel limit.")
    }
  }
}
