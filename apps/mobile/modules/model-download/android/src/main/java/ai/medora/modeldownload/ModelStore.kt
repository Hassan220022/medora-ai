package ai.medora.modeldownload

import android.content.Context
import android.os.StatFs
import java.io.File
import java.io.RandomAccessFile
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.time.Instant
import org.json.JSONArray
import org.json.JSONObject

// Wire models (mirror src/types.ts and @medora/contracts)

data class ManifestChunkData(
  val index: Int,
  val bytes: Long,
  val sha256: String,
  val url: String,
) {
  fun toJson(): JSONObject =
    JSONObject()
      .put("index", index)
      .put("bytes", bytes)
      .put("sha256", sha256)
      .put("url", url)

  companion object {
    fun fromJson(json: JSONObject): ManifestChunkData =
      ManifestChunkData(
        index = json.getInt("index"),
        bytes = json.getLong("bytes"),
        sha256 = json.getString("sha256"),
        url = json.getString("url"),
      )
  }
}

data class ModelManifestData(
  val modelId: String,
  val revision: String,
  val runtimeMinVersion: String,
  val downloadBytes: Long,
  val sha256: String,
  val chunks: List<ManifestChunkData>,
  val licenseNotice: String,
  val policyVersion: String,
  val supportedFeatures: List<String>,
  val signedAt: String,
  val signature: String,
  val revoked: Boolean,
) {
  val sortedChunks: List<ManifestChunkData>
    get() = chunks.sortedBy { it.index }

  fun offsetOf(chunkIndex: Int): Long =
    sortedChunks.filter { it.index < chunkIndex }.sumOf { it.bytes }

  fun toJson(): JSONObject =
    JSONObject()
      .put("modelId", modelId)
      .put("revision", revision)
      .put("runtimeMinVersion", runtimeMinVersion)
      .put("downloadBytes", downloadBytes)
      .put("sha256", sha256)
      .put("chunks", JSONArray(sortedChunks.map { it.toJson() }))
      .put("licenseNotice", licenseNotice)
      .put("policyVersion", policyVersion)
      .put("supportedFeatures", JSONArray(supportedFeatures))
      .put("signedAt", signedAt)
      .put("signature", signature)
      .put("revoked", revoked)

  companion object {
    fun fromJson(json: JSONObject): ModelManifestData {
      val chunksJson = json.getJSONArray("chunks")
      val featuresJson = json.getJSONArray("supportedFeatures")
      return ModelManifestData(
        modelId = json.getString("modelId"),
        revision = json.getString("revision"),
        runtimeMinVersion = json.getString("runtimeMinVersion"),
        downloadBytes = json.getLong("downloadBytes"),
        sha256 = json.getString("sha256"),
        chunks =
          (0 until chunksJson.length()).map {
            ManifestChunkData.fromJson(chunksJson.getJSONObject(it))
          },
        licenseNotice = json.getString("licenseNotice"),
        policyVersion = json.getString("policyVersion"),
        supportedFeatures =
          (0 until featuresJson.length()).map { featuresJson.getString(it) },
        signedAt = json.getString("signedAt"),
        signature = json.getString("signature"),
        revoked = json.optBoolean("revoked", false),
      )
    }

    fun parse(json: String): ModelManifestData =
      try {
        fromJson(JSONObject(json))
      } catch (e: Exception) {
        throw ModelDownloadFailure.invalidInput("Could not decode model manifest: ${e.message}")
      }
  }
}

data class DownloadOptionsData(
  var requireWifi: Boolean,
  var allowMetered: Boolean,
  var userConsented: Boolean? = null,
  var licenseAccepted: Boolean? = null,
) {
  fun toJson(): JSONObject =
    JSONObject()
      .put("requireWifi", requireWifi)
      .put("allowMetered", allowMetered)
      .put("userConsented", userConsented ?: JSONObject.NULL)
      .put("licenseAccepted", licenseAccepted ?: JSONObject.NULL)

  companion object {
    fun fromJson(json: JSONObject): DownloadOptionsData =
      DownloadOptionsData(
        requireWifi = json.optBoolean("requireWifi", true),
        allowMetered = json.optBoolean("allowMetered", false),
        userConsented =
          if (json.has("userConsented") && !json.isNull("userConsented")) {
            json.getBoolean("userConsented")
          } else {
            null
          },
        licenseAccepted =
          if (json.has("licenseAccepted") && !json.isNull("licenseAccepted")) {
            json.getBoolean("licenseAccepted")
          } else {
            null
          },
      )

    fun parse(json: String): DownloadOptionsData =
      try {
        fromJson(JSONObject(json))
      } catch (e: Exception) {
        throw ModelDownloadFailure.invalidInput("Could not decode download options: ${e.message}")
      }
  }
}

