import Darwin
import Foundation

/// Background chunk downloader (iOS).
///
/// One chunk at a time over a background URLSession: each chunk lands in a
/// temp file, its SHA-256 is verified, then it is written into the staging
/// file at its manifest offset and fsynced before the verified-chunk bitmap
/// is persisted. Restart, network loss, and app termination therefore resume
/// from verified chunks only — never from unverified bytes. Whole-file
/// SHA-256 + atomic rename happen in ModelStore.installVerifiedStaging.
///
/// ETag/revision handling: chunk objects are immutable. The ETag of every
/// chunk response is persisted; if a later response for the same chunk
/// carries a different ETag, the object changed under us, so staging and the
/// bitmap are discarded and the download restarts once from the (re-verified)
/// manifest. A second change is an integrity failure. A manifest whose
/// whole-file hash differs from the staged download likewise discards staging.
final class DownloadManager: NSObject {
  static let shared = DownloadManager()
  static let backgroundIdentifier = "ai.medora.model-download.background"

  var onProgress: ((_ modelId: String, _ received: Int64, _ total: Int64) -> Void)?
  var onStateChanged: ((_ state: [String: Any]) -> Void)?
  var backgroundCompletionHandler: (() -> Void)?

  private let store = ModelStore.shared
  private let queue = DispatchQueue(label: "ai.medora.model-download.manager")

  private var session: URLSession?
  private var job: Job?
  private var lastProgressEmit: Date = .distantPast

  private final class Job {
    var state: DownloadStateData
    var verified: Set<Int>
    var currentChunk: ManifestChunkData?
    var currentTask: URLSessionDownloadTask?
    var resumeData: [Int: Data] = [:]
    var chunkRetries: [Int: Int] = [:]
    var networkRetries = 0
    var etagRestartUsed = false
    var pauseRequested = false
    var cancelRequested = false
    var continuation: CheckedContinuation<InstalledRecordData, Error>?

    init(state: DownloadStateData) {
      self.state = state
      self.verified = Set(state.verifiedChunkIndexes)
    }

    var manifest: ModelManifestData { state.manifest }
    var verifiedBytes: Int64 {
      manifest.chunks.filter { verified.contains($0.index) }
        .reduce(0) { $0 + $1.bytes }
    }
  }

  private override init() { super.init() }

  // MARK: Session

  private func makeSession(options: DownloadOptionsData) -> URLSession {
    let config = URLSessionConfiguration.background(
      withIdentifier: Self.backgroundIdentifier)
    config.sessionSendsLaunchEvents = true
    config.isDiscretionary = false
    config.waitsForConnectivity = true
    // Wi-Fi preference: requireWifi (or metered disallowed) forbids cellular.
    config.allowsCellularAccess = !options.requireWifi && options.allowMetered
    config.allowsExpensiveNetworkAccess = !options.requireWifi && options.allowMetered
    config.allowsConstrainedNetworkAccess = false
    let delegateQueue = OperationQueue()
    delegateQueue.maxConcurrentOperationCount = 1
    delegateQueue.name = "ai.medora.model-download.session"
    return URLSession(configuration: config, delegate: self, delegateQueue: delegateQueue)
  }

  /// Reattach to the background session after the OS relaunched the app for
  /// finished transfers, and rebuild the job from persisted state so events
  /// keep flowing. The original JS promise is gone with the old process;
  /// the app observes state/progress and may call resumeDownload.
  func reattachBackgroundSession() {
    queue.async {
      guard self.session == nil else { return }
      // Options are re-read from persisted state when a job resumes; the
      // reattached session only needs to deliver delegate callbacks.
      let session = self.makeSession(
        options: DownloadOptionsData(requireWifi: false, allowMetered: true))
      self.session = session
      session.getAllTasks { tasks in
        self.queue.async {
          if self.job == nil, let task = tasks.first as? URLSessionDownloadTask,
            let description = task.taskDescription,
            let modelId = description.split(separator: "|").first.map(String.init),
            let persisted = self.store.loadDownloadState(modelId: modelId)
          {
            let job = Job(state: persisted)
            job.currentTask = task
            if let chunkIndex = description.split(separator: "|").last
              .flatMap({ Int($0) })
            {
              job.currentChunk = persisted.manifest.chunks.first {
                $0.index == chunkIndex
              }
            }
            self.job = job
            self.emitState(status: "downloading", job: job)
          }
        }
      }
    }
  }

