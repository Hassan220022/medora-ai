package ai.medora.modeldownload

import android.util.Base64
import java.io.File
import java.io.FileInputStream
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import org.json.JSONObject

/** Error carrying a stable EngineErrorCode (see @medora/contracts). */
class ModelDownloadFailure(val code: String, message: String) : Exception(message) {
  companion object {
    fun integrity(message: String) = ModelDownloadFailure("integrity_failure", message)
    fun invalidInput(message: String) = ModelDownloadFailure("invalid_input", message)
    fun lowStorage(message: String) = ModelDownloadFailure("low_storage", message)
    fun offlineAsset(message: String) =
      ModelDownloadFailure("offline_asset_unavailable", message)
    fun cancelled() = ModelDownloadFailure("cancelled", "Model download was cancelled.")
    fun runtime(message: String) = ModelDownloadFailure("runtime_failure", message)
  }
}

/**
 * Ed25519 verification of signed model manifests against the embedded
 * release public key. The signed payload is the canonical JSON produced by
 * `canonicalizeManifestForSigning` in TypeScript; native never
 * re-canonicalizes (cross-platform JSON drift), it verifies those exact
 * bytes and then binds them to the manifest it is about to act on.
 */
object ManifestVerifier {
  /**
   * REPLACE_BEFORE_RELEASE: embed the real Ed25519 release public key here
   * (base64, raw 32 bytes) and in ManifestVerifier.swift, from the same
   * release keypair whose private half lives only in release signing
   * infrastructure. While this placeholder is present, verification FAILS
   * CLOSED on every build type: no manifest verifies and no download can
   * start. There is deliberately no debug bypass — sign test manifests with
   * a local dev key and embed its public half in a local build instead.
   */
  const val EMBEDDED_RELEASE_PUBLIC_KEY_BASE64 =
    "REPLACE_BEFORE_RELEASE:embed-ed25519-release-public-key-in-native-verifiers"

  val isPlaceholderKey: Boolean
    get() = EMBEDDED_RELEASE_PUBLIC_KEY_BASE64.startsWith("REPLACE_BEFORE_RELEASE")

  /** SHA-256 hex fingerprint of the embedded key, for release auditing. */
  val keyFingerprintSha256: String?
    get() {
      if (isPlaceholderKey) return null
      val raw = decodeBase64(EMBEDDED_RELEASE_PUBLIC_KEY_BASE64) ?: return null
      if (raw.size != 32) return null
      return MessageDigest.getInstance("SHA-256").digest(raw).toHex()
    }

  fun decodeBase64(value: String): ByteArray? =
    try {
      Base64.decode(value, Base64.DEFAULT)
    } catch (_: IllegalArgumentException) {
      try {
        Base64.decode(value, Base64.URL_SAFE)
      } catch (_: IllegalArgumentException) {
        null
      }
    }

  /**
   * Verify [signatureBase64] over the canonical payload bytes. Throws
   * integrity_failure when the key is the placeholder (fail closed);
   * returns false for a well-formed but non-matching signature.
   * Requires API 33+ for JCA Ed25519, matching the PRD Android 13+ floor.
   */
  fun verify(canonicalPayload: String, signatureBase64: String): Boolean {
    if (isPlaceholderKey) {
      throw ModelDownloadFailure.integrity(
        "Embedded release key is still the REPLACE_BEFORE_RELEASE placeholder; " +
          "refusing to trust any manifest."
      )
    }
    val rawKey = decodeBase64(EMBEDDED_RELEASE_PUBLIC_KEY_BASE64)
    if (rawKey == null || rawKey.size != 32) {
      throw ModelDownloadFailure.integrity("Embedded release key is malformed.")
    }
    val signatureBytes = decodeBase64(signatureBase64)
    if (signatureBytes == null || signatureBytes.size != 64) return false

    // Wrap the raw 32-byte Ed25519 key in an X.509 SubjectPublicKeyInfo:
    // SEQUENCE { SEQUENCE { OID 1.3.101.112 }, BIT STRING key }
    val spkiPrefix =
      byteArrayOf(
        0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00
      )
    val publicKey =
      KeyFactory.getInstance("Ed25519")
        .generatePublic(X509EncodedKeySpec(spkiPrefix + rawKey))
    val verifier = Signature.getInstance("Ed25519")
    verifier.initVerify(publicKey)
    verifier.update(canonicalPayload.toByteArray(Charsets.UTF_8))
    return verifier.verify(signatureBytes)
  }

  /**
   * Verify the signature AND that the signed payload describes exactly the
   * manifest being acted on, so a valid signature for one manifest can
   * never be replayed to authorize different bytes, chunks, or URLs.
   */
  fun verifyAndBind(manifest: ModelManifestData, canonicalPayload: String) {
    if (!verify(canonicalPayload, manifest.signature)) {
      throw ModelDownloadFailure.integrity(
        "Manifest signature does not verify against the embedded release key."
      )
    }
    val payload =
      try {
        JSONObject(canonicalPayload)
      } catch (_: Exception) {
        throw ModelDownloadFailure.integrity("Signed manifest payload is not valid JSON.")
      }
    fun mismatch(): Nothing =
      throw ModelDownloadFailure.integrity(
        "Signed manifest payload does not match the manifest being installed."
      )
    if (payload.optString("modelId") != manifest.modelId) mismatch()
    if (payload.optString("revision") != manifest.revision) mismatch()
    if (payload.optLong("downloadBytes", -1) != manifest.downloadBytes) mismatch()
    if (!payload.optString("sha256").equals(manifest.sha256, ignoreCase = true)) {
      mismatch()
    }
    if (payload.optBoolean("revoked", false) != manifest.revoked) mismatch()
    val payloadChunks = payload.optJSONArray("chunks") ?: mismatch()
    if (payloadChunks.length() != manifest.chunks.size) mismatch()
    val sorted = manifest.chunks.sortedBy { it.index }
    for (i in sorted.indices) {
      val payloadChunk = payloadChunks.optJSONObject(i) ?: mismatch()
      val chunk = sorted[i]
      if (payloadChunk.optInt("index", -1) != chunk.index) mismatch()
      if (payloadChunk.optLong("bytes", -1) != chunk.bytes) mismatch()
      if (!payloadChunk.optString("sha256").equals(chunk.sha256, ignoreCase = true)) {
        mismatch()
      }
      if (payloadChunk.optString("url") != chunk.url) mismatch()
    }
  }

  // MARK: - SHA-256 file hashing (streaming; model files are ~4.69 GB)

  fun sha256Hex(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    FileInputStream(file).use { input ->
      val buffer = ByteArray(1024 * 1024)
      while (true) {
        val read = input.read(buffer)
        if (read < 0) break
        digest.update(buffer, 0, read)
      }
    }
    return digest.digest().toHex()
  }

  fun sha256Hex(file: File, offset: Long, length: Long): String {
    val digest = MessageDigest.getInstance("SHA-256")
    FileInputStream(file).use { input ->
      var skipped = 0L
      while (skipped < offset) {
        val n = input.skip(offset - skipped)
        if (n <= 0) break
        skipped += n
      }
      val buffer = ByteArray(1024 * 1024)
      var remaining = length
      while (remaining > 0) {
        val read = input.read(buffer, 0, minOf(buffer.size.toLong(), remaining).toInt())
        if (read < 0) break
        digest.update(buffer, 0, read)
        remaining -= read
      }
      if (remaining != 0L) {
        throw ModelDownloadFailure.integrity(
          "Staging file is shorter than the manifest requires."
        )
      }
    }
    return digest.digest().toHex()
  }
}

fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }
