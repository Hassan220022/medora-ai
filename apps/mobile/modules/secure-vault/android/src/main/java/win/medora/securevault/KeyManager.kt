package win.medora.securevault

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import java.security.SecureRandom
import java.time.Instant
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Per-vault key lifecycle (Android).
 *
 * Each vault has two independent random 256-bit keys (file key + SQLCipher
 * database key). The 64-byte bundle is wrapped with an Android Keystore
 * AES-256-GCM key (StrongBox when available). With `requireBiometric`, the
 * wrapping key requires per-use BIOMETRIC_STRONG authentication
 * (setUserAuthenticationParameters(0, AUTH_BIOMETRIC_STRONG) on API 30+,
 * validity -1 before) and is invalidated by biometric enrollment changes
 * (setInvalidatedByBiometricEnrollment(true)): adding a fingerprint makes
 * unwrap throw KeyPermanentlyInvalidatedException and the vault is
 * unrecoverable without an explicit encrypted export. There is deliberately
 * no device-credential fallback in strict mode.
 *
 * Wrapped bundle + metadata live under noBackupFilesDir (excluded from Auto
 * Backup and device transfer). Unwrapped keys live only in process memory
 * until lock. BiometricPrompt is driven with a CryptoObject so authentication
 * is cryptographically bound to the unwrap, not just a UI gate.
 */
class KeyManager(private val context: Context) {
  class VaultKeys(val fileKey: ByteArray, val databaseKey: ByteArray) {
    fun zeroize() {
      fileKey.zeroize(); databaseKey.zeroize()
    }
  }

  private class Metadata(
    val requireBiometric: Boolean,
    val wrapping: String, // "android_strongbox" | "android_keystore"
    val createdAt: String,
    val ivBase64: String,
    val wrappedBase64: String,
    var invalidated: Boolean
  )

  companion object {
    // Process-wide so lock state survives module re-creation.
    private val unlocked = mutableMapOf<String, VaultKeys>()
  }

  // MARK: - Public API (callback based because BiometricPrompt is async)

