package win.medora.documentprocessing

import android.content.Context
import android.net.Uri
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.io.File

/**
 * On-device OCR via ML Kit bundled text recognition
 * (`com.google.mlkit:text-recognition`, Latin script recognizer).
 *
 * Arabic: the bundled Latin recognizer does NOT support Arabic script, and
 * this module must not pretend otherwise (PRD §3). Arabic requests resolve
 * with `arabicUnsupported: true` and no text so the app can offer manual
 * correction / text import. The unbundled Play Services recognizers and
 * cloud OCR are deliberately not used: offline-first, no silent downloads.
 * ML Kit does not report per-line confidence for the Latin recognizer, so
 * confidence is null rather than an invented number.
 */
object OcrService {
  const val ENGINE = "android_mlkit_latin"

  fun recognize(context: Context, imageFile: File, language: String, page: Int): Map<String, Any?> {
    DocumentPaths.checkSize(imageFile, DocumentCaps.MAX_IMAGE_BYTES, "Image exceeds the 25 MB limit.")
    val info = ImageInfo.inspect(imageFile)
    ImageInfo.checkPixels(info.width, info.height, DocumentCaps.MAX_IMAGE_PIXELS)

    if (language.lowercase().split("-").firstOrNull() == "ar") {
      return mapOf(
        "pages" to emptyList<Any>(),
        "language" to language,
        "engine" to ENGINE,
        "arabicUnsupported" to true,
        "warnings" to listOf(
          "Arabic OCR is not supported by the bundled ML Kit Latin recognizer. " +
            "Offer manual correction or text import; do not fabricate OCR."
        )
      )
    }

    val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    try {
      val image = InputImage.fromFilePath(context, Uri.fromFile(imageFile))
      val result = Tasks.await(recognizer.process(image))
      val blocks = result.textBlocks.map { block ->
        val blockBox = block.boundingBox
        val lines = block.lines.map { line ->
          val box = line.boundingBox
          mapOf<String, Any?>(
            "text" to line.text,
            "bbox" to if (box != null) {
              BBox.fromPixels(box.left, box.top, box.right, box.bottom, info.width, info.height)
            } else {
              BBox.normalize(0.0, 0.0, 0.0, 0.0)
            },
            "confidence" to null
          )
        }
        mapOf<String, Any?>(
          "text" to block.text,
          "bbox" to if (blockBox != null) {
            BBox.fromPixels(
              blockBox.left, blockBox.top, blockBox.right, blockBox.bottom,
              info.width, info.height
            )
          } else {
            BBox.normalize(0.0, 0.0, 0.0, 0.0)
          },
          "confidence" to null,
          "lines" to lines
        )
      }
      return mapOf(
        "pages" to listOf(
          mapOf<String, Any?>(
            "page" to page,
            "width" to info.width,
            "height" to info.height,
            "blocks" to blocks,
            "text" to result.text
          )
        ),
        "language" to language,
        "engine" to ENGINE,
        "arabicUnsupported" to false,
        "warnings" to emptyList<String>()
      )
    } catch (e: Exception) {
      if (e is expo.modules.kotlin.exception.CodedException) throw e
      throw documentError("io_error", "OCR failed on this image.")
    } finally {
      recognizer.close()
    }
  }
}
