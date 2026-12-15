import CryptoKit
import ExpoModulesCore
import Foundation
import Security

/// MDVAULT1 container constants. Byte layout is specified in `src/format.ts`
/// and README.md; Swift, Kotlin and TS must stay byte-identical.
enum VaultFormat {
  static let magic: [UInt8] = Array("MDVAULT1".utf8)
  static let version: UInt8 = 1
  static let headerLength = 64
  static let chunkSize = 1024 * 1024
  static let minChunkSize = 64 * 1024
  static let maxChunkSize = 4 * 1024 * 1024
  static let nonceLength = 12
  static let tagLength = 16
  static let bindingLength = 16
  static let maxPlaintextBytes: UInt64 = 512 * 1024 * 1024

  struct Header {
    var chunkSize: Int
    var baseNonce: Data
    var plaintextLength: UInt64
    var chunkCount: Int
    var vaultBinding: Data
    var encoded: Data
  }

  static func chunkCount(plaintextLength: UInt64, chunkSize: Int) -> Int {
    if plaintextLength == 0 { return 1 }
    return Int((plaintextLength + UInt64(chunkSize) - 1) / UInt64(chunkSize))
  }

  static func chunkPlaintextLength(_ header: Header, index: Int) -> Int {
    if index < header.chunkCount - 1 { return header.chunkSize }
    return Int(header.plaintextLength - UInt64(header.chunkCount - 1) * UInt64(header.chunkSize))
  }

  static func expectedContainerBytes(_ header: Header) -> UInt64 {
    UInt64(headerLength) + header.plaintextLength
      + UInt64(header.chunkCount) * UInt64(4 + tagLength)
  }

  static func vaultBinding(vaultId: String) -> Data {
    Data(Array(SHA256.hash(data: Data(vaultId.utf8))).prefix(bindingLength))
  }

  static func encodeHeader(
    chunkSize: Int, baseNonce: Data, plaintextLength: UInt64, vaultId: String
  ) -> Header {
    let count = chunkCount(plaintextLength: plaintextLength, chunkSize: chunkSize)
    var bytes = Data(count: headerLength)
    bytes.replaceSubrange(0..<8, with: magic)
    bytes[8] = version
    bytes[9] = UInt8(headerLength)
    // 10 flags, 11 reserved: zero.
    bytes.replaceSubrange(12..<16, with: be32(UInt32(chunkSize)))
    bytes.replaceSubrange(16..<28, with: baseNonce)
    bytes.replaceSubrange(28..<36, with: be64(plaintextLength))
    bytes.replaceSubrange(36..<40, with: be32(UInt32(count)))
    bytes.replaceSubrange(40..<56, with: vaultBinding(vaultId: vaultId))
    // 56..<64 reserved zero.
    return Header(
      chunkSize: chunkSize, baseNonce: baseNonce, plaintextLength: plaintextLength,
      chunkCount: count, vaultBinding: vaultBinding(vaultId: vaultId), encoded: bytes)
  }

  static func decodeHeader(_ bytes: Data) throws -> Header {
    guard bytes.count >= headerLength else {
      throw vaultError("malformed_container", "Container shorter than header.")
    }
    let b = [UInt8](bytes.prefix(headerLength))
    guard Array(b[0..<8]) == magic else {
      throw vaultError("malformed_container", "Not an MDVAULT1 container.")
    }
    guard b[8] == version else {
      throw vaultError("malformed_container", "Unsupported container version.")
    }
    guard b[9] == UInt8(headerLength), b[10] == 0, b[11] == 0,
      b[56..<64].allSatisfy({ $0 == 0 })
    else {
      throw vaultError("malformed_container", "Invalid header fields.")
    }
    let chunkSize = Int(readBe32(b, at: 12))
    guard chunkSize >= minChunkSize, chunkSize <= maxChunkSize,
      (chunkSize & (chunkSize - 1)) == 0
    else {
      throw vaultError("malformed_container", "Invalid chunk size.")
    }
    let plaintextLength = readBe64(b, at: 28)
    guard plaintextLength <= maxPlaintextBytes else {
      throw vaultError("malformed_container", "Plaintext exceeds vault file cap.")
    }
    let count = Int(readBe32(b, at: 36))
    guard count == chunkCount(plaintextLength: plaintextLength, chunkSize: chunkSize) else {
      throw vaultError("malformed_container", "Chunk count mismatch.")
    }
    return Header(
      chunkSize: chunkSize,
      baseNonce: Data(b[16..<28]),
      plaintextLength: plaintextLength,
      chunkCount: count,
      vaultBinding: Data(b[40..<56]),
      encoded: Data(b))
  }

