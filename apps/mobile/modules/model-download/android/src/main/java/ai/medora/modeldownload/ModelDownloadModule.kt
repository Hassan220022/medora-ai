package ai.medora.modeldownload

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.lifecycle.Observer
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkManager
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.Promise
import java.util.concurrent.TimeUnit
import org.json.JSONObject

/**
 * Expo bridge for MedoraModelDownload. Transfers run in DownloadWorker
 * (WorkManager foreground work); this module verifies manifests, prepares
 * persisted download state, enqueues/observes the unique work, and forwards
 * progress/state events. Failures reject with a coded exception whose code
 * is a stable EngineErrorCode.
 */
class ModelDownloadModule : Module() {
  private val context: Context
    get() =
      appContext.reactContext
        ?: throw ModelDownloadFailure.runtime("React context unavailable.")

  private val store: ModelStore
    get() = ModelStore(context)

  override fun definition() = ModuleDefinition {
    Name("MedoraModelDownload")

    Events("downloadProgress", "downloadStateChanged")

    AsyncFunction("verifyManifestSignature") {
        canonicalPayload: String, signatureBase64: String, promise: Promise ->
      try {
        promise.resolve(ManifestVerifier.verify(canonicalPayload, signatureBase64))
      } catch (e: Exception) {
        promise.reject(codedException(e))
      }
    }

    AsyncFunction("getReleaseKeyStatus") { promise: Promise ->
      promise.resolve(
        mapOf(
          "isPlaceholder" to ManifestVerifier.isPlaceholderKey,
          "fingerprintSha256" to ManifestVerifier.keyFingerprintSha256,
        )
      )
    }

    AsyncFunction("getFreeStorageBytes") { promise: Promise ->
      promise.resolve(store.freeStorageBytes())
    }

    AsyncFunction("startDownload") {
        manifestJson: String, canonicalPayload: String, optionsJson: String,
        promise: Promise ->
      try {
        val manifest = ModelManifestData.parse(manifestJson)
        val options = DownloadOptionsData.parse(optionsJson)
        ManifestVerifier.verifyAndBind(manifest, canonicalPayload)
        if (manifest.revoked) {
          throw ModelDownloadFailure.offlineAsset(
            "This model revision has been revoked and must not be installed."
          )
        }
        val installed = store.installedModel(manifest.modelId)
        if (installed != null &&
          installed.revision == manifest.revision &&
          installed.sha256.equals(manifest.sha256, ignoreCase = true)
        ) {
          promise.resolve(installed.asMap())
          return@AsyncFunction
        }
        prepareDownloadState(manifest, canonicalPayload, options)
        enqueueAndObserve(manifest.modelId, options, promise)
      } catch (e: Exception) {
        promise.reject(codedException(e))
      }
    }

    AsyncFunction("resumeDownload") {
        modelId: String, optionsJson: String, promise: Promise ->
      try {
        val persisted = store.loadDownloadState(modelId)
        if (persisted == null) {
          val installed = store.installedModel(modelId)
          if (installed != null) {
            promise.resolve(installed.asMap())
          } else {
            promise.reject(
              codedException(
                ModelDownloadFailure.offlineAsset("No staged model download to resume.")
              )
            )
          }
          return@AsyncFunction
        }
        // Re-verify the staged manifest before transferring another byte.
        ManifestVerifier.verifyAndBind(persisted.manifest, persisted.canonicalPayload)
        val options = DownloadOptionsData.parse(optionsJson)
        persisted.options.requireWifi = options.requireWifi
        persisted.options.allowMetered = options.allowMetered
        persisted.status = "downloading"
        persisted.pauseReason = null
        store.saveDownloadState(persisted)
        enqueueAndObserve(modelId, persisted.options, promise)
      } catch (e: Exception) {
        promise.reject(codedException(e))
      }
    }

    AsyncFunction("pauseDownload") { modelId: String, promise: Promise ->
      updatePersistedStatus(modelId, "paused", "user")
      WorkManager.getInstance(context)
        .cancelUniqueWork(DownloadWorker.uniqueWorkName(modelId))
      promise.resolve(null)
    }

    AsyncFunction("cancelDownload") { modelId: String, promise: Promise ->
      // Staging + bitmap are kept for a later resume; discardDownload
      // reclaims the space.
      updatePersistedStatus(modelId, "cancelled", null)
      WorkManager.getInstance(context)
        .cancelUniqueWork(DownloadWorker.uniqueWorkName(modelId))
      promise.resolve(null)
    }

    AsyncFunction("discardDownload") { modelId: String, promise: Promise ->
      WorkManager.getInstance(context)
        .cancelUniqueWork(DownloadWorker.uniqueWorkName(modelId))
      store.discardStaging(modelId, null)
      store.clearDownloadState(modelId)
      promise.resolve(null)
    }

    AsyncFunction("removeModel") { modelId: String, promise: Promise ->
      WorkManager.getInstance(context)
        .cancelUniqueWork(DownloadWorker.uniqueWorkName(modelId))
      store.removeModel(modelId)
      promise.resolve(null)
    }

    AsyncFunction("getInstalledModel") { modelId: String, promise: Promise ->
      promise.resolve(store.installedModel(modelId)?.asMap())
    }

    AsyncFunction("listInstalledModels") { promise: Promise ->
      promise.resolve(store.listInstalledModels().map { it.asMap() })
    }

    AsyncFunction("rollback") {
        modelId: String, runtimeVersion: String, promise: Promise ->
      try {
        promise.resolve(store.rollback(modelId, runtimeVersion).asMap())
      } catch (e: Exception) {
        promise.reject(codedException(e))
      }
    }

    AsyncFunction("applyRevocation") {
        manifestJson: String, canonicalPayload: String, promise: Promise ->
      try {
        val manifest = ModelManifestData.parse(manifestJson)
        ManifestVerifier.verifyAndBind(manifest, canonicalPayload)
        if (manifest.revoked) {
          WorkManager.getInstance(context)
            .cancelUniqueWork(DownloadWorker.uniqueWorkName(manifest.modelId))
        }
        promise.resolve(store.applyRevocation(manifest)?.asMap())
      } catch (e: Exception) {
        promise.reject(codedException(e))
      }
    }

    AsyncFunction("getDownloadState") { modelId: String, promise: Promise ->
      promise.resolve(downloadState(modelId))
    }
  }