data class InstalledRecordData(
  val modelId: String,
  val revision: String,
  val bytes: Long,
  val sha256: String,
  val installedAt: String,
  val runtimeMinVersion: String,
  val policyVersion: String,
  var state: String, // active | rollback | revoked
  val relativePath: String,
  var lastRevocationCheckAt: String? = null,
  var revokedAt: String? = null,
) {
  fun toJson(): JSONObject =
    JSONObject()
      .put("modelId", modelId)
      .put("revision", revision)
      .put("bytes", bytes)
      .put("sha256", sha256)
      .put("installedAt", installedAt)
      .put("runtimeMinVersion", runtimeMinVersion)
      .put("policyVersion", policyVersion)
      .put("state", state)
      .put("relativePath", relativePath)
      .put("lastRevocationCheckAt", lastRevocationCheckAt ?: JSONObject.NULL)
      .put("revokedAt", revokedAt ?: JSONObject.NULL)

  /** Map shape returned across the Expo bridge (nulls omitted). */
  fun asMap(): Map<String, Any> {
    val map =
      mutableMapOf<String, Any>(
        "modelId" to modelId,
        "revision" to revision,
        "bytes" to bytes,
        "sha256" to sha256,
        "installedAt" to installedAt,
        "runtimeMinVersion" to runtimeMinVersion,
        "policyVersion" to policyVersion,
        "state" to state,
        "relativePath" to relativePath,
      )
    lastRevocationCheckAt?.let { map["lastRevocationCheckAt"] = it }
    revokedAt?.let { map["revokedAt"] = it }
    return map
  }

  companion object {
    fun fromJson(json: JSONObject): InstalledRecordData =
      InstalledRecordData(
        modelId = json.getString("modelId"),
        revision = json.getString("revision"),
        bytes = json.getLong("bytes"),
        sha256 = json.getString("sha256"),
        installedAt = json.getString("installedAt"),
        runtimeMinVersion = json.getString("runtimeMinVersion"),
        policyVersion = json.getString("policyVersion"),
        state = json.getString("state"),
        relativePath = json.getString("relativePath"),
        lastRevocationCheckAt = json.optString("lastRevocationCheckAt").ifEmpty { null },
        revokedAt = json.optString("revokedAt").ifEmpty { null },
      )
  }
}

/** Per-model lifecycle state persisted next to the weights. */
data class ModelStateData(
  var active: InstalledRecordData? = null,
  var rollback: InstalledRecordData? = null,
  val revoked: MutableList<InstalledRecordData> = mutableListOf(),
  var lastRevocationCheckAt: String? = null,
) {
  fun toJson(): JSONObject =
    JSONObject()
      .put("active", active?.toJson() ?: JSONObject.NULL)
      .put("rollback", rollback?.toJson() ?: JSONObject.NULL)
      .put("revoked", JSONArray(revoked.map { it.toJson() }))
      .put("lastRevocationCheckAt", lastRevocationCheckAt ?: JSONObject.NULL)

  companion object {
    fun fromJson(json: JSONObject): ModelStateData {
      val revokedJson = json.optJSONArray("revoked") ?: JSONArray()
      return ModelStateData(
        active =
          json.optJSONObject("active")?.let { InstalledRecordData.fromJson(it) },
        rollback =
          json.optJSONObject("rollback")?.let { InstalledRecordData.fromJson(it) },
        revoked =
          (0 until revokedJson.length())
            .map { InstalledRecordData.fromJson(revokedJson.getJSONObject(it)) }
            .toMutableList(),
        lastRevocationCheckAt =
          json.optString("lastRevocationCheckAt").ifEmpty { null },
      )
    }
  }
}

