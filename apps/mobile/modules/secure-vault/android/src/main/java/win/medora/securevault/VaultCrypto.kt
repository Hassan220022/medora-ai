package win.medora.securevault

import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * AES-256-GCM chunked streaming file encryption (JCA AES/GCM/NoPadding).
 * Output goes to a temp file in the destination directory, is fsynced, then
 * renamed into place. On any failure the temp file is secure-deleted and the
 * destination is untouched, so partial plaintext never appears at the
 * destination path.
 */
object VaultCrypto {
  class Result(
    val plaintextBytes: Long,
    val containerBytes: Long,
    val chunkCount: Int,
    val sha256Plaintext: String
  )

  fun encrypt(source: File, destination: File, vaultId: String, fileKey: ByteArray): Result {
    if (!source.isFile) throw vaultError("io_error", "Source file does not exist.")
    if (destination.exists()) throw vaultError("invalid_argument", "Destination already exists.")
    val size = source.length()
    if (size > VaultFormat.MAX_PLAINTEXT_BYTES) {
      throw vaultError("invalid_argument", "File exceeds 512 MiB vault cap.")
    }
    ensureFreeSpace(size, destination)
    val baseNonce = ByteArray(VaultFormat.NONCE_LENGTH).also { SecureRandom().nextBytes(it) }
    val header = VaultFormat.encodeHeader(VaultFormat.CHUNK_SIZE, baseNonce, size, vaultId)
    val temp = tempFile(destination)
    val hasher = MessageDigest.getInstance("SHA-256")
    try {
      FileInputStream(source).use { input ->
        FileOutputStream(temp).use { output ->
          output.write(header.encoded)
          for (index in 0 until header.chunkCount) {
            val expected = VaultFormat.chunkPlaintextLength(header, index)
            val plain = readExactly(input, expected)
            if (plain.size != expected) {
              throw vaultError("io_error", "Source file changed size while encrypting.")
            }
            hasher.update(plain)
            val cipher = gcmCipher(
              Cipher.ENCRYPT_MODE, fileKey,
              VaultFormat.chunkNonce(header.baseNonce, index),
              VaultFormat.chunkAad(header, vaultId, index, index == header.chunkCount - 1)
            )
            val sealed = cipher.doFinal(plain) // ciphertext || 16-byte tag
            val prefix = ByteArray(4)
            VaultFormat.writeBe32(prefix, 0, expected)
            output.write(prefix)
            output.write(sealed)
          }
          if (input.read() != -1) {
            throw vaultError("io_error", "Source file changed size while encrypting.")
          }
          output.flush()
          output.fd.sync()
        }
      }
      moveIntoPlace(temp, destination)
    } catch (e: Exception) {
      SecureDelete.deleteQuietly(temp)
      throw mapError(e)
    }
    return Result(size, VaultFormat.expectedContainerBytes(header), header.chunkCount,
      hasher.digest().hexString())
  }

  fun decrypt(source: File, destination: File, vaultId: String, fileKey: ByteArray): Result {
    if (!source.isFile) throw vaultError("io_error", "Container does not exist.")
    if (destination.exists()) throw vaultError("invalid_argument", "Destination already exists.")
    val temp = tempFile(destination)
    val hasher = MessageDigest.getInstance("SHA-256")
    lateinit var header: VaultFormat.Header
    try {
      FileInputStream(source).use { input ->
        header = VaultFormat.decodeHeader(readExactly(input, VaultFormat.HEADER_LENGTH))
        if (!header.vaultBinding.contentEquals(VaultFormat.vaultBinding(vaultId))) {
          throw vaultError("vault_mismatch", "Container belongs to a different vault.")
        }
        if (source.length() != VaultFormat.expectedContainerBytes(header)) {
          throw vaultError("malformed_container", "Container length does not match header.")
        }
        ensureFreeSpace(header.plaintextLength, destination)
        FileOutputStream(temp).use { output ->
          for (index in 0 until header.chunkCount) {
            val expected = VaultFormat.chunkPlaintextLength(header, index)
            val prefix = readExactly(input, 4)
            if (prefix.size != 4 || VaultFormat.readBe32(prefix, 0) != expected) {
              throw vaultError("malformed_container", "Chunk length prefix mismatch.")
            }
            val sealed = readExactly(input, expected + VaultFormat.TAG_LENGTH)
            if (sealed.size != expected + VaultFormat.TAG_LENGTH) {
              throw vaultError("malformed_container", "Truncated chunk record.")
            }
            val cipher = gcmCipher(
              Cipher.DECRYPT_MODE, fileKey,
              VaultFormat.chunkNonce(header.baseNonce, index),
              VaultFormat.chunkAad(header, vaultId, index, index == header.chunkCount - 1)
            )
            val plain = try {
              cipher.doFinal(sealed)
            } catch (e: AEADBadTagException) {
              throw vaultError(
                "authentication_failed",
                "Container failed authentication (tampered or wrong key)."
              )
            }
            hasher.update(plain)
            output.write(plain)
          }
          output.flush()
          output.fd.sync()
        }
      }
      moveIntoPlace(temp, destination)
    } catch (e: Exception) {
      SecureDelete.deleteQuietly(temp)
      throw mapError(e)
    }
    return Result(
      header.plaintextLength, VaultFormat.expectedContainerBytes(header),
      header.chunkCount, hasher.digest().hexString()
    )
  }

  private fun gcmCipher(mode: Int, key: ByteArray, nonce: ByteArray, aad: ByteArray): Cipher {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
    cipher.updateAAD(aad)
    return cipher
  }

  private fun readExactly(input: FileInputStream, count: Int): ByteArray {
    if (count == 0) return ByteArray(0)
    val buffer = ByteArray(count)
    var offset = 0
    while (offset < count) {
      val read = input.read(buffer, offset, count - offset)
      if (read < 0) break
      offset += read
    }
    return if (offset == count) buffer else buffer.copyOf(offset)
  }

  private fun tempFile(destination: File): File =
    File(destination.parentFile, ".mdvault-tmp-${UUID.randomUUID()}")

  private fun moveIntoPlace(temp: File, destination: File) {
    if (!temp.renameTo(destination)) {
      throw vaultError("io_error", "Could not move vault file into place.")
    }
  }

  private fun ensureFreeSpace(bytes: Long, destination: File) {
    val usable = destination.parentFile?.usableSpace ?: Long.MAX_VALUE
    if (usable < bytes + 16L * 1024 * 1024) {
      throw vaultError("low_storage", "Not enough free storage for vault operation.")
    }
  }

  private fun mapError(e: Exception): Exception =
    if (e is expo.modules.kotlin.exception.CodedException) e
    else vaultError("io_error", "Vault file operation failed.")
}