  fun ensureVault(
    vaultId: String, requireBiometric: Boolean, activity: FragmentActivity?,
    onResult: (Map<String, Any?>) -> Unit, onError: (Exception) -> Unit
  ) {
    metadata(vaultId)?.let {
      onResult(stateMap(vaultId, it)); return
    }
    if (requireBiometric && activity == null) {
      onError(vaultError("biometric_unavailable", "Biometric prompt requires a foreground activity."))
      return
    }
    try {
      val wrapping = generateWrappingKey(vaultId, requireBiometric)
      val bundle = ByteArray(64).also { SecureRandom().nextBytes(it) }
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, wrappingKey(vaultId))
      val finish = { authedCipher: Cipher ->
        try {
          val wrapped = authedCipher.doFinal(bundle)
          val meta = Metadata(
            requireBiometric, wrapping, Instant.now().toString(),
            Base64.encodeToString(authedCipher.iv, Base64.NO_WRAP),
            Base64.encodeToString(wrapped, Base64.NO_WRAP), false
          )
          storeMetadata(vaultId, meta)
          VaultPaths.vaultDirectory(context, vaultId)
          onResult(stateMap(vaultId, meta))
        } catch (e: Exception) {
          deleteWrappingKey(vaultId)
          onError(mapKeyError(e))
        } finally {
          bundle.zeroize()
        }
      }
      if (requireBiometric) {
        prompt(activity!!, "Create Medora vault", cipher,
          onSuccess = finish,
          onFailure = { status ->
            bundle.zeroize()
            deleteWrappingKey(vaultId)
            onError(vaultError(statusToErrorCode(status), "Vault creation was not authenticated."))
          })
      } else {
        finish(cipher)
      }
    } catch (e: Exception) {
      deleteWrappingKey(vaultId)
      onError(mapKeyError(e))
    }
  }

  fun keyState(vaultId: String): Map<String, Any?> {
    val meta = metadata(vaultId) ?: return mapOf(
      "vaultId" to vaultId, "status" to "absent", "authRequired" to false,
      "enrollmentBound" to false, "wrapping" to "none"
    )
    return stateMap(vaultId, meta)
  }

  fun unlock(
    vaultId: String, reason: String, activity: FragmentActivity?,
    onResult: (Map<String, Any?>) -> Unit, onError: (Exception) -> Unit
  ) {
    val meta = metadata(vaultId)
    if (meta == null) {
      onError(vaultError("vault_not_found", "Vault has not been created.")); return
    }
    if (meta.invalidated) {
      onResult(gateMap("enrollment_changed")); return
    }
    synchronized(unlocked) {
      if (unlocked.containsKey(vaultId)) {
        onResult(gateMap("authenticated")); return
      }
    }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    try {
      cipher.init(
        Cipher.DECRYPT_MODE, wrappingKey(vaultId),
        GCMParameterSpec(128, Base64.decode(meta.ivBase64, Base64.NO_WRAP))
      )
    } catch (e: KeyPermanentlyInvalidatedException) {
      markInvalidated(vaultId, meta)
      onResult(gateMap("enrollment_changed")); return
    } catch (e: Exception) {
      onError(mapKeyError(e)); return
    }
    val finish = { authedCipher: Cipher ->
      try {
        val bundle = authedCipher.doFinal(Base64.decode(meta.wrappedBase64, Base64.NO_WRAP))
        if (bundle.size != 64) throw vaultError("key_invalidated", "Wrapped vault key bundle is malformed.")
        val keys = VaultKeys(bundle.copyOfRange(0, 32), bundle.copyOfRange(32, 64))
        bundle.zeroize()
        synchronized(unlocked) { unlocked[vaultId] = keys }
        onResult(gateMap(if (meta.requireBiometric) "authenticated" else "no_auth_required"))
      } catch (e: Exception) {
        onError(mapKeyError(e))
      }
    }
    if (!meta.requireBiometric) {
      finish(cipher); return
    }
    if (activity == null) {
      onResult(gateMap("unavailable")); return
    }
    when (BiometricManager.from(context)
      .canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG)) {
      BiometricManager.BIOMETRIC_SUCCESS -> Unit
      BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED -> {
        onResult(gateMap("not_enrolled")); return
      }
      else -> {
        onResult(gateMap("unavailable")); return
      }
    }
    prompt(activity, reason, cipher, onSuccess = finish,
      onFailure = { status -> onResult(gateMap(status)) })
  }

  fun lockVault(vaultId: String) {
    synchronized(unlocked) { unlocked.remove(vaultId)?.zeroize() }
  }

  /**
   * File key for crypto operations. Auto-unwraps only when the vault does not
   * require biometrics; otherwise the app must call unlockVault explicitly.
   */
  fun fileKey(vaultId: String): ByteArray {
    synchronized(unlocked) { unlocked[vaultId]?.let { return it.fileKey.copyOf() } }
    val meta = metadata(vaultId) ?: throw vaultError("vault_not_found", "Vault has not been created.")
    if (meta.invalidated) {
      throw vaultError("enrollment_changed", "Biometric enrollment changed; vault key invalidated.")
    }
    if (meta.requireBiometric) throw vaultError("vault_locked", "Vault is locked; unlock with biometrics first.")
    var failure: Exception? = null
    unlock(vaultId, "Unlock Medora vault", null,
      onResult = {}, onError = { failure = it })
    failure?.let { throw it }
    synchronized(unlocked) {
      return unlocked[vaultId]?.fileKey?.copyOf()
        ?: throw vaultError("vault_locked", "Vault is locked.")
    }
  }

  fun revealDatabaseKey(
    vaultId: String, reason: String, activity: FragmentActivity?,
    onResult: (String) -> Unit, onError: (Exception) -> Unit
  ) {
    unlock(vaultId, reason, activity,
      onResult = { gate ->
        val status = gate["status"] as? String
        if (status == "authenticated" || status == "no_auth_required") {
          synchronized(unlocked) {
            val key = unlocked[vaultId]?.databaseKey
            if (key != null) onResult(key.hexString())
            else onError(vaultError("vault_locked", "Vault is locked."))
          }
        } else {
          onError(vaultError(statusToErrorCode(status ?: "denied"), "Biometric authentication did not succeed."))
        }
      },
      onError = onError)
  }

  fun destroyVault(vaultId: String) {
    lockVault(vaultId)
    deleteWrappingKey(vaultId)
    SecureDelete.deleteQuietly(metadataFile(vaultId))
  }

  // MARK: - Keystore

  private fun alias(vaultId: String) = "medora.vault.${VaultPaths.vaultDirName(vaultId)}.wrap"

  private fun wrappingKey(vaultId: String): SecretKey {
    val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    return (keyStore.getEntry(alias(vaultId), null) as? KeyStore.SecretKeyEntry)?.secretKey
      ?: throw vaultError("key_not_found", "Vault wrapping key is missing.")
  }

  private fun generateWrappingKey(vaultId: String, requireBiometric: Boolean): String {
    fun spec(strongBox: Boolean): KeyGenParameterSpec {
      val builder = KeyGenParameterSpec.Builder(
        alias(vaultId),
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .setRandomizedEncryptionRequired(true)
      if (requireBiometric) {
        builder.setUserAuthenticationRequired(true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          builder.setUserAuthenticationParameters(
            0, KeyProperties.AUTH_BIOMETRIC_STRONG
          )
        } else {
          @Suppress("DEPRECATION")
          builder.setUserAuthenticationValidityDurationSeconds(-1)
        }
        builder.setInvalidatedByBiometricEnrollment(true)
      }
      if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        builder.setIsStrongBoxBacked(true)
      }
      return builder.build()
    }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    return try {
      generator.init(spec(strongBox = true))
      generator.generateKey()
      "android_strongbox"
    } catch (e: StrongBoxUnavailableException) {
      generator.init(spec(strongBox = false))
      generator.generateKey()
      "android_keystore"
    }
  }

  private fun deleteWrappingKey(vaultId: String) {
    try {
      val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
      if (keyStore.containsAlias(alias(vaultId))) keyStore.deleteEntry(alias(vaultId))
    } catch (e: Exception) {
      // Best effort; destroyVault also removes wrapped bundle + metadata.
    }
  }

  // MARK: - BiometricPrompt

  private fun prompt(
    activity: FragmentActivity, title: String, cipher: Cipher,
    onSuccess: (Cipher) -> Unit, onFailure: (String) -> Unit
  ) {
    val executor = ContextCompat.getMainExecutor(context)
    val prompt = BiometricPrompt(
      activity, executor,
      object : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
          val authed = result.cryptoObject?.cipher
          if (authed != null) onSuccess(authed) else onFailure("denied")
        }

        override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
          onFailure(
            when (errorCode) {
              BiometricPrompt.ERROR_USER_CANCELED,
              BiometricPrompt.ERROR_NEGATIVE_BUTTON,
              BiometricPrompt.ERROR_CANCELED -> "cancelled"
              BiometricPrompt.ERROR_LOCKOUT,
              BiometricPrompt.ERROR_LOCKOUT_PERMANENT -> "lockout"
              BiometricPrompt.ERROR_NO_BIOMETRICS -> "not_enrolled"
              BiometricPrompt.ERROR_HW_NOT_PRESENT,
              BiometricPrompt.ERROR_HW_UNAVAILABLE -> "unavailable"
              else -> "denied"
            }
          )
        }
        // onAuthenticationFailed (single bad attempt) intentionally does
        // nothing: the prompt stays up for another try.
      }
    )
    val infoBuilder = BiometricPrompt.PromptInfo.Builder()
      .setTitle(title)
      .setNegativeButtonText("Cancel")
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      infoBuilder.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
    }
    prompt.authenticate(infoBuilder.build(), BiometricPrompt.CryptoObject(cipher))
  }

  // MARK: - Metadata storage (noBackupFilesDir)

  private fun metadataFile(vaultId: String): File {
    val dir = File(context.noBackupFilesDir, "medora-vault-keys")
    if (!dir.exists()) dir.mkdirs()
    return File(dir, "${VaultPaths.vaultDirName(vaultId)}.json")
  }

  private fun metadata(vaultId: String): Metadata? {
    val file = metadataFile(vaultId)
    if (!file.isFile) return null
    return try {
      val json = JSONObject(file.readText(Charsets.UTF_8))
      Metadata(
        json.getBoolean("requireBiometric"),
        json.getString("wrapping"),
        json.getString("createdAt"),
        json.getString("iv"),
        json.getString("wrapped"),
        json.optBoolean("invalidated", false)
      )
    } catch (e: Exception) {
      null
    }
  }

  private fun storeMetadata(vaultId: String, meta: Metadata) {
    val json = JSONObject()
      .put("requireBiometric", meta.requireBiometric)
      .put("wrapping", meta.wrapping)
      .put("createdAt", meta.createdAt)
      .put("iv", meta.ivBase64)
      .put("wrapped", meta.wrappedBase64)
      .put("invalidated", meta.invalidated)
    metadataFile(vaultId).writeText(json.toString(), Charsets.UTF_8)
  }

  private fun markInvalidated(vaultId: String, meta: Metadata) {
    meta.invalidated = true
    try {
      storeMetadata(vaultId, meta)
    } catch (e: Exception) {
      // State still reported as enrollment_changed for this call.
    }
  }

  private fun stateMap(vaultId: String, meta: Metadata): Map<String, Any?> {
    val isUnlocked = synchronized(unlocked) { unlocked.containsKey(vaultId) }
    return mapOf(
      "vaultId" to vaultId,
      "status" to when {
        meta.invalidated -> "invalidated"
        isUnlocked -> "unlocked"
        else -> "locked"
      },
      "authRequired" to meta.requireBiometric,
      "enrollmentBound" to meta.requireBiometric,
      "wrapping" to meta.wrapping,
      "createdAt" to meta.createdAt
    )
  }

  private fun gateMap(status: String): Map<String, Any?> =
    mapOf("status" to status, "method" to if (status == "no_auth_required") "none" else "biometric_strong")

  private fun statusToErrorCode(status: String): String = when (status) {
    "cancelled" -> "cancelled"
    "lockout" -> "biometric_lockout"
    "not_enrolled" -> "biometric_not_enrolled"
    "unavailable" -> "biometric_unavailable"
    "enrollment_changed" -> "enrollment_changed"
    else -> "biometric_denied"
  }

  private fun mapKeyError(e: Exception): Exception = when (e) {
    is expo.modules.kotlin.exception.CodedException -> e
    is KeyPermanentlyInvalidatedException ->
      vaultError("enrollment_changed", "Biometric enrollment changed; vault key invalidated.")
    else -> vaultError("io_error", "Vault key operation failed.")
  }
}
