import CryptoKit
import ExpoModulesCore
import Foundation

/// Typed native error. Subclasses Expo's `Exception` with an explicit
/// `code:` so JS receives the exact contract error code (without it
/// ExpoModulesCore derives ERR_<NAME>); `reason` keeps the
/// `"<code>: <message>"` prefix the JS mapper also accepts.
/// Messages never contain PHI, prompt text, or patient identifiers.
final class EngineNativeError: Exception, @unchecked Sendable {
  private let storedCode: String
  private let storedMessage: String

  init(code: String, message: String) {
    self.storedCode = code
    self.storedMessage = message
    super.init(name: code, description: message, code: code)
  }

  override var code: String { storedCode }
  override var message: String { storedMessage }
  override var reason: String { "\(storedCode): \(storedMessage)" }
}

/// Metadata written next to the model file by the sibling model-download
/// module after a verified download (see README "Install boundary").
struct InstalledModelMetadata: Codable, Sendable {
  let modelId: String
  let revision: String
  let bytes: Int64
  let sha256: String
  let installedAt: String
  let runtimeMinVersion: String
  let policyVersion: String
  let licenseAccepted: Bool?

  var dictionary: [String: Any] {
    [
      "modelId": modelId,
      "revision": revision,
      "bytes": bytes,
      "sha256": sha256,
      "installedAt": installedAt,
      "runtimeMinVersion": runtimeMinVersion,
      "policyVersion": policyVersion,
    ]
  }
}

/// Resolves the on-disk model location. Two layouts are recognised:
/// 1. Engine layout: `Application Support/medora/models/<modelId>.litertlm`
///    (+ `<modelId>.json` metadata with `licenseAccepted`).
/// 2. Sibling model-download module layout (the actual downloader):
///    `Application Support/MedoraModelDownload/models/<modelId>/<revision>/model.bin`
///    with `MedoraModelDownload/state/<modelId>.json` holding
///    `{ active: InstalledRecord, rollback, revoked }`. That module refuses
///    to start a download without license acceptance, so an `active`
///    record implies the license was accepted; a revoked/absent active
///    record is refused here.
/// Both are private app storage excluded from backup (PRD §4/§5). This
/// store only verifies presence/size/SHA-256 and removes; downloading is
/// the sibling module's job.
struct ModelStore: Sendable {
  let modelsDirectory: URL
  let siblingRootDirectory: URL

  struct ResolvedModel: Sendable {
    let metadata: InstalledModelMetadata
    let fileURL: URL
  }

  init() throws {
    let base = try FileManager.default.url(
      for: .applicationSupportDirectory,
      in: .userDomainMask,
      appropriateFor: nil,
      create: true
    )
    self.modelsDirectory = base.appendingPathComponent("medora/models", isDirectory: true)
    self.siblingRootDirectory = base.appendingPathComponent("MedoraModelDownload", isDirectory: true)
    try FileManager.default.createDirectory(
      at: modelsDirectory,
      withIntermediateDirectories: true,
      attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
    )
    excludeFromBackup(modelsDirectory)
  }

  func modelURL(modelId: String) throws -> URL {
    try Self.assertValidModelId(modelId)
    return modelsDirectory.appendingPathComponent("\(modelId).litertlm")
  }

  func metadataURL(modelId: String) throws -> URL {
    try Self.assertValidModelId(modelId)
    return modelsDirectory.appendingPathComponent("\(modelId).json")
  }

