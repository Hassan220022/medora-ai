package win.medora.securevault

import androidx.fragment.app.FragmentActivity
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class EncryptFileRecord : Record {
  @Field var vaultId: String = ""
  @Field var sourcePath: String = ""
  @Field var destinationPath: String = ""
  @Field var deleteSourceAfterSuccess: Boolean = false
}

class DecryptFileRecord : Record {
  @Field var vaultId: String = ""
  @Field var sourcePath: String = ""
  @Field var destinationPath: String = ""
}

/**
 * Expo module bridge. All crypto/key work lives in VaultCrypto/KeyManager;
 * this layer only validates arguments and shapes results. No PHI is logged.
 */
class SecureVaultModule : Module() {
  private val context
    get() = appContext.reactContext
      ?: throw vaultError("unsupported", "React context unavailable.")

  private fun keyManager() = KeyManager(context)
  private fun activity(): FragmentActivity? =
    appContext.currentActivity as? FragmentActivity

  /**
   * Expo SDK 58 `Promise` has no `reject(Exception)` overload — only
   * `reject(CodedException)` and `reject(code, message, cause)`. Coded
   * errors keep their stable code; anything else is reported generically
   * so paths/PHI never reach JS.
   */
  private fun rejectVault(promise: Promise, error: Exception) {
    if (error is CodedException) {
      promise.reject(error)
    } else {
      promise.reject("io_error", "Vault operation failed.", error)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("SecureVault")

    Function("isAvailable") { true }

    AsyncFunction("getVaultDirectory") { vaultId: String ->
      VaultPaths.validateVaultId(vaultId)
      VaultPaths.vaultDirectory(context, vaultId).absolutePath
    }

    AsyncFunction("ensureVault") { vaultId: String, requireBiometric: Boolean, promise: Promise ->
      try {
        VaultPaths.validateVaultId(vaultId)
        keyManager().ensureVault(vaultId, requireBiometric, activity(),
          onResult = { promise.resolve(it) },
          onError = { rejectVault(promise, it) })
      } catch (e: Exception) {
        rejectVault(promise, e)
      }
    }

    AsyncFunction("getKeyState") { vaultId: String ->
      VaultPaths.validateVaultId(vaultId)
      keyManager().keyState(vaultId)
    }

    AsyncFunction("unlockVault") { vaultId: String, reason: String, promise: Promise ->
      try {
        VaultPaths.validateVaultId(vaultId)
        keyManager().unlock(vaultId, reason, activity(),
          onResult = { promise.resolve(it) },
          onError = { rejectVault(promise, it) })
      } catch (e: Exception) {
        rejectVault(promise, e)
      }
    }

    AsyncFunction("lockVault") { vaultId: String ->
      VaultPaths.validateVaultId(vaultId)
      keyManager().lockVault(vaultId)
    }

    AsyncFunction("encryptFile") { request: EncryptFileRecord ->
      VaultPaths.validateVaultId(request.vaultId)
      val source = VaultPaths.sandboxFile(context, request.sourcePath)
      val destination = VaultPaths.sandboxFile(context, request.destinationPath)
      val fileKey = keyManager().fileKey(request.vaultId)
      try {
        val result = VaultCrypto.encrypt(source, destination, request.vaultId, fileKey)
        if (request.deleteSourceAfterSuccess) SecureDelete.delete(source)
        mapOf(
          "destinationPath" to destination.absolutePath,
          "plaintextBytes" to result.plaintextBytes,
          "containerBytes" to result.containerBytes,
          "chunkCount" to result.chunkCount,
          "sha256Plaintext" to result.sha256Plaintext
        )
      } finally {
        fileKey.zeroize()
      }
    }

    AsyncFunction("decryptFile") { request: DecryptFileRecord ->
      VaultPaths.validateVaultId(request.vaultId)
      val source = VaultPaths.sandboxFile(context, request.sourcePath)
      val destination = VaultPaths.sandboxFile(context, request.destinationPath)
      val fileKey = keyManager().fileKey(request.vaultId)
      try {
        val result = VaultCrypto.decrypt(source, destination, request.vaultId, fileKey)
        mapOf(
          "destinationPath" to destination.absolutePath,
          "plaintextBytes" to result.plaintextBytes,
          "chunkCount" to result.chunkCount,
          "sha256Plaintext" to result.sha256Plaintext
        )
      } finally {
        fileKey.zeroize()
      }
    }

    AsyncFunction("revealDatabaseKeyForSqlCipher") { vaultId: String, reason: String, promise: Promise ->
      try {
        VaultPaths.validateVaultId(vaultId)
        keyManager().revealDatabaseKey(vaultId, reason, activity(),
          onResult = { promise.resolve(it) },
          onError = { rejectVault(promise, it) })
      } catch (e: Exception) {
        rejectVault(promise, e)
      }
    }

    AsyncFunction("secureDelete") { path: String ->
      SecureDelete.delete(VaultPaths.sandboxFile(context, path))
    }

    AsyncFunction("applyBackupExclusion") { path: String ->
      val file = VaultPaths.sandboxFile(context, path)
      // Per-file exclusion is not an Android API: exclusion comes from living
      // under noBackupFilesDir plus app-level dataExtractionRules. Report
      // honestly instead of pretending a flag was set.
      mapOf(
        "path" to file.absolutePath,
        "excludedFromBackup" to VaultPaths.isBackupExcluded(context, file),
        "protection" to "android_private"
      )
    }

    AsyncFunction("destroyVault") { vaultId: String ->
      VaultPaths.validateVaultId(vaultId)
      keyManager().destroyVault(vaultId)
    }
  }
}
