package win.medora.documentprocessing

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import java.io.File
import java.io.FileOutputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * PDF handling via framework PdfRenderer (rasterization only).
 *
 * Text-extraction limitation, stated plainly: Android's framework has no
 * PDF text-layer API. PdfRenderer renders pages; it cannot extract text.
 * Per PRD §3, a PDF text extractor (e.g. PDFBox-Android) requires a dedicated
 * compatibility/security/license spike before adoption, so this module does
 * not bundle one speculatively. The complete supported path on Android is:
 * render page (pixel-capped) -> ML Kit OCR -> user confirmation. The
 * [PdfTextExtractor] adapter is the single seam where a spiked extractor
 * would plug in; the shipped implementation reports unsupported honestly
 * instead of returning empty text that looks like a blank document.
 */
interface PdfTextExtractor {
  val supported: Boolean
  fun extractText(pdfFile: File): Map<String, Any?>
}

object UnavailablePdfTextExtractor : PdfTextExtractor {
  override val supported: Boolean = false

  override fun extractText(pdfFile: File): Map<String, Any?> {
    DocumentPaths.checkSize(pdfFile, DocumentCaps.MAX_PDF_BYTES, "PDF exceeds the 50 MB limit.")
    return PdfService.withRenderer(pdfFile) { renderer ->
      val pageCount = renderer.pageCount
      PdfService.checkPageCount(pageCount)
      val pages = (0 until pageCount).map { index ->
        renderer.openPage(index).use { page ->
          mapOf<String, Any?>(
            "page" to index,
            "width" to page.width.toDouble(),
            "height" to page.height.toDouble(),
            "text" to "",
            "hasText" to false,
            "needsOcr" to true,
            "lines" to emptyList<Any>()
          )
        }
      }
      mapOf<String, Any?>(
        "pageCount" to pageCount,
        "pages" to pages,
        "textExtractionSupported" to false,
        "warnings" to listOf(
          "Android framework PdfRenderer cannot extract the PDF text layer. " +
            "Render each page and OCR it, or complete the PDFBox-Android spike (PRD §3)."
        )
      )
    }
  }
}

object PdfService {
  private val textExtractor: PdfTextExtractor = UnavailablePdfTextExtractor
  val textExtractionSupported: Boolean get() = textExtractor.supported

  fun extractText(pdfFile: File): Map<String, Any?> = textExtractor.extractText(pdfFile)

  fun renderPage(pdfFile: File, pageIndex: Int, outputFile: File, maxPixels: Int): Map<String, Any?> {
    DocumentPaths.checkSize(pdfFile, DocumentCaps.MAX_PDF_BYTES, "PDF exceeds the 50 MB limit.")
    return withRenderer(pdfFile) { renderer ->
      checkPageCount(renderer.pageCount)
      if (pageIndex < 0 || pageIndex >= renderer.pageCount) {
        throw documentError("invalid_argument", "Page index out of range.")
      }
      renderer.openPage(pageIndex).use { page ->
        if (page.width <= 0 || page.height <= 0) {
          throw documentError("corrupt_document", "Page has invalid dimensions.")
        }
        val pixelCap = min(maxPixels, DocumentCaps.MAX_PIXELS_PER_PAGE)
        // ~300 dpi target (page size is in points at 72 dpi), capped by pixels.
        val targetScale = 300.0 / 72.0
        val capScale = sqrt(pixelCap.toDouble() / (page.width.toDouble() * page.height))
        val scale = max(1.0, min(targetScale, capScale))
        val width = max(1, (page.width * scale).toInt())
        val height = max(1, (page.height * scale).toInt())
        ImageInfo.checkPixels(width, height, DocumentCaps.MAX_PIXELS_PER_PAGE)
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        try {
          bitmap.eraseColor(Color.WHITE)
          page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
          FileOutputStream(outputFile).use { out ->
            if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)) {
              throw documentError("io_error", "Page render failed.")
            }
            out.flush()
            out.fd.sync()
          }
        } finally {
          bitmap.recycle()
        }
        mapOf<String, Any?>(
          "outputPath" to outputFile.absolutePath,
          "page" to pageIndex,
          "width" to width,
          "height" to height,
          "bytes" to outputFile.length()
        )
      }
    }
  }

  fun checkPageCount(pageCount: Int) {
    if (pageCount <= 0) throw documentError("corrupt_document", "PDF has no pages.")
    if (pageCount > DocumentCaps.MAX_PAGES) {
      throw documentError(
        "too_many_pages", "PDF has $pageCount pages; the limit is ${DocumentCaps.MAX_PAGES}."
      )
    }
  }

  /** PdfRenderer is not thread-safe; one renderer, pages opened sequentially. */
  fun <T> withRenderer(pdfFile: File, block: (PdfRenderer) -> T): T {
    val descriptor = try {
      ParcelFileDescriptor.open(pdfFile, ParcelFileDescriptor.MODE_READ_ONLY)
    } catch (e: Exception) {
      throw documentError("corrupt_document", "PDF could not be opened (corrupt or password-protected).")
    }
    descriptor.use { fd ->
      val renderer = try {
        PdfRenderer(fd)
      } catch (e: Exception) {
        throw documentError("corrupt_document", "PDF could not be opened (corrupt or password-protected).")
      }
      renderer.use { return block(it) }
    }
  }
}