  // MARK: Public API

  func start(
    manifest: ModelManifestData, canonicalPayload: String,
    options: DownloadOptionsData
  ) async throws -> InstalledRecordData {
    try ManifestVerifier.verifyAndBind(
      manifest: manifest, canonicalPayload: canonicalPayload)
    guard !manifest.revoked else {
      throw ModelDownloadFailure.offlineAsset(
        "This model revision has been revoked and must not be installed.")
    }
    if let installed = store.installedModel(modelId: manifest.modelId),
      installed.revision == manifest.revision,
      installed.sha256.lowercased() == manifest.sha256.lowercased()
    {
      return installed
    }

    return try await withCheckedThrowingContinuation { continuation in
      queue.async {
        do {
          let job = try self.prepareJob(
            manifest: manifest, canonicalPayload: canonicalPayload,
            options: options)
          job.continuation = continuation
          self.job = job
          self.session?.invalidateAndCancel()
          self.session = self.makeSession(options: options)
          self.emitState(status: "downloading", job: job)
          self.downloadNextChunk(job: job)
        } catch {
          continuation.resume(throwing: error)
        }
      }
    }
  }

  /// Resume the persisted download for a model (after pause, restart, or
  /// network loss). The staged manifest is re-verified before any transfer.
  func resume(modelId: String, options: DownloadOptionsData) async throws
    -> InstalledRecordData
  {
    guard let persisted = store.loadDownloadState(modelId: modelId) else {
      if let installed = store.installedModel(modelId: modelId) {
        return installed
      }
      throw ModelDownloadFailure.offlineAsset(
        "No staged model download to resume.")
    }
    var mergedOptions = persisted.options
    mergedOptions.requireWifi = options.requireWifi
    mergedOptions.allowMetered = options.allowMetered
    return try await start(
      manifest: persisted.manifest,
      canonicalPayload: persisted.canonicalPayload,
      options: mergedOptions)
  }

  func pause(modelId: String) {
    queue.async {
      guard let job = self.job, job.manifest.modelId == modelId else { return }
      job.pauseRequested = true
      if let task = job.currentTask, let chunk = job.currentChunk {
        task.cancel(byProducingResumeData: { [weak self] data in
          self?.queue.async {
            if let data { job.resumeData[chunk.index] = data }
            self?.finishPause(job: job, reason: "user")
          }
        })
      } else {
        self.finishPause(job: job, reason: "user")
      }
    }
  }

  /// Cancel the transfer but keep staging + bitmap for a later resume.
  func cancel(modelId: String) {
    queue.async {
      guard let job = self.job, job.manifest.modelId == modelId else {
        if var persisted = self.store.loadDownloadState(modelId: modelId) {
          persisted.status = "cancelled"
          persisted.updatedAt = ISO8601DateFormatter().string(from: Date())
          try? self.store.saveDownloadState(persisted)
        }
        return
      }
      job.cancelRequested = true
      job.currentTask?.cancel()
      self.finishCancelled(job: job)
    }
  }

  /// Discard staging + bitmap (reclaims space). Installed model untouched.
  func discard(modelId: String) {
    queue.async {
      if let job = self.job, job.manifest.modelId == modelId {
        job.cancelRequested = true
        job.currentTask?.cancel()
        self.job = nil
      }
      self.store.discardStaging(modelId: modelId, revision: nil)
      self.store.clearDownloadState(modelId: modelId)
    }
  }

