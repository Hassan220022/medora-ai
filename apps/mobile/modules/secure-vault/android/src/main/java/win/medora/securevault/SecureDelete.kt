package win.medora.securevault

import java.io.File
import java.io.RandomAccessFile
import java.security.SecureRandom
import java.util.UUID

/**
 * Overwrite-then-unlink deletion.
 * Honest limit: on flash storage with wear levelling / FBE, overwriting a file
 * does not guarantee the old blocks are erased. The real guarantee is
 * cryptographic: vault contents are AES-GCM encrypted and destroying the
 * wrapped key (destroyVault) renders containers unreadable. Overwrite +
 * rename + unlink still removes plaintext staging copies from ordinary
 * recovery and from directory listings.
 */
object SecureDelete {
  fun delete(file: File) {
    if (!file.exists()) return
    if (file.isDirectory) {
      file.walkBottomUp().forEach { child ->
        if (child.isFile) overwriteAndUnlink(child) else child.delete()
      }
    } else {
      overwriteAndUnlink(file)
    }
  }

  fun deleteQuietly(file: File) {
    try {
      delete(file)
    } catch (e: Exception) {
      // Best effort cleanup of temp files; original error takes precedence.
    }
  }

  private fun overwriteAndUnlink(file: File) {
    val size = file.length()
    if (size > 0) {
      try {
        RandomAccessFile(file, "rw").use { raf ->
          val random = SecureRandom()
          for (pass in 0 until 2) {
            raf.seek(0)
            var remaining = size
            val chunk = ByteArray(1024 * 1024)
            while (remaining > 0) {
              val n = minOf(chunk.size.toLong(), remaining).toInt()
              if (pass == 0) chunk.fill(0, 0, n) else random.nextBytes(chunk)
              raf.write(chunk, 0, n)
              remaining -= n
            }
            raf.fd.sync()
          }
        }
      } catch (e: Exception) {
        // Fall through to unlink; overwrite is best-effort (see class doc).
      }
    }
    val renamed = File(file.parentFile, ".mdvault-del-${UUID.randomUUID()}")
    if (file.renameTo(renamed)) {
      if (!renamed.delete()) throw vaultError("io_error", "Secure delete failed.")
    } else if (!file.delete()) {
      throw vaultError("io_error", "Secure delete failed.")
    }
  }
}
