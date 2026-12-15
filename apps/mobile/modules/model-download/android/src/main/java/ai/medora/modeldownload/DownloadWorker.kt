package ai.medora.modeldownload

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.ServiceInfo
import android.os.Build
import android.system.ErrnoException
import android.system.OsConstants
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request

/**
 * Persistent, user-visible model transfer (Android).
 *
 * Runs as WorkManager foreground work (dataSync) with a progress
 * notification, so a ~4.69 GB download survives process death and is never
 * silent. Chunks stream directly into the staging file at their manifest
 * offset; a chunk is marked verified only after its SHA-256 matches and the
 * file is fsynced. Within a chunk, byte-range resume (Range + If-Range
 * ETag) avoids refetching partial bytes after network loss. Whole-file
 * SHA-256 + atomic rename happen at the end (ModelStore).
 *
 * ETag/revision handling mirrors iOS: chunk objects are immutable; a changed
 * ETag discards staging + bitmap and restarts once, a second change is an
 * integrity failure.
 */
class DownloadWorker(
  appContext: Context,
  params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

  private val store = ModelStore(appContext)
  private var lastNotificationAt = 0L
  private var lastProgressAt = 0L

  override suspend fun getForegroundInfo(): ForegroundInfo =
    foregroundInfo(receivedBytes = 0, totalBytes = 0)

  override suspend fun doWork(): Result =
    withContext(Dispatchers.IO) {
      val modelId =
        inputData.getString(KEY_MODEL_ID)
          ?: return@withContext failure(
            ModelDownloadFailure.invalidInput("Missing modelId for download work.")
          )
      val state =
        store.loadDownloadState(modelId)
          ?: return@withContext failure(
            ModelDownloadFailure.offlineAsset("No staged model download to run.")
          )
      try {
        // Re-verify before transferring a single byte: persisted state could
        // have been tampered with or the key rotated since enqueue.
        ManifestVerifier.verifyAndBind(state.manifest, state.canonicalPayload)
        if (state.manifest.revoked) {
          throw ModelDownloadFailure.offlineAsset(
            "This model revision has been revoked and must not be installed."
          )
        }
        setForeground(foregroundInfo(state.verifiedBytes, state.manifest.downloadBytes))
        val record = downloadAll(state)
        Result.success(
          Data.Builder()
            .putString(KEY_STATUS, "ready")
            .putString(KEY_RECORD_JSON, record.toJson().toString())
            .build()
        )
      } catch (e: CancellationException) {
        // Pause/cancel: module pre-wrote the desired status; keep staging.
        val persisted = store.loadDownloadState(modelId)
        if (persisted != null && persisted.status == "downloading") {
          persisted.status = "paused"
          persisted.pauseReason = "user"
          store.saveDownloadState(persisted)
        }
        throw e
      } catch (e: ModelDownloadFailure) {
        persistFailure(state, e)
        failure(e)
      } catch (e: IOException) {
        val failure =
          if (isDiskFull(e)) {
            ModelDownloadFailure.lowStorage(
              "Storage filled during download; verified chunks are kept for resume."
            )
          } else {
            ModelDownloadFailure.offlineAsset(
              "Network unavailable during model download; verified chunks are kept for resume."
            )
          }
        persistFailure(state, failure)
        // Transient network failure: let WorkManager retry with backoff
        // (bounded by runAttemptCount) instead of failing the install.
        if (failure.code == "offline_asset_unavailable" && runAttemptCount < MAX_NETWORK_RETRIES) {
          Result.retry()
        } else {
          failure(failure)
        }
      }
    }

  private fun persistFailure(state: DownloadStateData, failure: ModelDownloadFailure) {
    val persisted = store.loadDownloadState(state.manifest.modelId) ?: state
    when (failure.code) {
      "low_storage" -> {
        persisted.status = "paused"
        persisted.pauseReason = "low_storage"
      }
      "offline_asset_unavailable" -> {
        persisted.status = "paused"
        persisted.pauseReason = "network_unavailable"
      }
      else -> persisted.status = "error"
    }
    store.saveDownloadState(persisted)
  }

  private fun failure(failure: ModelDownloadFailure): Result =
    Result.failure(
      Data.Builder()
        .putString(KEY_STATUS, "error")
        .putString(KEY_ERROR_CODE, failure.code)
        .putString(KEY_ERROR_MESSAGE, failure.message ?: failure.code)
        .build()
    )

  private suspend fun downloadAll(state: DownloadStateData): InstalledRecordData {
    val manifest = state.manifest
    val staging = store.prepareStagingFile(manifest)
    val client =
      OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        // No logging interceptor: chunk URLs must never reach logs.
        .build()

    var etagRestartUsed = false
    var chunkIndex = 0
    while (chunkIndex < manifest.sortedChunks.size) {
      val chunk = manifest.sortedChunks[chunkIndex]
      if (state.verifiedChunkIndexes.contains(chunk.index)) {
        chunkIndex++
        continue
      }
      currentCoroutineContext().ensureActive()

      // Disk-full guard before each chunk.
      val remainingForChunk =
        chunk.bytes -
          if (state.partialChunkIndex == chunk.index) state.partialChunkBytes else 0
      if (store.freeStorageBytes() < remainingForChunk) {
        throw ModelDownloadFailure.lowStorage(
          "Storage filled during download; verified chunks are kept for resume."
        )
      }

      val outcome = downloadChunk(client, state, chunk, staging)
      when (outcome) {
        ChunkOutcome.VERIFIED -> chunkIndex++
        ChunkOutcome.ETAG_CHANGED -> {
          if (etagRestartUsed) {
            throw ModelDownloadFailure.integrity(
              "Model chunk object changed repeatedly during download."
            )
          }
          etagRestartUsed = true
          state.verifiedChunkIndexes.clear()
          state.partialChunkIndex = -1
          state.partialChunkBytes = 0
          store.discardStaging(manifest.modelId, manifest.revision)
          store.prepareStagingFile(manifest)
          store.saveDownloadState(state)
          chunkIndex = 0
        }
      }
      reportProgress(state, chunkReceived = 0)
    }

    reportStatus(state, "verifying")
    val actual = ManifestVerifier.sha256Hex(staging)
    if (actual != manifest.sha256.lowercase()) {
      store.discardStaging(manifest.modelId, manifest.revision)
      store.clearDownloadState(manifest.modelId)
      throw ModelDownloadFailure.integrity(
        "Downloaded model failed whole-file SHA-256 verification."
      )
    }
    reportStatus(state, "installing")
    return store.installVerifiedStaging(manifest)
  }

  private enum class ChunkOutcome { VERIFIED, ETAG_CHANGED }

  private enum class AttemptOutcome { VERIFIED, ETAG_CHANGED, RETRY }

  private suspend fun downloadChunk(
    client: OkHttpClient,
    state: DownloadStateData,
    chunk: ManifestChunkData,
    staging: File,
  ): ChunkOutcome {
    var attempts = 0
    while (true) {
      attempts++
      when (attemptChunk(client, state, chunk, staging, attempts)) {
        AttemptOutcome.VERIFIED -> return ChunkOutcome.VERIFIED
        AttemptOutcome.ETAG_CHANGED -> return ChunkOutcome.ETAG_CHANGED
        AttemptOutcome.RETRY -> {
          if (attempts > MAX_CHUNK_ATTEMPTS) {
            throw ModelDownloadFailure.offlineAsset(
              "Chunk ${chunk.index} download failed after retries."
            )
          }
        }
      }
    }
  }

  private suspend fun attemptChunk(
    client: OkHttpClient,
    state: DownloadStateData,
    chunk: ManifestChunkData,
    staging: File,
    attempts: Int,
  ): AttemptOutcome {
    val partial =
      if (state.partialChunkIndex == chunk.index) state.partialChunkBytes else 0
    val requestBuilder = Request.Builder().url(chunk.url)
    if (partial > 0) {
      requestBuilder.header("Range", "bytes=$partial-")
      state.chunkETags[chunk.index]?.let { requestBuilder.header("If-Range", it) }
    }

    client.newCall(requestBuilder.build()).execute().use { response ->
      val etag = response.header("ETag")
      val knownETag = state.chunkETags[chunk.index]
      if (etag != null && knownETag != null && etag != knownETag &&
        response.code == 200
      ) {
        state.chunkETags[chunk.index] = etag
        store.saveDownloadState(state)
        return AttemptOutcome.ETAG_CHANGED
      }
      if (etag != null) state.chunkETags[chunk.index] = etag

      val appendFrom: Long =
        when (response.code) {
          206 -> partial // Range honored
          200 -> 0L // Full object (range ignored or If-Range mismatch)
          416 -> {
            // Range unsatisfiable: partial is complete or bogus.
            if (partial == chunk.bytes) {
              return verifyChunk(state, chunk, staging, attempts)
            }
            state.partialChunkIndex = chunk.index
            state.partialChunkBytes = 0
            store.saveDownloadState(state)
            return AttemptOutcome.RETRY
          }
          else ->
            throw IOException("Chunk download failed with HTTP ${response.code}.")
        }

      val body = response.body ?: throw IOException("Empty chunk response.")
      val offset = state.manifest.offsetOf(chunk.index) + appendFrom
      var received = appendFrom
      RandomAccessFile(staging, "rw").use { raf ->
        raf.seek(offset)
        body.byteStream().use { input ->
          val buffer = ByteArray(256 * 1024)
          var sinceSync = 0L
          while (true) {
            currentCoroutineContext().ensureActive()
            val read = input.read(buffer)
            if (read < 0) break
            raf.write(buffer, 0, read)
            received += read
            sinceSync += read
            if (sinceSync >= SYNC_EVERY_BYTES) {
              raf.fd.sync()
              sinceSync = 0
              state.partialChunkIndex = chunk.index
              state.partialChunkBytes = received
              store.saveDownloadState(state)
              reportProgress(state, received)
            }
          }
        }
        raf.fd.sync()
      }
      state.partialChunkIndex = chunk.index
      state.partialChunkBytes = received
      store.saveDownloadState(state)

      if (received != chunk.bytes) {
        // Short read: keep partial bytes for range resume, retry chunk.
        return AttemptOutcome.RETRY
      }
      return verifyChunk(state, chunk, staging, attempts)
    }
  }

  private fun verifyChunk(
    state: DownloadStateData,
    chunk: ManifestChunkData,
    staging: File,
    attempts: Int,
  ): AttemptOutcome {
    val digest =
      ManifestVerifier.sha256Hex(
        staging,
        offset = state.manifest.offsetOf(chunk.index),
        length = chunk.bytes,
      )
    if (digest != chunk.sha256.lowercase()) {
      // Corrupt bytes in staging region: reset partial so the retry
      // refetches the whole chunk over the bad region.
      state.partialChunkIndex = chunk.index
      state.partialChunkBytes = 0
      store.saveDownloadState(state)
      if (attempts > MAX_CHUNK_ATTEMPTS) {
        throw ModelDownloadFailure.integrity(
          "Chunk ${chunk.index} failed SHA-256 verification."
        )
      }
      return AttemptOutcome.RETRY
    }
    state.verifiedChunkIndexes.add(chunk.index)
    state.partialChunkIndex = -1
    state.partialChunkBytes = 0
    store.saveDownloadState(state)
    return AttemptOutcome.VERIFIED
  }

  // Progress + foreground notification (generic text only, no PHI/URLs)

  private suspend fun reportProgress(state: DownloadStateData, chunkReceived: Long) {
    val now = System.currentTimeMillis()
    if (now - lastProgressAt < 250) return
    lastProgressAt = now
    val received =
      minOf(state.verifiedBytes + chunkReceived, state.manifest.downloadBytes)
    setProgressAsync(
      Data.Builder()
        .putString(KEY_STATUS, "downloading")
        .putString(KEY_MODEL_ID, state.manifest.modelId)
        .putLong(KEY_RECEIVED_BYTES, received)
        .putLong(KEY_TOTAL_BYTES, state.manifest.downloadBytes)
        .build()
    )
    if (now - lastNotificationAt >= 1000) {
      lastNotificationAt = now
      try {
        setForeground(foregroundInfo(received, state.manifest.downloadBytes))
      } catch (_: Exception) {
        // Foreground promotion can fail when the app is backgrounded on
        // newer Android versions; WorkManager constraints still apply.
      }
    }
  }

  private suspend fun reportStatus(state: DownloadStateData, status: String) {
    setProgressAsync(
      Data.Builder()
        .putString(KEY_STATUS, status)
        .putString(KEY_MODEL_ID, state.manifest.modelId)
        .putLong(KEY_RECEIVED_BYTES, state.manifest.downloadBytes)
        .putLong(KEY_TOTAL_BYTES, state.manifest.downloadBytes)
        .build()
    )
  }

  private fun foregroundInfo(receivedBytes: Long, totalBytes: Long): ForegroundInfo {
    val context = applicationContext
    val manager =
      context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (manager.getNotificationChannel(CHANNEL_ID) == null) {
      manager.createNotificationChannel(
        NotificationChannel(
          CHANNEL_ID,
          "Model download",
          NotificationManager.IMPORTANCE_LOW,
        )
      )
    }
    val percent =
      if (totalBytes > 0) (receivedBytes * 100 / totalBytes).toInt() else 0
    val notification =
      NotificationCompat.Builder(context, CHANNEL_ID)
        .setSmallIcon(android.R.drawable.stat_sys_download)
        .setContentTitle("Downloading AI model")
        .setContentText(if (totalBytes > 0) "$percent% complete" else "Preparing…")
        .setProgress(100, percent, totalBytes == 0L)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .build()
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      ForegroundInfo(
        NOTIFICATION_ID,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
      )
    } else {
      ForegroundInfo(NOTIFICATION_ID, notification)
    }
  }

  private fun isDiskFull(error: Throwable): Boolean {
    var cause: Throwable? = error
    while (cause != null) {
      if (cause is ErrnoException && cause.errno == OsConstants.ENOSPC) return true
      if (cause.message?.contains("No space left", ignoreCase = true) == true) {
        return true
      }
      cause = cause.cause
    }
    return false
  }

  companion object {
    const val KEY_MODEL_ID = "modelId"
    const val KEY_STATUS = "status"
    const val KEY_RECEIVED_BYTES = "receivedBytes"
    const val KEY_TOTAL_BYTES = "totalBytes"
    const val KEY_RECORD_JSON = "recordJson"
    const val KEY_ERROR_CODE = "errorCode"
    const val KEY_ERROR_MESSAGE = "errorMessage"

    private const val CHANNEL_ID = "medora-model-download"
    private const val NOTIFICATION_ID = 4201
    private const val MAX_CHUNK_ATTEMPTS = 3
    private const val MAX_NETWORK_RETRIES = 5
    private const val SYNC_EVERY_BYTES = 8L * 1024 * 1024

    fun uniqueWorkName(modelId: String): String = "medora-model-download-$modelId"
  }
}