  func downloadState(modelId: String) -> [String: Any] {
    // `job` is mutated on `queue`; reading it from the module thread races.
    queue.sync { downloadStateOnQueue(modelId: modelId) }
  }

  private func downloadStateOnQueue(modelId: String) -> [String: Any] {
    if let job, job.manifest.modelId == modelId {
      return stateDictionary(status: job.state.status, job: job)
    }
    if let persisted = store.loadDownloadState(modelId: modelId) {
      let job = Job(state: persisted)
      let status = persisted.status == "downloading" ? "paused" : persisted.status
      var dict = stateDictionary(status: status, job: job)
      if status == "paused" {
        dict["reason"] = persisted.pauseReason ?? "app_restarted"
      }
      return dict
    }
    if let installed = store.installedModel(modelId: modelId) {
      return [
        "status": "ready", "modelId": modelId,
        "installed": installed.asDictionary(),
      ]
    }
    return ["status": "idle", "modelId": modelId]
  }

  // MARK: Job preparation

  private func prepareJob(
    manifest: ModelManifestData, canonicalPayload: String,
    options: DownloadOptionsData
  ) throws -> Job {
    var verified: Set<Int> = []
    var etags: [String: String] = [:]
    if let persisted = store.loadDownloadState(modelId: manifest.modelId) {
      if persisted.manifest.sha256.lowercased() == manifest.sha256.lowercased(),
        persisted.manifest.revision == manifest.revision
      {
        verified = Set(persisted.verifiedChunkIndexes)
        etags = persisted.chunkETags
      } else {
        // Revision/hash changed: staged bytes belong to another model file.
        store.discardStaging(
          modelId: manifest.modelId, revision: persisted.manifest.revision)
      }
    }

    let remainingBytes =
      manifest.downloadBytes
      - manifest.chunks.filter { verified.contains($0.index) }
        .reduce(0) { $0 + $1.bytes }
    let overhead = max(Int64(64 * 1024 * 1024), manifest.downloadBytes / 100)
    guard store.freeStorageBytes() >= remainingBytes + overhead else {
      throw ModelDownloadFailure.lowStorage(
        "Not enough free storage for the model download; free space and retry.")
    }

    _ = try store.prepareStagingFile(manifest: manifest)

    var state = DownloadStateData(
      manifest: manifest, canonicalPayload: canonicalPayload, options: options,
      verifiedChunkIndexes: Array(verified).sorted(), chunkETags: etags,
      status: "downloading", pauseReason: nil,
      updatedAt: ISO8601DateFormatter().string(from: Date()))
    state.status = "downloading"
    try store.saveDownloadState(state)
    return Job(state: state)
  }

  private func persist(job: Job) {
    job.state.verifiedChunkIndexes = Array(job.verified).sorted()
    job.state.updatedAt = ISO8601DateFormatter().string(from: Date())
    try? store.saveDownloadState(job.state)
  }

  // MARK: Chunk loop

  private func downloadNextChunk(job: Job) {
    guard self.job === job, !job.pauseRequested, !job.cancelRequested else { return }
    guard let chunk = job.manifest.sortedChunks.first(where: {
      !job.verified.contains($0.index)
    }) else {
      finishInstall(job: job)
      return
    }
    // Disk-full guard before each chunk: another app may have eaten the
    // reservation since the download started.
    if store.freeStorageBytes() < chunk.bytes {
      failPaused(
        job: job, reason: "low_storage",
        error: ModelDownloadFailure.lowStorage(
          "Storage filled during download; verified chunks are kept for resume."))
      return
    }
    guard let url = URL(string: chunk.url), url.scheme == "https" else {
      fail(
        job: job,
        error: ModelDownloadFailure.invalidInput("Manifest chunk URL is not https."))
      return
    }
    guard let session else {
      fail(job: job, error: ModelDownloadFailure.runtime("Download session missing."))
      return
    }
    job.currentChunk = chunk
    let task: URLSessionDownloadTask
    if let resumeData = job.resumeData.removeValue(forKey: chunk.index) {
      task = session.downloadTask(withResumeData: resumeData)
    } else {
      var request = URLRequest(url: url)
      request.cachePolicy = .reloadIgnoringLocalCacheData
      // No PHI, no user identifiers: only the immutable object is requested.
      task = session.downloadTask(with: request)
    }
    task.taskDescription =
      "\(job.manifest.modelId)|\(job.manifest.revision)|\(chunk.index)"
    job.currentTask = task
    emitProgress(job: job, currentChunkReceived: 0)
    task.resume()
  }

