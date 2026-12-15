package win.medora.documentprocessing

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import androidx.exifinterface.media.ExifInterface
import java.io.File
import java.io.FileOutputStream
import kotlin.math.max

/**
 * Image downscale + orientation bake + EXIF/GPS strip.
 * Output is re-encoded from decoded pixels via Bitmap.compress, which writes
 * no EXIF/GPS/maker-note metadata, so source metadata cannot survive.
 * Pixel caps are checked from the header before any full decode, and decode
 * uses inSampleSize so a decompression bomb cannot allocate unbounded memory.
 */
object ImagePreprocessor {
  fun preprocess(inputFile: File, outputFile: File, maxDimension: Int): Map<String, Any?> {
    DocumentPaths.checkSize(inputFile, DocumentCaps.MAX_IMAGE_BYTES, "Image exceeds the 25 MB limit.")
    val info = ImageInfo.inspect(inputFile)
    ImageInfo.checkPixels(info.width, info.height, DocumentCaps.MAX_IMAGE_PIXELS)
    val dimensionCap = maxDimension.coerceIn(1, DocumentCaps.MAX_IMAGE_DIMENSION)

    val orientation = try {
      ExifInterface(inputFile.absolutePath)
        .getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
    } catch (e: Exception) {
      ExifInterface.ORIENTATION_NORMAL
    }

    var sampleSize = 1
    while (max(info.width, info.height) / (sampleSize * 2) >= dimensionCap) {
      sampleSize *= 2
    }
    val options = BitmapFactory.Options().apply { inSampleSize = sampleSize }
    var bitmap = BitmapFactory.decodeFile(inputFile.absolutePath, options)
      ?: throw documentError("corrupt_document", "Image could not be decoded.")
    try {
      bitmap = applyOrientation(bitmap, orientation)
      bitmap = downscale(bitmap, dimensionCap)
      val isPng = outputFile.extension.lowercase() == "png"
      FileOutputStream(outputFile).use { out ->
        val ok = bitmap.compress(
          if (isPng) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG, 90, out
        )
        if (!ok) throw documentError("io_error", "Could not write output image.")
        out.flush()
        out.fd.sync()
      }
      return mapOf(
        "outputPath" to outputFile.absolutePath,
        "width" to bitmap.width,
        "height" to bitmap.height,
        "bytes" to outputFile.length(),
        "exifStripped" to true,
        "orientationApplied" to (orientation != ExifInterface.ORIENTATION_NORMAL)
      )
    } finally {
      bitmap.recycle()
    }
  }

  private fun applyOrientation(bitmap: Bitmap, orientation: Int): Bitmap {
    val matrix = Matrix()
    when (orientation) {
      ExifInterface.ORIENTATION_ROTATE_90 -> matrix.postRotate(90f)
      ExifInterface.ORIENTATION_ROTATE_180 -> matrix.postRotate(180f)
      ExifInterface.ORIENTATION_ROTATE_270 -> matrix.postRotate(270f)
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.postScale(-1f, 1f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.postScale(1f, -1f)
      ExifInterface.ORIENTATION_TRANSPOSE -> {
        matrix.postRotate(90f); matrix.postScale(-1f, 1f)
      }
      ExifInterface.ORIENTATION_TRANSVERSE -> {
        matrix.postRotate(270f); matrix.postScale(-1f, 1f)
      }
      else -> return bitmap
    }
    val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
    if (rotated !== bitmap) bitmap.recycle()
    return rotated
  }

  private fun downscale(bitmap: Bitmap, maxDimension: Int): Bitmap {
    val longest = max(bitmap.width, bitmap.height)
    if (longest <= maxDimension) return bitmap
    val scale = maxDimension.toFloat() / longest
    val scaled = Bitmap.createScaledBitmap(
      bitmap,
      max(1, (bitmap.width * scale).toInt()),
      max(1, (bitmap.height * scale).toInt()),
      true
    )
    if (scaled !== bitmap) bitmap.recycle()
    return scaled
  }
}
