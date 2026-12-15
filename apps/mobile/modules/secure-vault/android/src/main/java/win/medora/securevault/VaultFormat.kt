package win.medora.securevault

import expo.modules.kotlin.exception.CodedException
import java.io.File
import java.security.MessageDigest

/**
 * MDVAULT1 container constants. Byte layout is specified in `src/format.ts`
 * and README.md; Kotlin, Swift and TS must stay byte-identical.
 */
object VaultFormat {
  val MAGIC = "MDVAULT1".toByteArray(Charsets.US_ASCII)
  const val VERSION = 1
  const val HEADER_LENGTH = 64
  const val CHUNK_SIZE = 1024 * 1024
  const val MIN_CHUNK_SIZE = 64 * 1024
  const val MAX_CHUNK_SIZE = 4 * 1024 * 1024
  const val NONCE_LENGTH = 12
  const val TAG_LENGTH = 16
  const val BINDING_LENGTH = 16
  const val MAX_PLAINTEXT_BYTES = 512L * 1024 * 1024

  class Header(
    val chunkSize: Int,
    val baseNonce: ByteArray,
    val plaintextLength: Long,
    val chunkCount: Int,
    val vaultBinding: ByteArray,
    val encoded: ByteArray
  )

  fun chunkCount(plaintextLength: Long, chunkSize: Int): Int =
    if (plaintextLength == 0L) 1
    else ((plaintextLength + chunkSize - 1) / chunkSize).toInt()

  fun chunkPlaintextLength(header: Header, index: Int): Int =
    if (index < header.chunkCount - 1) header.chunkSize
    else (header.plaintextLength - (header.chunkCount - 1).toLong() * header.chunkSize).toInt()

  fun expectedContainerBytes(header: Header): Long =
    HEADER_LENGTH + header.plaintextLength + header.chunkCount.toLong() * (4 + TAG_LENGTH)

  fun vaultBinding(vaultId: String): ByteArray =
    MessageDigest.getInstance("SHA-256").digest(vaultId.toByteArray(Charsets.UTF_8))
      .copyOf(BINDING_LENGTH)

  fun encodeHeader(
    chunkSize: Int, baseNonce: ByteArray, plaintextLength: Long, vaultId: String
  ): Header {
    val count = chunkCount(plaintextLength, chunkSize)
    val bytes = ByteArray(HEADER_LENGTH)
    MAGIC.copyInto(bytes, 0)
    bytes[8] = VERSION.toByte()
    bytes[9] = HEADER_LENGTH.toByte()
    // 10 flags, 11 reserved: zero.
    writeBe32(bytes, 12, chunkSize)
    baseNonce.copyInto(bytes, 16)
    writeBe64(bytes, 28, plaintextLength)
    writeBe32(bytes, 36, count)
    val binding = vaultBinding(vaultId)
    binding.copyInto(bytes, 40)
    // 56..63 reserved zero.
    return Header(chunkSize, baseNonce, plaintextLength, count, binding, bytes)
  }

  fun decodeHeader(bytes: ByteArray): Header {
    if (bytes.size < HEADER_LENGTH) throw vaultError("malformed_container", "Container shorter than header.")
    if (!bytes.copyOfRange(0, 8).contentEquals(MAGIC)) {
      throw vaultError("malformed_container", "Not an MDVAULT1 container.")
    }
    if (bytes[8].toInt() != VERSION) throw vaultError("malformed_container", "Unsupported container version.")
    if (bytes[9].toInt() != HEADER_LENGTH || bytes[10].toInt() != 0 || bytes[11].toInt() != 0 ||
      bytes.copyOfRange(56, 64).any { it.toInt() != 0 }
    ) throw vaultError("malformed_container", "Invalid header fields.")
    val chunkSize = readBe32(bytes, 12)
    if (chunkSize < MIN_CHUNK_SIZE || chunkSize > MAX_CHUNK_SIZE ||
      (chunkSize and (chunkSize - 1)) != 0
    ) throw vaultError("malformed_container", "Invalid chunk size.")
    val plaintextLength = readBe64(bytes, 28)
    if (plaintextLength < 0 || plaintextLength > MAX_PLAINTEXT_BYTES) {
      throw vaultError("malformed_container", "Plaintext exceeds vault file cap.")
    }
    val count = readBe32(bytes, 36)
    if (count != chunkCount(plaintextLength, chunkSize)) {
      throw vaultError("malformed_container", "Chunk count mismatch.")
    }
    return Header(
      chunkSize, bytes.copyOfRange(16, 28), plaintextLength, count,
      bytes.copyOfRange(40, 56), bytes.copyOf(HEADER_LENGTH)
    )
  }