  private func finishInstall(job: Job) {
    emitState(status: "verifying", job: job)
    let manifest = job.manifest
    let staging = store.stagingURL(
      modelId: manifest.modelId, revision: manifest.revision)
    do {
      let actual = try ManifestVerifier.sha256Hex(ofFileAt: staging)
      guard actual == manifest.sha256.lowercased() else {
        // Whole-file mismatch with all chunks verified means the manifest
        // itself is inconsistent; staging cannot be trusted.
        store.discardStaging(modelId: manifest.modelId, revision: manifest.revision)
        store.clearDownloadState(modelId: manifest.modelId)
        fail(
          job: job,
          error: ModelDownloadFailure.integrity(
            "Downloaded model failed whole-file SHA-256 verification."))
        return
      }
      emitState(status: "installing", job: job)
      let record = try store.installVerifiedStaging(manifest: manifest)
      self.job = nil
      emitState(status: "ready", job: job, installed: record)
      job.continuation?.resume(returning: record)
      job.continuation = nil
    } catch let failure as ModelDownloadFailure {
      fail(job: job, error: failure)
    } catch {
      fail(
        job: job,
        error: ModelDownloadFailure.runtime(
          "Model install failed: \(error.localizedDescription)"))
    }
  }

  private func finishPause(job: Job, reason: String) {
    job.state.status = "paused"
    job.state.pauseReason = reason
    persist(job: job)
    emitState(status: "paused", job: job, reason: reason)
    // The start() promise settles as cancelled; resumeDownload re-attaches.
    job.continuation?.resume(throwing: ModelDownloadFailure.cancelled())
    job.continuation = nil
    if self.job === job { self.job = nil }
  }

  private func finishCancelled(job: Job) {
    job.state.status = "cancelled"
    persist(job: job)
    emitState(status: "cancelled", job: job)
    job.continuation?.resume(throwing: ModelDownloadFailure.cancelled())
    job.continuation = nil
    if self.job === job { self.job = nil }
  }

  private func fail(job: Job, error: ModelDownloadFailure) {
    job.state.status = "error"
    persist(job: job)
    var dict = stateDictionary(status: "error", job: job)
    dict["code"] = error.code
    dict["message"] = error.message
    dict["retryable"] = ["low_storage", "offline_asset_unavailable", "runtime_failure"]
      .contains(error.code)
    onStateChanged?(dict)
    job.continuation?.resume(throwing: error)
    job.continuation = nil
    if self.job === job { self.job = nil }
  }

  /// Settle the promise with a typed error while leaving the download
  /// paused and resumable (disk full, network exhausted).
  private func failPaused(job: Job, reason: String, error: ModelDownloadFailure) {
    job.state.status = "paused"
    job.state.pauseReason = reason
    persist(job: job)
    emitState(status: "paused", job: job, reason: reason)
    job.continuation?.resume(throwing: error)
    job.continuation = nil
    if self.job === job { self.job = nil }
  }

  // MARK: Events

  private func stateDictionary(
    status: String, job: Job, reason: String? = nil,
    installed: InstalledRecordData? = nil
  ) -> [String: Any] {
    var dict: [String: Any] = [
      "status": status, "modelId": job.manifest.modelId,
      "revision": job.manifest.revision,
    ]
    switch status {
    case "downloading", "paused":
      dict["receivedBytes"] = job.verifiedBytes
      dict["totalBytes"] = job.manifest.downloadBytes
      if let reason { dict["reason"] = reason }
    case "ready":
      if let installed { dict["installed"] = installed.asDictionary() }
    default:
      break
    }
    return dict
  }

