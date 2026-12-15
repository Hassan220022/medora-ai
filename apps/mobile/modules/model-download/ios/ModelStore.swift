import Darwin
import Foundation

// MARK: - Wire models (mirror src/types.ts and @medora/contracts)

struct ManifestChunkData: Codable {
  let index: Int
  let bytes: Int64
  let sha256: String
  let url: String
}

struct ModelManifestData: Codable {
  let modelId: String
  let revision: String
  let runtimeMinVersion: String
  let downloadBytes: Int64
  let sha256: String
  let chunks: [ManifestChunkData]
  let licenseNotice: String
  let policyVersion: String
  let supportedFeatures: [String]
  let signedAt: String
  let signature: String
  let revoked: Bool

  var sortedChunks: [ManifestChunkData] { chunks.sorted { $0.index < $1.index } }

  func offset(ofChunkIndex index: Int) -> Int64 {
    sortedChunks.filter { $0.index < index }.reduce(0) { $0 + $1.bytes }
  }
}

struct DownloadOptionsData: Codable {
  var requireWifi: Bool
  var allowMetered: Bool
  var userConsented: Bool?
  var licenseAccepted: Bool?
}

struct InstalledRecordData: Codable {
  var modelId: String
  var revision: String
  var bytes: Int64
  var sha256: String
  var installedAt: String
  var runtimeMinVersion: String
  var policyVersion: String
  var state: String  // active | rollback | revoked
  var relativePath: String
  var lastRevocationCheckAt: String?
  var revokedAt: String?

  func asDictionary() -> [String: Any] {
    var dict: [String: Any] = [
      "modelId": modelId,
      "revision": revision,
      "bytes": bytes,
      "sha256": sha256,
      "installedAt": installedAt,
      "runtimeMinVersion": runtimeMinVersion,
      "policyVersion": policyVersion,
      "state": state,
      "relativePath": relativePath,
    ]
    if let lastRevocationCheckAt { dict["lastRevocationCheckAt"] = lastRevocationCheckAt }
    if let revokedAt { dict["revokedAt"] = revokedAt }
    return dict
  }
}

/// Per-model lifecycle state persisted next to the weights.
struct ModelStateData: Codable {
  var active: InstalledRecordData?
  var rollback: InstalledRecordData?
  var revoked: [InstalledRecordData] = []
  var lastRevocationCheckAt: String?
}

/// Persisted in-flight download, so restart/network loss can resume.
struct DownloadStateData: Codable {
  var manifest: ModelManifestData
  var canonicalPayload: String
  var options: DownloadOptionsData
  var verifiedChunkIndexes: [Int] = []
  var chunkETags: [String: String] = [:]  // chunk index (string key) -> ETag
  var status: String = "downloading"  // downloading | paused | cancelled | error
  var pauseReason: String?
  var updatedAt: String
}

/// Private on-device model store.
///
/// Layout (Application Support, excluded from backup, file-protected):
///   MedoraModelDownload/models/<modelId>/<revision>/model.bin
///   MedoraModelDownload/staging/<modelId>--<revision>.part
///   MedoraModelDownload/state/<modelId>.json
///   MedoraModelDownload/downloads/<modelId>.json
///
/// Medical records live in the separate encrypted vault; nothing here ever
/// touches them, so removing a model cannot affect records (PRD §4).
final class ModelStore {
  static let shared = ModelStore()

  private let fileManager = FileManager.default
  private let lock = NSLock()

  let rootURL: URL

  private init() {
    let support = fileManager.urls(
      for: .applicationSupportDirectory, in: .userDomainMask)[0]
    rootURL = support.appendingPathComponent("MedoraModelDownload", isDirectory: true)
    for sub in ["models", "staging", "state", "downloads"] {
      try? fileManager.createDirectory(
        at: rootURL.appendingPathComponent(sub, isDirectory: true),
        withIntermediateDirectories: true)
    }
    excludeFromBackup(rootURL)
  }

  // MARK: Paths

  func modelFileURL(modelId: String, revision: String) -> URL {
    rootURL
      .appendingPathComponent("models", isDirectory: true)
      .appendingPathComponent(modelId, isDirectory: true)
      .appendingPathComponent(revision, isDirectory: true)
      .appendingPathComponent("model.bin")
  }

  func relativeModelPath(modelId: String, revision: String) -> String {
    "models/\(modelId)/\(revision)/model.bin"
  }