  /// nonce = baseNonce with last 8 bytes XORed with chunkIndex (u64 BE).
  static func chunkNonce(baseNonce: Data, index: Int) -> Data {
    var nonce = [UInt8](baseNonce)
    var remaining = UInt64(index)
    var i = 11
    while i >= 4 {
      nonce[i] ^= UInt8(remaining & 0xff)
      remaining >>= 8
      i -= 1
    }
    return Data(nonce)
  }

  /// AAD = header(64) || UTF-8(vaultId) || chunkIndex u64 BE || finalFlag u8.
  static func chunkAad(header: Header, vaultId: String, index: Int, isFinal: Bool) -> Data {
    var aad = header.encoded
    aad.append(Data(vaultId.utf8))
    aad.append(be64(UInt64(index)))
    aad.append(isFinal ? 1 : 0)
    return aad
  }

  static func be32(_ value: UInt32) -> Data {
    var v = value.bigEndian
    return Data(bytes: &v, count: 4)
  }

  static func be64(_ value: UInt64) -> Data {
    var v = value.bigEndian
    return Data(bytes: &v, count: 8)
  }

  static func readBe32(_ b: [UInt8], at offset: Int) -> UInt32 {
    (UInt32(b[offset]) << 24) | (UInt32(b[offset + 1]) << 16)
      | (UInt32(b[offset + 2]) << 8) | UInt32(b[offset + 3])
  }

  static func readBe64(_ b: [UInt8], at offset: Int) -> UInt64 {
    (UInt64(readBe32(b, at: offset)) << 32) | UInt64(readBe32(b, at: offset + 4))
  }
}

/// Single adapter point for Expo coded errors so a vendor API change is a
/// one-line fix. Expo Modules API error handling:
/// https://docs.expo.dev/modules/module-api/#error-handling
/// Messages must never contain paths, vault contents, or PHI.
func vaultError(_ code: String, _ message: String) -> Exception {
  // Pass `code:` explicitly: without it ExpoModulesCore derives
  // ERR_<NAME> from the name, and JS would never see the contract code.
  Exception(name: code, description: message, code: code)
}

enum VaultPaths {
  /// Normalise a JS-supplied path/URI and require it inside the app sandbox.
  static func sandboxURL(_ path: String) throws -> URL {
    let raw = path.hasPrefix("file://") ? String(path.dropFirst("file://".count)) : path
    let decoded = raw.removingPercentEncoding ?? raw
    let url = URL(fileURLWithPath: decoded).standardizedFileURL.resolvingSymlinksInPath()
    let home = URL(fileURLWithPath: NSHomeDirectory()).standardizedFileURL
      .resolvingSymlinksInPath()
    guard url.path == home.path || url.path.hasPrefix(home.path + "/") else {
      throw vaultError("path_outside_sandbox", "Path is outside the app sandbox.")
    }
    return url
  }

  /// iOS backup exclusion + Data Protection (complete) for vault files/dirs.
  static func applyProtection(_ url: URL) throws {
    var mutable = url
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try mutable.setResourceValues(values)
    try FileManager.default.setAttributes(
      [.protectionKey: FileProtectionType.complete], ofItemAtPath: url.path)
  }

  static func vaultDirectory(vaultId: String) throws -> URL {
    let support = try FileManager.default.url(
      for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    let digest = SHA256.hash(data: Data(vaultId.utf8))
    let name = digest.map { String(format: "%02x", $0) }.joined().prefix(32)
    let dir = support.appendingPathComponent("medora-vaults", isDirectory: true)
      .appendingPathComponent(String(name), isDirectory: true)
    try FileManager.default.createDirectory(
      at: dir, withIntermediateDirectories: true,
      attributes: [.protectionKey: FileProtectionType.complete])
    try applyProtection(dir.deletingLastPathComponent())
    try applyProtection(dir)
    return dir
  }

  static func validateVaultId(_ vaultId: String) throws {
    let pattern = "^[a-z][a-z0-9_-]{0,31}(:[A-Za-z0-9-]{1,64})?$"
    guard vaultId.range(of: pattern, options: .regularExpression) != nil else {
      throw vaultError("invalid_argument", "vaultId must be an opaque identifier.")
    }
  }
}

func secureRandomData(count: Int) throws -> Data {
  var bytes = [UInt8](repeating: 0, count: count)
  guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else {
    throw vaultError("io_error", "Secure random generation failed.")
  }
  return Data(bytes)
}

extension Data {
  mutating func zeroize() {
    withUnsafeMutableBytes { buffer in
      if let base = buffer.baseAddress {
        memset(base, 0, buffer.count)
      }
    }
  }
  var hexString: String { map { String(format: "%02x", $0) }.joined() }
}