  /**
   * Persist (or refresh) download state before enqueue. The manifest JSON
   * itself never goes into WorkManager Data (10 KB limit; chunk lists can
   * exceed it) — the worker reads it from the store by modelId.
   */
  private fun prepareDownloadState(
    manifest: ModelManifestData,
    canonicalPayload: String,
    options: DownloadOptionsData,
  ) {
    val existing = store.loadDownloadState(manifest.modelId)
    val state: DownloadStateData
    if (existing != null &&
      existing.manifest.sha256.equals(manifest.sha256, ignoreCase = true) &&
      existing.manifest.revision == manifest.revision
    ) {
      state = existing
      state.manifest = manifest
      state.canonicalPayload = canonicalPayload
      state.options = options
    } else {
      if (existing != null) {
        // Revision/hash changed: staged bytes belong to another model file.
        store.discardStaging(manifest.modelId, existing.manifest.revision)
      }
      state =
        DownloadStateData(
          manifest = manifest,
          canonicalPayload = canonicalPayload,
          options = options,
        )
    }

    val remainingBytes = manifest.downloadBytes - state.verifiedBytes
    val overhead = maxOf(64L * 1024 * 1024, manifest.downloadBytes / 100)
    if (store.freeStorageBytes() < remainingBytes + overhead) {
      throw ModelDownloadFailure.lowStorage(
        "Not enough free storage for the model download; free space and retry."
      )
    }
    store.prepareStagingFile(manifest)
    state.status = "downloading"
    state.pauseReason = null
    store.saveDownloadState(state)
  }

  private fun enqueueAndObserve(
    modelId: String,
    options: DownloadOptionsData,
    promise: Promise,
  ) {
    // Wi-Fi preference: requireWifi (or metered disallowed) means the work
    // only runs on an unmetered network; WorkManager enforces it across
    // process death and connectivity changes.
    val networkType =
      if (options.requireWifi || !options.allowMetered) {
        NetworkType.UNMETERED
      } else {
        NetworkType.CONNECTED
      }
    val request =
      OneTimeWorkRequestBuilder<DownloadWorker>()
        .setInputData(
          Data.Builder().putString(DownloadWorker.KEY_MODEL_ID, modelId).build()
        )
        .setConstraints(
          Constraints.Builder()
            .setRequiredNetworkType(networkType)
            .setRequiresStorageNotLow(true)
            .build()
        )
        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
        .addTag(DownloadWorker.uniqueWorkName(modelId))
        .build()

    val workManager = WorkManager.getInstance(context)
    workManager.enqueueUniqueWork(
      DownloadWorker.uniqueWorkName(modelId),
      ExistingWorkPolicy.REPLACE,
      request,
    )

    // Forward progress/state and settle the promise on terminal state.
    // LiveData observation must happen on the main thread.
    Handler(Looper.getMainLooper()).post {
      val liveData = workManager.getWorkInfoByIdLiveData(request.id)
      lateinit var observer: Observer<WorkInfo?>
      observer = Observer { info ->
        if (info == null) return@Observer
        forwardProgress(info)
        when (info.state) {
          WorkInfo.State.SUCCEEDED -> {
            liveData.removeObserver(observer)
            val recordJson = info.outputData.getString(DownloadWorker.KEY_RECORD_JSON)
            if (recordJson != null) {
              val record = InstalledRecordData.fromJson(JSONObject(recordJson))
              sendEvent(
                "downloadStateChanged",
                mapOf(
                  "state" to
                    mapOf(
                      "status" to "ready",
                      "modelId" to modelId,
                      "installed" to record.asMap(),
                    )
                ),
              )
              promise.resolve(record.asMap())
            } else {
              promise.reject(
                codedException(
                  ModelDownloadFailure.runtime("Download finished without a record.")
                )
              )
            }
          }
          WorkInfo.State.FAILED -> {
            liveData.removeObserver(observer)
            val code =
              info.outputData.getString(DownloadWorker.KEY_ERROR_CODE)
                ?: "runtime_failure"
            val message =
              info.outputData.getString(DownloadWorker.KEY_ERROR_MESSAGE)
                ?: "Model download failed."
            sendEvent(
              "downloadStateChanged",
              mapOf(
                "state" to
                  mapOf(
                    "status" to "error",
                    "modelId" to modelId,
                    "code" to code,
                    "message" to message,
                    "retryable" to
                      listOf(
                        "low_storage",
                        "offline_asset_unavailable",
                        "runtime_failure",
                      )
                        .contains(code),
                  )
              ),
            )
            promise.reject(codedException(ModelDownloadFailure(code, message)))
          }
          WorkInfo.State.CANCELLED -> {
            liveData.removeObserver(observer)
            promise.reject(codedException(ModelDownloadFailure.cancelled()))
          }
          else -> Unit
        }
      }
      liveData.observeForever(observer)
    }
  }