/** Persisted in-flight download, so restart/network loss can resume. */
data class DownloadStateData(
  var manifest: ModelManifestData,
  var canonicalPayload: String,
  var options: DownloadOptionsData,
  var verifiedChunkIndexes: MutableSet<Int> = mutableSetOf(),
  var chunkETags: MutableMap<Int, String> = mutableMapOf(),
  /** Byte-range resume within the current chunk (Android streams to staging). */
  var partialChunkIndex: Int = -1,
  var partialChunkBytes: Long = 0,
  var status: String = "downloading", // downloading | paused | cancelled | error
  var pauseReason: String? = null,
  var updatedAt: String = Instant.now().toString(),
) {
  val verifiedBytes: Long
    get() = manifest.chunks.filter { verifiedChunkIndexes.contains(it.index) }
      .sumOf { it.bytes }

  fun toJson(): JSONObject =
    JSONObject()
      .put("manifest", manifest.toJson())
      .put("canonicalPayload", canonicalPayload)
      .put("options", options.toJson())
      .put("verifiedChunkIndexes", JSONArray(verifiedChunkIndexes.sorted()))
      .put(
        "chunkETags",
        JSONObject().apply { chunkETags.forEach { (k, v) -> put(k.toString(), v) } },
      )
      .put("partialChunkIndex", partialChunkIndex)
      .put("partialChunkBytes", partialChunkBytes)
      .put("status", status)
      .put("pauseReason", pauseReason ?: JSONObject.NULL)
      .put("updatedAt", updatedAt)

  companion object {
    fun fromJson(json: JSONObject): DownloadStateData {
      val verifiedJson = json.optJSONArray("verifiedChunkIndexes") ?: JSONArray()
      val etagsJson = json.optJSONObject("chunkETags") ?: JSONObject()
      val etags = mutableMapOf<Int, String>()
      etagsJson.keys().forEach { key ->
        key.toIntOrNull()?.let { etags[it] = etagsJson.getString(key) }
      }
      return DownloadStateData(
        manifest = ModelManifestData.fromJson(json.getJSONObject("manifest")),
        canonicalPayload = json.getString("canonicalPayload"),
        options = DownloadOptionsData.fromJson(json.getJSONObject("options")),
        verifiedChunkIndexes =
          (0 until verifiedJson.length()).map { verifiedJson.getInt(it) }.toMutableSet(),
        chunkETags = etags,
        partialChunkIndex = json.optInt("partialChunkIndex", -1),
        partialChunkBytes = json.optLong("partialChunkBytes", 0),
        status = json.optString("status", "paused"),
        pauseReason = json.optString("pauseReason").ifEmpty { null },
        updatedAt = json.optString("updatedAt", ""),
      )
    }
  }
}

/**
 * Private on-device model store under `noBackupFilesDir` — excluded from
 * Auto Backup and device transfer by construction (PRD §4/§5).
 *
 * Layout:
 *   MedoraModelDownload/models/<modelId>/<revision>/model.bin
 *   MedoraModelDownload/staging/<modelId>--<revision>.part
 *   MedoraModelDownload/state/<modelId>.json
 *   MedoraModelDownload/downloads/<modelId>.json
 *
 * Medical records live in the separate encrypted vault; nothing here ever
 * touches them, so removing a model cannot affect records.
 */
class ModelStore(context: Context) {
  private val root = File(context.noBackupFilesDir, "MedoraModelDownload")

  init {
    listOf("models", "staging", "state", "downloads").forEach {
      File(root, it).mkdirs()
    }
  }

  fun modelFile(modelId: String, revision: String): File =
    File(root, "models/$modelId/$revision/model.bin")

  fun relativeModelPath(modelId: String, revision: String): String =
    "models/$modelId/$revision/model.bin"

  fun stagingFile(modelId: String, revision: String): File =
    File(root, "staging/$modelId--$revision.part")

  private fun stateFile(modelId: String) = File(root, "state/$modelId.json")

  private fun downloadStateFile(modelId: String) = File(root, "downloads/$modelId.json")

  fun freeStorageBytes(): Long = StatFs(root.absolutePath).availableBytes

  // JSON state persistence (write temp + atomic rename + fsync)