  func cacheDirectory(modelId: String) throws -> URL {
    try Self.assertValidModelId(modelId)
    let dir = modelsDirectory.appendingPathComponent("\(modelId)-cache", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    excludeFromBackup(dir)
    return dir
  }

  func readMetadata(modelId: String) throws -> InstalledModelMetadata? {
    let url = try metadataURL(modelId: modelId)
    guard FileManager.default.fileExists(atPath: url.path) else { return nil }
    let data = try Data(contentsOf: url)
    return try JSONDecoder().decode(InstalledModelMetadata.self, from: data)
  }

  /// Verify an installed asset in either recognised layout. Throws typed
  /// errors instead of faking an install when the download module has not
  /// delivered the file.
  func verifyInstalled(modelId: String) throws -> InstalledModelMetadata {
    try resolveInstalled(modelId: modelId).metadata
  }

  /// Verified metadata + the actual model file URL (for `load`).
  func resolveInstalled(modelId: String) throws -> ResolvedModel {
    let fileURL = try modelURL(modelId: modelId)
    let metadata = try readMetadata(modelId: modelId)
    if FileManager.default.fileExists(atPath: fileURL.path) || metadata != nil {
      return try verifyPrimary(fileURL: fileURL, metadata: metadata)
    }
    if let sibling = try resolveSibling(modelId: modelId) {
      return sibling
    }
    throw EngineNativeError(
      code: "offline_asset_unavailable",
      message: "Model asset is not installed on this device."
    )
  }

  func resolvedModelURL(modelId: String) throws -> URL {
    try resolveInstalled(modelId: modelId).fileURL
  }

  private func verifyPrimary(
    fileURL: URL,
    metadata: InstalledModelMetadata?
  ) throws -> ResolvedModel {
    guard let metadata else {
      // A model file with no verified manifest metadata must never run.
      throw EngineNativeError(
        code: "integrity_failure",
        message: "Model metadata is missing; refusing to use an unverified asset."
      )
    }
    guard metadata.licenseAccepted == true else {
      throw EngineNativeError(
        code: "license_not_accepted",
        message: "The model license has not been accepted."
      )
    }
    guard FileManager.default.fileExists(atPath: fileURL.path) else {
      throw EngineNativeError(
        code: "offline_asset_unavailable",
        message: "Model asset is not installed on this device."
      )
    }
    try verifyFile(fileURL, metadata: metadata)
    excludeFromBackup(fileURL)
    return ResolvedModel(metadata: metadata, fileURL: fileURL)
  }

  /// Sibling model-download layout; nil when no state file exists.
  private func resolveSibling(modelId: String) throws -> ResolvedModel? {
    try Self.assertValidModelId(modelId)
    let stateURL = siblingRootDirectory
      .appendingPathComponent("state", isDirectory: true)
      .appendingPathComponent("\(modelId).json")
    guard FileManager.default.fileExists(atPath: stateURL.path) else { return nil }
    let data = try Data(contentsOf: stateURL)
    let json = try JSONSerialization.jsonObject(with: data) as? [String: Any]
    guard let active = json?["active"] as? [String: Any] else {
      throw EngineNativeError(
        code: "offline_asset_unavailable",
        message: "No active model revision is installed on this device."
      )
    }
    if (active["state"] as? String) == "revoked" {
      throw EngineNativeError(
        code: "integrity_failure",
        message: "The installed model revision has been revoked."
      )
    }
    guard
      let revision = active["revision"] as? String,
      let bytes = (active["bytes"] as? NSNumber)?.int64Value,
      let sha256 = active["sha256"] as? String,
      let installedAt = active["installedAt"] as? String,
      let runtimeMinVersion = active["runtimeMinVersion"] as? String,
      let policyVersion = active["policyVersion"] as? String,
      let relativePath = active["relativePath"] as? String,
      !relativePath.split(separator: "/").contains("..")
    else {
      throw EngineNativeError(
        code: "integrity_failure",
        message: "Installed model state is malformed; refusing to use it."
      )
    }
    let fileURL = siblingRootDirectory.appendingPathComponent(relativePath)
    let canonical = fileURL.standardizedFileURL.path
    let root = siblingRootDirectory.standardizedFileURL.path
    guard canonical.hasPrefix(root + "/") else {
      throw EngineNativeError(
        code: "integrity_failure",
        message: "Installed model path escapes the model store."
      )
    }
    guard FileManager.default.fileExists(atPath: canonical) else {
      throw EngineNativeError(
        code: "offline_asset_unavailable",
        message: "Model asset is not installed on this device."
      )
    }
    // License acceptance was enforced by the download module before the
    // transfer started, so an active record implies acceptance.
    let metadata = InstalledModelMetadata(
      modelId: modelId,
      revision: revision,
      bytes: bytes,
      sha256: sha256,
      installedAt: installedAt,
      runtimeMinVersion: runtimeMinVersion,
      policyVersion: policyVersion,
      licenseAccepted: true
    )
    try verifyFile(URL(fileURLWithPath: canonical), metadata: metadata)
    return ResolvedModel(metadata: metadata, fileURL: URL(fileURLWithPath: canonical))
  }

  private func verifyFile(_ fileURL: URL, metadata: InstalledModelMetadata) throws {
    let attributes = try FileManager.default.attributesOfItem(atPath: fileURL.path)
    let actualBytes = (attributes[.size] as? NSNumber)?.int64Value ?? -1
    guard actualBytes == metadata.bytes else {
      throw EngineNativeError(
        code: "integrity_failure",
        message: "Model size does not match its manifest."
      )
    }
    let digest = try sha256Hex(ofFileAt: fileURL)
    guard digest.caseInsensitiveCompare(metadata.sha256) == .orderedSame else {
      throw EngineNativeError(
        code: "integrity_failure",
        message: "Model SHA-256 does not match its manifest."
      )
    }
  }

  func remove(modelId: String) throws {
    for url in [try modelURL(modelId: modelId), try metadataURL(modelId: modelId)] {
      if FileManager.default.fileExists(atPath: url.path) {
        try FileManager.default.removeItem(at: url)
      }
    }
    let cache = modelsDirectory.appendingPathComponent("\(modelId)-cache", isDirectory: true)
    if FileManager.default.fileExists(atPath: cache.path) {
      try FileManager.default.removeItem(at: cache)
    }
    // Sibling layout: prefer the download module's own remove API at the
    // app layer so its bookkeeping stays consistent; this is the fallback
    // that guarantees the weights are actually gone.
    let siblingModels = siblingRootDirectory
      .appendingPathComponent("models", isDirectory: true)
      .appendingPathComponent(modelId, isDirectory: true)
    if FileManager.default.fileExists(atPath: siblingModels.path) {
      try FileManager.default.removeItem(at: siblingModels)
    }
    let siblingState = siblingRootDirectory
      .appendingPathComponent("state", isDirectory: true)
      .appendingPathComponent("\(modelId).json")
    if FileManager.default.fileExists(atPath: siblingState.path) {
      try FileManager.default.removeItem(at: siblingState)
    }
  }

  /// Streaming SHA-256 (1 MiB chunks) — the 4.69 GB file is never loaded
  /// into memory.
  func sha256Hex(ofFileAt url: URL) throws -> String {
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    var hasher = SHA256()
    while true {
      let chunk = try handle.read(upToCount: 1_048_576) ?? Data()
      if chunk.isEmpty { break }
      hasher.update(data: chunk)
    }
    return hasher.finalize().map { String(format: "%02x", $0) }.joined()
  }

  private func excludeFromBackup(_ url: URL) {
    var url = url
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? url.setResourceValues(values)
  }

  static func assertValidModelId(_ modelId: String) throws {
    let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "._-"))
    guard
      !modelId.isEmpty,
      modelId.count <= 128,
      !modelId.contains(".."),
      modelId.unicodeScalars.allSatisfy({ allowed.contains($0) })
    else {
      throw EngineNativeError(code: "invalid_input", message: "Invalid modelId.")
    }
  }
}