  private fun forwardProgress(info: WorkInfo) {
    val progress = info.progress
    val status = progress.getString(DownloadWorker.KEY_STATUS) ?: return
    val modelId = progress.getString(DownloadWorker.KEY_MODEL_ID) ?: return
    val received = progress.getLong(DownloadWorker.KEY_RECEIVED_BYTES, 0)
    val total = progress.getLong(DownloadWorker.KEY_TOTAL_BYTES, 0)
    if (status == "downloading") {
      sendEvent(
        "downloadProgress",
        mapOf(
          "modelId" to modelId,
          "receivedBytes" to received,
          "totalBytes" to total,
        ),
      )
    }
    val persisted = store.loadDownloadState(modelId)
    sendEvent(
      "downloadStateChanged",
      mapOf(
        "state" to
          mapOf(
            "status" to status,
            "modelId" to modelId,
            "revision" to (persisted?.manifest?.revision ?: ""),
            "receivedBytes" to received,
            "totalBytes" to total,
          )
      ),
    )
  }

  private fun updatePersistedStatus(modelId: String, status: String, reason: String?) {
    val persisted = store.loadDownloadState(modelId) ?: return
    persisted.status = status
    persisted.pauseReason = reason
    store.saveDownloadState(persisted)
    sendEvent(
      "downloadStateChanged",
      mapOf(
        "state" to
          mapOf(
            "status" to status,
            "modelId" to modelId,
            "revision" to persisted.manifest.revision,
            "receivedBytes" to persisted.verifiedBytes,
            "totalBytes" to persisted.manifest.downloadBytes,
          ) + if (status == "paused") {
            mapOf("reason" to (reason ?: "user"))
          } else {
            emptyMap()
          }
      ),
    )
  }

  private fun downloadState(modelId: String): Map<String, Any> {
    val persisted = store.loadDownloadState(modelId)
    if (persisted != null) {
      // "downloading" persisted state is only real while the unique work is
      // actually running/enqueued; after a restart it is paused/resumable.
      val status =
        if (persisted.status == "downloading" && !isWorkActive(modelId)) {
          "paused"
        } else {
          persisted.status
        }
      val map =
        mutableMapOf<String, Any>(
          "status" to status,
          "modelId" to modelId,
          "revision" to persisted.manifest.revision,
          "receivedBytes" to persisted.verifiedBytes,
          "totalBytes" to persisted.manifest.downloadBytes,
        )
      if (status == "paused") {
        map["reason"] = persisted.pauseReason ?: "app_restarted"
      }
      return map
    }
    val installed = store.installedModel(modelId)
    if (installed != null) {
      return mapOf(
        "status" to "ready",
        "modelId" to modelId,
        "installed" to installed.asMap(),
      )
    }
    return mapOf("status" to "idle", "modelId" to modelId)
  }

  private fun isWorkActive(modelId: String): Boolean =
    try {
      val infos =
        WorkManager.getInstance(context)
          .getWorkInfosForUniqueWork(DownloadWorker.uniqueWorkName(modelId))
          .get(2, TimeUnit.SECONDS)
      infos.any {
        it.state == WorkInfo.State.RUNNING || it.state == WorkInfo.State.ENQUEUED ||
          it.state == WorkInfo.State.BLOCKED
      }
    } catch (_: Exception) {
      false
    }

  private fun codedException(error: Exception): CodedException =
    if (error is ModelDownloadFailure) {
      CodedException(error.code, error.message ?: error.code, error)
    } else {
      CodedException("runtime_failure", error.message ?: "Model download failed.", error)
    }
}
