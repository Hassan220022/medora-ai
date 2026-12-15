import CryptoKit
import Foundation

/// Error carrying a stable EngineErrorCode (see @medora/contracts). The Expo
/// module converts these to coded JS exceptions; messages never contain URLs
/// or user data.
struct ModelDownloadFailure: Error {
  let code: String
  let message: String

  static func integrity(_ message: String) -> ModelDownloadFailure {
    ModelDownloadFailure(code: "integrity_failure", message: message)
  }
  static func invalidInput(_ message: String) -> ModelDownloadFailure {
    ModelDownloadFailure(code: "invalid_input", message: message)
  }
  static func lowStorage(_ message: String) -> ModelDownloadFailure {
    ModelDownloadFailure(code: "low_storage", message: message)
  }
  static func offlineAsset(_ message: String) -> ModelDownloadFailure {
    ModelDownloadFailure(code: "offline_asset_unavailable", message: message)
  }
  static func cancelled() -> ModelDownloadFailure {
    ModelDownloadFailure(code: "cancelled", message: "Model download was cancelled.")
  }
  static func runtime(_ message: String) -> ModelDownloadFailure {
    ModelDownloadFailure(code: "runtime_failure", message: message)
  }
}

/// Ed25519 verification of signed model manifests against the embedded
/// release public key. The signed payload is the canonical JSON produced by
/// `canonicalizeManifestForSigning` in TypeScript; native never re-canonicalizes
/// (cross-platform JSON drift), it verifies those exact bytes and then binds
/// them to the manifest it is about to act on.
enum ManifestVerifier {
  /// REPLACE_BEFORE_RELEASE: embed the real Ed25519 release public key here
  /// (base64, raw 32 bytes) and in ManifestVerifier.kt, from the same release
  /// keypair whose private half lives only in release signing infrastructure.
  /// While this placeholder is present, verification FAILS CLOSED on every
  /// build type: no manifest verifies and no download can start. There is
  /// deliberately no debug bypass — sign test manifests with a local dev key
  /// and embed its public half in a local build instead. See README.
  static let embeddedReleasePublicKeyBase64 =
    "REPLACE_BEFORE_RELEASE:embed-ed25519-release-public-key-in-native-verifiers"

  static var isPlaceholderKey: Bool {
    embeddedReleasePublicKeyBase64.hasPrefix("REPLACE_BEFORE_RELEASE")
  }

  /// SHA-256 hex fingerprint of the embedded key, for release auditing.
  static var keyFingerprintSha256: String? {
    guard !isPlaceholderKey,
      let raw = decodeBase64(embeddedReleasePublicKeyBase64), raw.count == 32
    else { return nil }
    return SHA256.hash(data: raw).map { String(format: "%02x", $0) }.joined()
  }

  static func decodeBase64(_ value: String) -> Data? {
    var normalized =
      value
      .replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    let remainder = normalized.count % 4
    if remainder != 0 {
      normalized += String(repeating: "=", count: 4 - remainder)
    }
    return Data(base64Encoded: normalized)
  }

  /// Verify `signatureBase64` over the canonical payload bytes.
  /// Throws integrity_failure when the key is the placeholder (fail closed);
  /// returns false for a well-formed but non-matching signature.
  static func verify(canonicalPayload: String, signatureBase64: String) throws -> Bool {
    if isPlaceholderKey {
      throw ModelDownloadFailure.integrity(
        "Embedded release key is still the REPLACE_BEFORE_RELEASE placeholder; refusing to trust any manifest."
      )
    }
    guard let rawKey = decodeBase64(embeddedReleasePublicKeyBase64), rawKey.count == 32 else {
      throw ModelDownloadFailure.integrity("Embedded release key is malformed.")
    }
    guard let signature = decodeBase64(signatureBase64), signature.count == 64 else {
      return false
    }
    let publicKey = try Curve25519.Signing.PublicKey(rawRepresentation: rawKey)
    return publicKey.isValidSignature(signature, for: Data(canonicalPayload.utf8))
  }

  /// Verify the signature AND that the signed payload describes exactly the
  /// manifest being acted on, so a valid signature for one manifest can
  /// never be replayed to authorize different bytes, chunks, or URLs.
  static func verifyAndBind(
    manifest: ModelManifestData, canonicalPayload: String
  ) throws {
    let verified = try verify(
      canonicalPayload: canonicalPayload, signatureBase64: manifest.signature)
    guard verified else {
      throw ModelDownloadFailure.integrity(
        "Manifest signature does not verify against the embedded release key.")
    }
    guard let payloadData = canonicalPayload.data(using: .utf8),
      let payload = try JSONSerialization.jsonObject(with: payloadData)
        as? [String: Any]
    else {
      throw ModelDownloadFailure.integrity("Signed manifest payload is not valid JSON.")
    }
    func mismatch() -> ModelDownloadFailure {
      ModelDownloadFailure.integrity(
        "Signed manifest payload does not match the manifest being installed.")
    }
    guard payload["modelId"] as? String == manifest.modelId,
      payload["revision"] as? String == manifest.revision,
      (payload["downloadBytes"] as? NSNumber)?.int64Value == manifest.downloadBytes,
      (payload["sha256"] as? String)?.lowercased() == manifest.sha256.lowercased(),
      (payload["revoked"] as? Bool) == manifest.revoked,
      let payloadChunks = payload["chunks"] as? [[String: Any]],
      payloadChunks.count == manifest.chunks.count
    else { throw mismatch() }

    let sortedChunks = manifest.chunks.sorted { $0.index < $1.index }
    for (payloadChunk, chunk) in zip(payloadChunks, sortedChunks) {
      guard (payloadChunk["index"] as? NSNumber)?.intValue == chunk.index,
        (payloadChunk["bytes"] as? NSNumber)?.int64Value == chunk.bytes,
        (payloadChunk["sha256"] as? String)?.lowercased()
          == chunk.sha256.lowercased(),
        payloadChunk["url"] as? String == chunk.url
      else { throw mismatch() }
    }
  }

  // MARK: - SHA-256 file hashing (streaming; model files are ~4.69 GB)

  static func sha256Hex(ofFileAt url: URL) throws -> String {
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    var hasher = SHA256()
    while true {
      let data = try handle.read(upToCount: 1024 * 1024) ?? Data()
      if data.isEmpty { break }
      hasher.update(data: data)
    }
    return hasher.finalize().map { String(format: "%02x", $0) }.joined()
  }

  static func sha256Hex(ofFileAt url: URL, offset: Int64, length: Int64) throws -> String {
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    try handle.seek(toOffset: UInt64(offset))
    var hasher = SHA256()
    var remaining = length
    while remaining > 0 {
      let wanted = Int(min(Int64(1024 * 1024), remaining))
      let data = try handle.read(upToCount: wanted) ?? Data()
      if data.isEmpty { break }
      hasher.update(data: data)
      remaining -= Int64(data.count)
    }
    guard remaining == 0 else {
      throw ModelDownloadFailure.integrity("Staging file is shorter than the manifest requires.")
    }
    return hasher.finalize().map { String(format: "%02x", $0) }.joined()
  }
}