  /** nonce = baseNonce with last 8 bytes XORed with chunkIndex (u64 BE). */
  fun chunkNonce(baseNonce: ByteArray, index: Int): ByteArray {
    val nonce = baseNonce.copyOf()
    var remaining = index.toLong()
    for (i in 11 downTo 4) {
      nonce[i] = (nonce[i].toInt() xor (remaining and 0xff).toInt()).toByte()
      remaining = remaining ushr 8
    }
    return nonce
  }

  /** AAD = header(64) || UTF-8(vaultId) || chunkIndex u64 BE || finalFlag u8. */
  fun chunkAad(header: Header, vaultId: String, index: Int, isFinal: Boolean): ByteArray {
    val idBytes = vaultId.toByteArray(Charsets.UTF_8)
    val aad = ByteArray(HEADER_LENGTH + idBytes.size + 9)
    header.encoded.copyInto(aad, 0)
    idBytes.copyInto(aad, HEADER_LENGTH)
    writeBe64(aad, HEADER_LENGTH + idBytes.size, index.toLong())
    aad[aad.size - 1] = if (isFinal) 1 else 0
    return aad
  }

  fun writeBe32(out: ByteArray, offset: Int, value: Int) {
    out[offset] = (value ushr 24).toByte()
    out[offset + 1] = (value ushr 16).toByte()
    out[offset + 2] = (value ushr 8).toByte()
    out[offset + 3] = value.toByte()
  }

  fun writeBe64(out: ByteArray, offset: Int, value: Long) {
    for (i in 0 until 8) out[offset + i] = (value ushr (56 - 8 * i)).toByte()
  }

  fun readBe32(bytes: ByteArray, offset: Int): Int =
    ((bytes[offset].toInt() and 0xff) shl 24) or ((bytes[offset + 1].toInt() and 0xff) shl 16) or
      ((bytes[offset + 2].toInt() and 0xff) shl 8) or (bytes[offset + 3].toInt() and 0xff)

  fun readBe64(bytes: ByteArray, offset: Int): Long =
    (readBe32(bytes, offset).toLong() shl 32) or (readBe32(bytes, offset + 4).toLong() and 0xffffffffL)
}

/**
 * Single adapter point for Expo coded errors so a vendor API change is a
 * one-line fix. Expo Modules API error handling:
 * https://docs.expo.dev/modules/module-api/#error-handling
 * Messages must never contain paths, vault contents, or PHI.
 */
fun vaultError(code: String, message: String): CodedException = CodedException(code, message, null)

object VaultPaths {
  private val VAULT_ID_REGEX = Regex("^[a-z][a-z0-9_-]{0,31}(:[A-Za-z0-9-]{1,64})?$")

  fun validateVaultId(vaultId: String) {
    if (!VAULT_ID_REGEX.matches(vaultId)) {
      throw vaultError("invalid_argument", "vaultId must be an opaque identifier.")
    }
  }

  fun vaultDirName(vaultId: String): String =
    MessageDigest.getInstance("SHA-256").digest(vaultId.toByteArray(Charsets.UTF_8))
      .joinToString("") { "%02x".format(it) }.take(32)

  /** Normalise a JS-supplied path/URI and require it inside private app storage. */
  fun sandboxFile(context: android.content.Context, path: String): File {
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
      throw vaultError("path_outside_sandbox", "Path is outside private app storage.")
    }
    return file
  }

  /**
   * Vault containers live under noBackupFilesDir, which Android excludes from
   * Auto Backup and device-to-device transfer. The app-level
   * dataExtractionRules / fullBackupContent must additionally exclude the
   * vault directories as defence in depth (see README).
   */
  fun vaultDirectory(context: android.content.Context, vaultId: String): File {
    val dir = File(File(context.noBackupFilesDir, "medora-vaults"), vaultDirName(vaultId))
    if (!dir.exists()) dir.mkdirs()
    return dir
  }

  fun isBackupExcluded(context: android.content.Context, file: File): Boolean {
    val root = context.noBackupFilesDir.canonicalFile
    val canonical = file.canonicalFile
    return canonical.path == root.path || canonical.path.startsWith(root.path + File.separator)
  }
}

fun ByteArray.hexString(): String = joinToString("") { "%02x".format(it) }
fun ByteArray.zeroize() = fill(0)