  private fun saveJson(file: File, json: JSONObject) {
    synchronized(lock) {
      val temp = File(file.parentFile, "${file.name}.tmp-${System.nanoTime()}")
      RandomAccessFile(temp, "rw").use { raf ->
        raf.write(json.toString().toByteArray(Charsets.UTF_8))
        raf.fd.sync()
      }
      try {
        Files.move(
          temp.toPath(),
          file.toPath(),
          StandardCopyOption.ATOMIC_MOVE,
          StandardCopyOption.REPLACE_EXISTING,
        )
      } catch (_: Exception) {
        Files.move(temp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
      }
      fsyncDirectory(file.parentFile)
    }
  }

  fun fsyncDirectory(dir: File?) {
    if (dir == null) return
    try {
      RandomAccessFile(dir, "r").use { it.fd.sync() }
    } catch (_: Exception) {
      // Directory fsync is best-effort on some filesystems.
    }
  }

  fun loadModelState(modelId: String): ModelStateData {
    val file = stateFile(modelId)
    if (!file.exists()) return ModelStateData()
    return try {
      ModelStateData.fromJson(JSONObject(file.readText()))
    } catch (_: Exception) {
      ModelStateData()
    }
  }

  fun saveModelState(state: ModelStateData, modelId: String) =
    saveJson(stateFile(modelId), state.toJson())

  fun loadDownloadState(modelId: String): DownloadStateData? {
    val file = downloadStateFile(modelId)
    if (!file.exists()) return null
    return try {
      DownloadStateData.fromJson(JSONObject(file.readText()))
    } catch (_: Exception) {
      null
    }
  }

  fun saveDownloadState(state: DownloadStateData) {
    state.updatedAt = Instant.now().toString()
    saveJson(downloadStateFile(state.manifest.modelId), state.toJson())
  }

  fun clearDownloadState(modelId: String) {
    downloadStateFile(modelId).delete()
  }

  // Staging file

  /**
   * Create (or resize) the staging file to the exact manifest size. A
   * size-mismatched staging file belongs to another revision and is
   * discarded; verified chunks are only trusted via the download state,
   * whose manifest hash must match (checked before enqueue).
   */
  fun prepareStagingFile(manifest: ModelManifestData): File {
    val file = stagingFile(manifest.modelId, manifest.revision)
    if (file.exists() && file.length() == manifest.downloadBytes) return file
    file.delete()
    RandomAccessFile(file, "rw").use { raf ->
      raf.setLength(manifest.downloadBytes)
      raf.fd.sync()
    }
    return file
  }

  fun discardStaging(modelId: String, revision: String?) {
    if (revision != null) {
      stagingFile(modelId, revision).delete()
    } else {
      File(root, "staging")
        .listFiles()
        ?.filter { it.name.startsWith("$modelId--") }
        ?.forEach { it.delete() }
    }
  }

  // Install / rollback / remove / revocation

  /**
   * Atomically move a fully verified staging file into place and rotate
   * records: previous active becomes the rollback candidate, any older
   * rollback revision is deleted. Caller must have verified the whole-file
   * SHA-256 of the staging file against the manifest first.
   */
  fun installVerifiedStaging(manifest: ModelManifestData): InstalledRecordData {
    val staging = stagingFile(manifest.modelId, manifest.revision)
    val destination = modelFile(manifest.modelId, manifest.revision)
    destination.parentFile?.mkdirs()
    RandomAccessFile(staging, "rw").use { it.fd.sync() }
    try {
      Files.move(
        staging.toPath(),
        destination.toPath(),
        StandardCopyOption.ATOMIC_MOVE,
        StandardCopyOption.REPLACE_EXISTING,
      )
    } catch (_: Exception) {
      Files.move(
        staging.toPath(),
        destination.toPath(),
        StandardCopyOption.REPLACE_EXISTING,
      )
    }
    fsyncDirectory(destination.parentFile)

    val state = loadModelState(manifest.modelId)
    val previousActive = state.active
    if (previousActive != null && previousActive.revision != manifest.revision) {
      val oldRollback = state.rollback
      if (oldRollback != null && oldRollback.revision != previousActive.revision) {
        deleteRevisionFiles(manifest.modelId, oldRollback.revision)
      }
      state.rollback = previousActive.copy(state = "rollback")
    }
    val record =
      InstalledRecordData(
        modelId = manifest.modelId,
        revision = manifest.revision,
        bytes = manifest.downloadBytes,
        sha256 = manifest.sha256.lowercase(),
        installedAt = Instant.now().toString(),
        runtimeMinVersion = manifest.runtimeMinVersion,
        policyVersion = manifest.policyVersion,
        state = "active",
        relativePath = relativeModelPath(manifest.modelId, manifest.revision),
        lastRevocationCheckAt = state.lastRevocationCheckAt,
      )
    state.active = record
    saveModelState(state, manifest.modelId)
    clearDownloadState(manifest.modelId)
    return record
  }

  private fun deleteRevisionFiles(modelId: String, revision: String) {
    modelFile(modelId, revision).parentFile?.deleteRecursively()
  }

  /**
   * Roll back to the retained previous revision. Only a still-approved
   * (non-revoked) candidate whose whole-file hash re-verifies and whose
   * runtime floor the installed runtime satisfies may become active.
   */
  fun rollback(modelId: String, runtimeVersion: String): InstalledRecordData {
    val state = loadModelState(modelId)
    val candidate =
      state.rollback
        ?: throw ModelDownloadFailure.offlineAsset(
          "No previous model revision is retained."
        )
    if (candidate.state == "revoked" || candidate.revokedAt != null) {
      throw ModelDownloadFailure.offlineAsset(
        "The previous model revision has been revoked and cannot be restored."
      )
    }
    if (compareSemver(runtimeVersion, candidate.runtimeMinVersion) < 0) {
      throw ModelDownloadFailure(
        "runtime_failure",
        "Installed runtime $runtimeVersion cannot load the previous revision " +
          "(needs >= ${candidate.runtimeMinVersion}).",
      )
    }
    val file = modelFile(modelId, candidate.revision)
    if (!file.exists()) {
      throw ModelDownloadFailure.offlineAsset("Previous model revision files are missing.")
    }
    if (ManifestVerifier.sha256Hex(file) != candidate.sha256.lowercase()) {
      throw ModelDownloadFailure.integrity(
        "Previous model revision failed integrity verification; rollback refused."
      )
    }
    val newActive = candidate.copy(state = "active")
    state.rollback = state.active?.copy(state = "rollback")
    state.active = newActive
    saveModelState(state, modelId)
    return newActive
  }

  /** Remove every revision and staging file. Records vault is never touched. */
  fun removeModel(modelId: String) {
    File(root, "models/$modelId").deleteRecursively()
    discardStaging(modelId, null)
    clearDownloadState(modelId)
    stateFile(modelId).delete()
  }

  /**
   * Apply a signature-verified manifest seen online: stamp the revocation
   * check, and if it revokes an installed revision, delete those weights
   * immediately and keep a tombstone. If the active revision is revoked
   * and an approved rollback exists, the rollback is promoted.
   */
  fun applyRevocation(manifest: ModelManifestData): InstalledRecordData? {
    val state = loadModelState(manifest.modelId)
    val now = Instant.now().toString()
    state.lastRevocationCheckAt = now
    state.active?.lastRevocationCheckAt = now
    state.rollback?.lastRevocationCheckAt = now

    if (manifest.revoked) {
      val rollback = state.rollback
      if (rollback != null && rollback.revision == manifest.revision) {
        deleteRevisionFiles(manifest.modelId, manifest.revision)
        state.revoked.add(rollback.copy(state = "revoked", revokedAt = now))
        state.rollback = null
      }
      val active = state.active
      if (active != null && active.revision == manifest.revision) {
        deleteRevisionFiles(manifest.modelId, manifest.revision)
        state.revoked.add(active.copy(state = "revoked", revokedAt = now))
        state.active = state.rollback?.copy(state = "active")
        state.rollback = null
      }
      val download = loadDownloadState(manifest.modelId)
      if (download != null && download.manifest.revision == manifest.revision) {
        discardStaging(manifest.modelId, manifest.revision)
        clearDownloadState(manifest.modelId)
      }
    }
    saveModelState(state, manifest.modelId)
    return state.active ?: state.revoked.lastOrNull()
  }

  fun installedModel(modelId: String): InstalledRecordData? =
    loadModelState(modelId).active

  fun listInstalledModels(): List<InstalledRecordData> =
    File(root, "state")
      .listFiles()
      ?.filter { it.name.endsWith(".json") }
      ?.mapNotNull { installedModel(it.name.removeSuffix(".json")) }
      ?.sortedBy { it.modelId }
      ?: emptyList()

  companion object {
    private val lock = Any()

    /** Minimal semver compare for runtime floors ("0.20.1" style). */
    fun compareSemver(a: String, b: String): Int {
      fun parts(version: String): List<Int> =
        version.substringBefore("-").split(".").map { it.toIntOrNull() ?: 0 }
      val pa = parts(a)
      val pb = parts(b)
      for (i in 0 until maxOf(pa.size, pb.size)) {
        val va = pa.getOrElse(i) { 0 }
        val vb = pb.getOrElse(i) { 0 }
        if (va != vb) return if (va < vb) -1 else 1
      }
      return 0
    }
  }
}