  func stagingURL(modelId: String, revision: String) -> URL {
    rootURL
      .appendingPathComponent("staging", isDirectory: true)
      .appendingPathComponent("\(modelId)--\(revision).part")
  }

  private func stateURL(modelId: String) -> URL {
    rootURL.appendingPathComponent("state").appendingPathComponent("\(modelId).json")
  }

  private func downloadStateURL(modelId: String) -> URL {
    rootURL.appendingPathComponent("downloads").appendingPathComponent("\(modelId).json")
  }

  // MARK: Backup exclusion / protection

  func excludeFromBackup(_ url: URL) {
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    var mutableURL = url
    try? mutableURL.setResourceValues(values)
  }

  private func protect(_ url: URL) {
    // Model weights are not PHI, but they are licensed assets in private
    // storage: keep them out of backups and protected until first unlock so
    // background downloads can still write after a reboot + unlock.
    excludeFromBackup(url)
    try? fileManager.setAttributes(
      [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
      ofItemAtPath: url.path)
  }

  // MARK: Storage capacity

  func freeStorageBytes() -> Int64 {
    let values = try? rootURL.resourceValues(
      forKeys: [.volumeAvailableCapacityForImportantUsageKey])
    return values?.volumeAvailableCapacityForImportantUsage ?? 0
  }

  // MARK: JSON state persistence (atomic replace)

  private func loadJSON<T: Decodable>(_ type: T.Type, from url: URL) -> T? {
    guard let data = try? Data(contentsOf: url) else { return nil }
    return try? JSONDecoder().decode(type, from: data)
  }

  private func saveJSON<T: Encodable>(_ value: T, to url: URL) throws {
    let data = try JSONEncoder().encode(value)
    let temp = url.appendingPathExtension("tmp-\(UUID().uuidString)")
    try data.write(to: temp, options: [.atomic])
    protect(temp)
    if fileManager.fileExists(atPath: url.path) {
      _ = try fileManager.replaceItemAt(url, withItemAt: temp)
    } else {
      try fileManager.moveItem(at: temp, to: url)
    }
    fsyncDirectory(url.deletingLastPathComponent())
  }

  func fsyncDirectory(_ url: URL) {
    let fd = open(url.path, O_RDONLY)
    if fd >= 0 {
      fsync(fd)
      close(fd)
    }
  }

  func loadModelState(modelId: String) -> ModelStateData {
    lock.lock()
    defer { lock.unlock() }
    return loadJSON(ModelStateData.self, from: stateURL(modelId: modelId))
      ?? ModelStateData()
  }

  func saveModelState(_ state: ModelStateData, modelId: String) throws {
    lock.lock()
    defer { lock.unlock() }
    try saveJSON(state, to: stateURL(modelId: modelId))
  }

  func loadDownloadState(modelId: String) -> DownloadStateData? {
    lock.lock()
    defer { lock.unlock() }
    return loadJSON(DownloadStateData.self, from: downloadStateURL(modelId: modelId))
  }

  func saveDownloadState(_ state: DownloadStateData) throws {
    lock.lock()
    defer { lock.unlock() }
    try saveJSON(state, to: downloadStateURL(modelId: state.manifest.modelId))
  }

  func clearDownloadState(modelId: String) {
    lock.lock()
    defer { lock.unlock() }
    try? fileManager.removeItem(at: downloadStateURL(modelId: modelId))
  }

  // MARK: Staging file

  /// Create (or resize) the staging file to the exact manifest size. A
  /// size-mismatched staging file belongs to another revision and is
  /// discarded; verified chunks are only trusted via the download state,
  /// whose manifest hash must match (checked by DownloadManager).
  func prepareStagingFile(manifest: ModelManifestData) throws -> URL {
    let url = stagingURL(modelId: manifest.modelId, revision: manifest.revision)
    let existingSize =
      (try? fileManager.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?
      .int64Value
    if existingSize == manifest.downloadBytes {
      return url
    }
    try? fileManager.removeItem(at: url)
    guard fileManager.createFile(atPath: url.path, contents: nil) else {
      throw ModelDownloadFailure.runtime("Could not create model staging file.")
    }
    protect(url)
    let handle = try FileHandle(forWritingTo: url)
    defer { try? handle.close() }
    try handle.truncate(atOffset: UInt64(manifest.downloadBytes))
    try handle.synchronize()
    return url
  }

  /// Write a verified chunk into the staging file at its manifest offset
  /// and fsync before returning. Callers mark the chunk verified only after
  /// this succeeds, so a crash can never leave a "verified" bitmap entry
  /// pointing at unwritten bytes.
  func writeChunk(from tempFile: URL, into staging: URL, offset: Int64) throws {
    let reader = try FileHandle(forReadingFrom: tempFile)
    defer { try? reader.close() }
    let writer = try FileHandle(forWritingTo: staging)
    defer { try? writer.close() }
    try writer.seek(toOffset: UInt64(offset))
    while true {
      let data = try reader.read(upToCount: 1024 * 1024) ?? Data()
      if data.isEmpty { break }
      try writer.write(contentsOf: data)
    }
    try writer.synchronize()
  }

  func discardStaging(modelId: String, revision: String?) {
    if let revision {
      try? fileManager.removeItem(at: stagingURL(modelId: modelId, revision: revision))
    } else {
      let stagingDir = rootURL.appendingPathComponent("staging")
      let files = (try? fileManager.contentsOfDirectory(atPath: stagingDir.path)) ?? []
      for file in files where file.hasPrefix("\(modelId)--") {
        try? fileManager.removeItem(at: stagingDir.appendingPathComponent(file))
      }
    }
  }

  // MARK: Install / rollback / remove / revocation

  /// Atomically move a fully verified staging file into place and rotate
  /// records: previous active becomes the rollback candidate, any older
  /// rollback revision is deleted. Caller must have verified the whole-file
  /// SHA-256 of the staging file against the manifest first.
  func installVerifiedStaging(manifest: ModelManifestData) throws -> InstalledRecordData {
    let staging = stagingURL(modelId: manifest.modelId, revision: manifest.revision)
    let destination = modelFileURL(
      modelId: manifest.modelId, revision: manifest.revision)
    try fileManager.createDirectory(
      at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)

    // fsync staging, then rename within the same volume (atomic).
    let handle = try FileHandle(forWritingTo: staging)
    try handle.synchronize()
    try handle.close()
    if fileManager.fileExists(atPath: destination.path) {
      _ = try fileManager.replaceItemAt(destination, withItemAt: staging)
    } else {
      try fileManager.moveItem(at: staging, to: destination)
    }
    protect(destination)
    fsyncDirectory(destination.deletingLastPathComponent())

    var state = loadModelState(modelId: manifest.modelId)
    if let previousActive = state.active, previousActive.revision != manifest.revision {
      if let oldRollback = state.rollback,
        oldRollback.revision != previousActive.revision
      {
        deleteRevisionFiles(modelId: manifest.modelId, revision: oldRollback.revision)
      }
      var rollback = previousActive
      rollback.state = "rollback"
      state.rollback = rollback
    }
    let record = InstalledRecordData(
      modelId: manifest.modelId,
      revision: manifest.revision,
      bytes: manifest.downloadBytes,
      sha256: manifest.sha256.lowercased(),
      installedAt: ISO8601DateFormatter().string(from: Date()),
      runtimeMinVersion: manifest.runtimeMinVersion,
      policyVersion: manifest.policyVersion,
      state: "active",
      relativePath: relativeModelPath(
        modelId: manifest.modelId, revision: manifest.revision),
      lastRevocationCheckAt: state.lastRevocationCheckAt,
      revokedAt: nil)
    state.active = record
    try saveModelState(state, modelId: manifest.modelId)
    clearDownloadState(modelId: manifest.modelId)
    return record
  }

  private func deleteRevisionFiles(modelId: String, revision: String) {
    let dir = modelFileURL(modelId: modelId, revision: revision)
      .deletingLastPathComponent()
    try? fileManager.removeItem(at: dir)
  }

  /// Roll back to the retained previous revision. Only a still-approved
  /// (non-revoked) candidate whose whole-file hash re-verifies and whose
  /// runtime floor the installed runtime satisfies may become active.
  func rollback(modelId: String, runtimeVersion: String) throws -> InstalledRecordData {
    var state = loadModelState(modelId: modelId)
    guard let candidate = state.rollback else {
      throw ModelDownloadFailure.offlineAsset("No previous model revision is retained.")
    }
    guard candidate.state != "revoked", candidate.revokedAt == nil else {
      throw ModelDownloadFailure.offlineAsset(
        "The previous model revision has been revoked and cannot be restored.")
    }
    guard Self.compareSemver(runtimeVersion, candidate.runtimeMinVersion) >= 0 else {
      throw ModelDownloadFailure(
        code: "runtime_failure",
        message:
          "Installed runtime \(runtimeVersion) cannot load the previous revision (needs >= \(candidate.runtimeMinVersion))."
      )
    }
    let file = modelFileURL(modelId: modelId, revision: candidate.revision)
    guard fileManager.fileExists(atPath: file.path) else {
      throw ModelDownloadFailure.offlineAsset("Previous model revision files are missing.")
    }
    let actual = try ManifestVerifier.sha256Hex(ofFileAt: file)
    guard actual == candidate.sha256.lowercased() else {
      throw ModelDownloadFailure.integrity(
        "Previous model revision failed integrity verification; rollback refused.")
    }
    var newActive = candidate
    newActive.state = "active"
    var newRollback = state.active
    newRollback?.state = "rollback"
    state.active = newActive
    state.rollback = newRollback
    try saveModelState(state, modelId: modelId)
    return newActive
  }

  /// Remove every revision and staging file for a model. Medical records
  /// are in the separate vault and are never touched here.
  func removeModel(modelId: String) {
    let modelDir = rootURL.appendingPathComponent("models")
      .appendingPathComponent(modelId)
    try? fileManager.removeItem(at: modelDir)
    discardStaging(modelId: modelId, revision: nil)
    clearDownloadState(modelId: modelId)
    lock.lock()
    try? fileManager.removeItem(at: stateURL(modelId: modelId))
    lock.unlock()
  }

  /// Apply a signature-verified manifest seen online: stamp the revocation
  /// check, and if it revokes an installed revision, delete those weights
  /// immediately and keep a tombstone. If the active revision is revoked
  /// and an approved rollback exists, the rollback is promoted so the app
  /// keeps a usable approved model.
  @discardableResult
  func applyRevocation(manifest: ModelManifestData) throws -> InstalledRecordData? {
    var state = loadModelState(modelId: manifest.modelId)
    let now = ISO8601DateFormatter().string(from: Date())
    state.lastRevocationCheckAt = now
    state.active?.lastRevocationCheckAt = now
    state.rollback?.lastRevocationCheckAt = now

    if manifest.revoked {
      if state.rollback?.revision == manifest.revision, var tombstone = state.rollback {
        deleteRevisionFiles(modelId: manifest.modelId, revision: manifest.revision)
        tombstone.state = "revoked"
        tombstone.revokedAt = now
        state.revoked.append(tombstone)
        state.rollback = nil
      }
      if state.active?.revision == manifest.revision, var tombstone = state.active {
        deleteRevisionFiles(modelId: manifest.modelId, revision: manifest.revision)
        tombstone.state = "revoked"
        tombstone.revokedAt = now
        state.revoked.append(tombstone)
        state.active = nil
        if var promoted = state.rollback {
          promoted.state = "active"
          state.active = promoted
          state.rollback = nil
        }
      }
      // A staged download of a revoked revision must never install.
      if let download = loadDownloadState(modelId: manifest.modelId),
        download.manifest.revision == manifest.revision
      {
        discardStaging(modelId: manifest.modelId, revision: manifest.revision)
        clearDownloadState(modelId: manifest.modelId)
      }
    }
    try saveModelState(state, modelId: manifest.modelId)
    return state.active ?? state.revoked.last
  }

  func installedModel(modelId: String) -> InstalledRecordData? {
    loadModelState(modelId: modelId).active
  }

  func listInstalledModels() -> [InstalledRecordData] {
    let stateDir = rootURL.appendingPathComponent("state")
    let files = (try? fileManager.contentsOfDirectory(atPath: stateDir.path)) ?? []
    return files
      .filter { $0.hasSuffix(".json") }
      .compactMap { installedModel(modelId: String($0.dropLast(5))) }
      .sorted { $0.modelId < $1.modelId }
  }

  /// Minimal semver compare for runtime floors ("0.20.1" style).
  static func compareSemver(_ a: String, _ b: String) -> Int {
    func parts(_ version: String) -> [Int] {
      version.split(separator: "-").first?
        .split(separator: ".").map { Int($0) ?? 0 } ?? []
    }
    let pa = parts(a)
    let pb = parts(b)
    for i in 0..<max(pa.count, pb.count) {
      let va = i < pa.count ? pa[i] : 0
      let vb = i < pb.count ? pb[i] : 0
      if va != vb { return va < vb ? -1 : 1 }
    }
    return 0
  }
}