  private func emitState(
    status: String, job: Job, reason: String? = nil,
    installed: InstalledRecordData? = nil
  ) {
    onStateChanged?(
      stateDictionary(status: status, job: job, reason: reason, installed: installed))
  }

  private func emitProgress(job: Job, currentChunkReceived: Int64) {
    let now = Date()
    guard now.timeIntervalSince(lastProgressEmit) >= 0.25
      || currentChunkReceived == 0
    else { return }
    lastProgressEmit = now
    onProgress?(
      job.manifest.modelId,
      min(job.verifiedBytes + currentChunkReceived, job.manifest.downloadBytes),
      job.manifest.downloadBytes)
  }
}

// MARK: - URLSessionDownloadDelegate

extension DownloadManager: URLSessionDownloadDelegate {
  func urlSession(
    _ session: URLSession, downloadTask: URLSessionDownloadTask,
    didWriteData bytesWritten: Int64, totalBytesWritten: Int64,
    totalBytesExpectedToWrite: Int64
  ) {
    queue.async {
      guard let job = self.job, job.currentTask === downloadTask else { return }
      self.emitProgress(job: job, currentChunkReceived: totalBytesWritten)
    }
  }

  func urlSession(
    _ session: URLSession, downloadTask: URLSessionDownloadTask,
    didFinishDownloadingTo location: URL
  ) {
    // `location` is deleted when this returns: copy synchronously first.
    let tempCopy = FileManager.default.temporaryDirectory
      .appendingPathComponent("medora-chunk-\(UUID().uuidString).tmp")
    do {
      try FileManager.default.copyItem(at: location, to: tempCopy)
    } catch {
      queue.async {
        if let job = self.job {
          self.fail(
            job: job,
            error: ModelDownloadFailure.runtime(
              "Could not stage downloaded chunk: \(error.localizedDescription)"))
        }
      }
      return
    }
    let response = downloadTask.response as? HTTPURLResponse
    queue.async {
      defer { try? FileManager.default.removeItem(at: tempCopy) }
      guard let job = self.job, job.currentTask === downloadTask,
        let chunk = job.currentChunk
      else { return }
      self.handleFinishedChunk(
        job: job, chunk: chunk, tempFile: tempCopy, response: response)
    }
  }

