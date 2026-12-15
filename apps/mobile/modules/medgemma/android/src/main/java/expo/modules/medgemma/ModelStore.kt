package expo.modules.medgemma

import android.content.Context
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest

/**
 * Resolves the on-disk model location. Two layouts are recognised:
 * 1. Engine layout: `filesDir/models/<modelId>.litertlm`
 *    (+ `<modelId>.json` metadata with `licenseAccepted`).
 * 2. Sibling model-download module layout (the actual downloader):
 *    `noBackupFilesDir/MedoraModelDownload/models/<modelId>/<revision>/model.bin`
 *    with `MedoraModelDownload/state/<modelId>.json` holding
 *    `{ active, rollback, revoked }`. That module refuses to start a
 *    download without license acceptance, so an `active` record implies
 *    acceptance; a revoked/absent active record is refused here.
 * Both are app-private and backup-excluded (PRD §4/§5). This store only
 * verifies presence/size/SHA-256 and removes; downloading is the sibling
 * module's job.
 */
class ModelStore(context: Context) {
  private val modelsDir: File = File(context.filesDir, "models").apply { mkdirs() }
  private val siblingRootDir: File = File(context.noBackupFilesDir, "MedoraModelDownload")

  data class ResolvedModel(
    val metadata: InstalledModelMetadata,
    val file: File,
  )

  fun modelFile(modelId: String): File {
    assertValidModelId(modelId)
    return File(modelsDir, "$modelId.litertlm")
  }

  fun metadataFile(modelId: String): File {
    assertValidModelId(modelId)
    return File(modelsDir, "$modelId.json")
  }

  fun cacheDir(modelId: String): File {
    assertValidModelId(modelId)
    return File(modelsDir, "$modelId-cache").apply { mkdirs() }
  }

  fun readMetadata(modelId: String): InstalledModelMetadata? {
    val file = metadataFile(modelId)
    if (!file.isFile) return null
    return InstalledModelMetadata.fromJson(JSONObject(file.readText()))
  }

  /** Verify an installed asset in either recognised layout. */
  fun verifyInstalled(modelId: String): InstalledModelMetadata =
    resolveInstalled(modelId).metadata

  /** Verified metadata + actual model file (for `load`). */
  fun resolveInstalled(modelId: String): ResolvedModel {
    val file = modelFile(modelId)
    val metadata = readMetadata(modelId)
    if (file.isFile || metadata != null) {
      return verifyPrimary(file, metadata)
    }
    resolveSibling(modelId)?.let { return it }
    throw EngineNativeException(
      "offline_asset_unavailable",
      "Model asset is not installed on this device.",
    )
  }

  fun resolvedModelFile(modelId: String): File = resolveInstalled(modelId).file

  private fun verifyPrimary(
    file: File,
    metadata: InstalledModelMetadata?,
  ): ResolvedModel {
    if (metadata == null) {
      throw EngineNativeException(
        "integrity_failure",
        "Model metadata is missing; refusing to use an unverified asset.",
      )
    }
    if (metadata.licenseAccepted != true) {
      throw EngineNativeException(
        "license_not_accepted",
        "The model license has not been accepted.",
      )
    }
    if (!file.isFile) {
      throw EngineNativeException(
        "offline_asset_unavailable",
        "Model asset is not installed on this device.",
      )
    }
    verifyFile(file, metadata)
    return ResolvedModel(metadata, file)
  }

  /** Sibling model-download layout; null when no state file exists. */
  private fun resolveSibling(modelId: String): ResolvedModel? {
    assertValidModelId(modelId)
    val stateFile = File(File(siblingRootDir, "state"), "$modelId.json")
    if (!stateFile.isFile) return null
    val json = JSONObject(stateFile.readText())
    val active = json.optJSONObject("active")
      ?: throw EngineNativeException(
        "offline_asset_unavailable",
        "No active model revision is installed on this device.",
      )
    if (active.optString("state") == "revoked") {
      throw EngineNativeException(
        "integrity_failure",
        "The installed model revision has been revoked.",
      )
    }
    val relativePath = active.optString("relativePath")
    if (relativePath.isEmpty() || relativePath.split("/").contains("..")) {
      throw EngineNativeException(
        "integrity_failure",
        "Installed model state is malformed; refusing to use it.",
      )
    }
    val file = File(siblingRootDir, relativePath).canonicalFile
    val root = siblingRootDir.canonicalFile
    if (!file.path.startsWith(root.path + File.separator)) {
      throw EngineNativeException(
        "integrity_failure",
        "Installed model path escapes the model store.",
      )
    }
    if (!file.isFile) {
      throw EngineNativeException(
        "offline_asset_unavailable",
        "Model asset is not installed on this device.",
      )
    }
    // License acceptance was enforced by the download module before the
    // transfer started, so an active record implies acceptance.
    val metadata = try {
      InstalledModelMetadata(
        modelId = modelId,
        revision = active.getString("revision"),
        bytes = active.getLong("bytes"),
        sha256 = active.getString("sha256"),
        installedAt = active.getString("installedAt"),
        runtimeMinVersion = active.getString("runtimeMinVersion"),
        policyVersion = active.getString("policyVersion"),
        licenseAccepted = true,
      )
    } catch (error: org.json.JSONException) {
      throw EngineNativeException(
        "integrity_failure",
        "Installed model state is malformed; refusing to use it.",
      )
    }
    verifyFile(file, metadata)
    return ResolvedModel(metadata, file)
  }

  private fun verifyFile(file: File, metadata: InstalledModelMetadata) {
    if (file.length() != metadata.bytes) {
      throw EngineNativeException(
        "integrity_failure",
        "Model size does not match its manifest.",
      )
    }
    if (!sha256Hex(file).equals(metadata.sha256, ignoreCase = true)) {
      throw EngineNativeException(
        "integrity_failure",
        "Model SHA-256 does not match its manifest.",
      )
    }
  }

  fun remove(modelId: String) {
    modelFile(modelId).delete()
    metadataFile(modelId).delete()
    cacheDir(modelId).deleteRecursively()
    // Sibling layout: prefer the download module's own remove API at the
    // app layer so its bookkeeping stays consistent; this fallback
    // guarantees the weights are actually gone.
    File(File(siblingRootDir, "models"), modelId).deleteRecursively()
    File(File(siblingRootDir, "state"), "$modelId.json").delete()
  }

  /** Streaming SHA-256 (1 MiB chunks); the 4.69 GB file is never in memory. */
  fun sha256Hex(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    FileInputStream(file).use { input ->
      val buffer = ByteArray(1_048_576)
      while (true) {
        val read = input.read(buffer)
        if (read <= 0) break
        digest.update(buffer, 0, read)
      }
    }
    // Explicit loop instead of joinToString: this module compiles with
    // -Xskip-metadata-version-check against the Kotlin 2.4 stdlib from
    // litertlm-android while the compiler is 2.2.0 (see build.gradle).
    val hexDigits = "0123456789abcdef"
    val builder = StringBuilder()
    for (byte in digest.digest()) {
      val value = byte.toInt() and 0xff
      builder.append(hexDigits[value ushr 4])
      builder.append(hexDigits[value and 0x0f])
    }
    return builder.toString()
  }

  companion object {
    fun assertValidModelId(modelId: String) {
      val valid = modelId.isNotEmpty() &&
        modelId.length <= 128 &&
        !modelId.contains("..") &&
        modelId.all { it.isLetterOrDigit() || it == '.' || it == '_' || it == '-' }
      if (!valid) {
        throw EngineNativeException("invalid_input", "Invalid modelId.")
      }
    }
  }
}