  private func handleFinishedChunk(
    job: Job, chunk: ManifestChunkData, tempFile: URL, response: HTTPURLResponse?
  ) {
    if let response, !(200...299).contains(response.statusCode) {
      retryOrFail(
        job: job, chunk: chunk,
        error: ModelDownloadFailure.offlineAsset(
          "Chunk download failed with HTTP \(response.statusCode)."))
      return
    }
    // ETag change on an immutable object => restart once from scratch.
    if let etag = response?.value(forHTTPHeaderField: "ETag") {
      if let known = job.state.chunkETags[String(chunk.index)], known != etag {
        if job.etagRestartUsed {
          fail(
            job: job,
            error: ModelDownloadFailure.integrity(
              "Model chunk object changed repeatedly during download."))
          return
        }
        job.etagRestartUsed = true
        job.verified = []
        job.state.chunkETags = [String(chunk.index): etag]
        store.discardStaging(
          modelId: job.manifest.modelId, revision: job.manifest.revision)
        do {
          _ = try store.prepareStagingFile(manifest: job.manifest)
        } catch {
          fail(job: job, error: ModelDownloadFailure.runtime("Staging reset failed."))
          return
        }
        persist(job: job)
        downloadNextChunk(job: job)
        return
      }
      job.state.chunkETags[String(chunk.index)] = etag
    }

    do {
      let size =
        (try FileManager.default.attributesOfItem(atPath: tempFile.path)[.size]
          as? NSNumber)?.int64Value ?? -1
      guard size == chunk.bytes else {
        retryOrFail(
          job: job, chunk: chunk,
          error: ModelDownloadFailure.integrity(
            "Chunk \(chunk.index) has \(size) bytes, manifest requires \(chunk.bytes)."))
        return
      }
      let digest = try ManifestVerifier.sha256Hex(ofFileAt: tempFile)
      guard digest == chunk.sha256.lowercased() else {
        retryOrFail(
          job: job, chunk: chunk,
          error: ModelDownloadFailure.integrity(
            "Chunk \(chunk.index) failed SHA-256 verification."))
        return
      }
      let staging = store.stagingURL(
        modelId: job.manifest.modelId, revision: job.manifest.revision)
      try store.writeChunk(
        from: tempFile, into: staging,
        offset: job.manifest.offset(ofChunkIndex: chunk.index))
      job.verified.insert(chunk.index)
      job.networkRetries = 0
      persist(job: job)
      emitProgress(job: job, currentChunkReceived: 0)
      downloadNextChunk(job: job)
    } catch let failure as ModelDownloadFailure {
      fail(job: job, error: failure)
    } catch {
      if Self.isDiskFull(error) {
        failPaused(
          job: job, reason: "low_storage",
          error: ModelDownloadFailure.lowStorage(
            "Storage filled during download; verified chunks are kept for resume."))
      } else {
        fail(
          job: job,
          error: ModelDownloadFailure.runtime(
            "Chunk install failed: \(error.localizedDescription)"))
      }
    }
  }

  private func retryOrFail(job: Job, chunk: ManifestChunkData, error: ModelDownloadFailure) {
    let retries = (job.chunkRetries[chunk.index] ?? 0) + 1
    job.chunkRetries[chunk.index] = retries
    if retries <= 2 {
      // Transient corruption / CDN error: refetch the chunk. Its bytes were
      // never written to staging, so the bitmap stays truthful.
      downloadNextChunk(job: job)
    } else {
      fail(job: job, error: error)
    }
  }

  func urlSession(
    _ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?
  ) {
    guard let error else { return }
    queue.async {
      guard let job = self.job, job.currentTask === task else { return }
      if job.pauseRequested || job.cancelRequested {
        return  // pause()/cancel() settle the job themselves
      }
      let nsError = error as NSError
      if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled {
        self.finishCancelled(job: job)
        return
      }
      if Self.isDiskFull(error) {
        self.failPaused(
          job: job, reason: "low_storage",
          error: ModelDownloadFailure.lowStorage(
            "Storage filled during download; verified chunks are kept for resume."))
        return
      }
      // Network loss: bounded retry with backoff; staging/bitmap persist,
      // and waitsForConnectivity + background session cover long outages.
      job.networkRetries += 1
      if job.networkRetries <= 5 {
        let delay = min(pow(2.0, Double(job.networkRetries)), 30.0)
        self.queue.asyncAfter(deadline: .now() + delay) {
          guard self.job === job else { return }
          self.downloadNextChunk(job: job)
        }
      } else {
        self.failPaused(
          job: job, reason: "network_unavailable",
          error: ModelDownloadFailure.offlineAsset(
            "Network unavailable during model download; verified chunks are kept for resume."))
      }
    }
  }

  func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
    DispatchQueue.main.async {
      self.backgroundCompletionHandler?()
      self.backgroundCompletionHandler = nil
    }
  }

  static func isDiskFull(_ error: Error) -> Bool {
    let nsError = error as NSError
    if nsError.domain == NSCocoaErrorDomain
      && nsError.code == NSFileWriteOutOfSpaceError
    {
      return true
    }
    if nsError.domain == NSPOSIXErrorDomain && nsError.code == Int(ENOSPC) {
      return true
    }
    if let underlying = nsError.userInfo[NSUnderlyingErrorKey] as? NSError {
      return isDiskFull(underlying)
    }
    return false
  }
}
