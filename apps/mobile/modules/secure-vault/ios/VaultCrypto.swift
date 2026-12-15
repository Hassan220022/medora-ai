import CryptoKit
import ExpoModulesCore
import Foundation

/// AES-256-GCM chunked streaming file encryption (CryptoKit).
/// Plaintext is never fully loaded into memory; output goes to a temp file in
/// the destination directory, is fsynced, then renamed into place. On any
/// failure the temp file is secure-deleted and the destination is untouched,
/// so partial plaintext never appears at the destination path.
enum VaultCrypto {
  struct Result {
    var plaintextBytes: UInt64
    var containerBytes: UInt64
    var chunkCount: Int
    var sha256Plaintext: String
  }

  static func encrypt(
    source: URL, destination: URL, vaultId: String, fileKey: Data
  ) throws -> Result {
    let fm = FileManager.default
    guard fm.fileExists(atPath: source.path) else {
      throw vaultError("io_error", "Source file does not exist.")
    }
    guard !fm.fileExists(atPath: destination.path) else {
      throw vaultError("invalid_argument", "Destination already exists.")
    }
    let attrs = try fm.attributesOfItem(atPath: source.path)
    guard (attrs[.type] as? FileAttributeType) == .typeRegular,
      let size = (attrs[.size] as? NSNumber)?.uint64Value
    else {
      throw vaultError("invalid_argument", "Source is not a regular file.")
    }
    guard size <= VaultFormat.maxPlaintextBytes else {
      throw vaultError("invalid_argument", "File exceeds 512 MiB vault cap.")
    }
    try ensureFreeSpace(for: size, at: destination)

    let header = VaultFormat.encodeHeader(
      chunkSize: VaultFormat.chunkSize,
      baseNonce: try secureRandomData(count: VaultFormat.nonceLength),
      plaintextLength: size, vaultId: vaultId)
    let key = SymmetricKey(data: fileKey)
    let temp = tempURL(for: destination)
    var hasher = SHA256()
    do {
      fm.createFile(atPath: temp.path, contents: nil,
        attributes: [.protectionKey: FileProtectionType.complete])
      let reader = try FileHandle(forReadingFrom: source)
      let writer = try FileHandle(forWritingTo: temp)
      defer { try? reader.close(); try? writer.close() }
      try writer.write(contentsOf: header.encoded)
      for index in 0..<header.chunkCount {
        let expected = VaultFormat.chunkPlaintextLength(header, index: index)
        let plain = try readExactly(reader, count: expected)
        guard plain.count == expected else {
          throw vaultError("io_error", "Source file changed size while encrypting.")
        }
        hasher.update(data: plain)
        let nonce = try AES.GCM.Nonce(
          data: VaultFormat.chunkNonce(baseNonce: header.baseNonce, index: index))
        let sealed = try AES.GCM.seal(
          plain, using: key, nonce: nonce,
          authenticating: VaultFormat.chunkAad(
            header: header, vaultId: vaultId, index: index,
            isFinal: index == header.chunkCount - 1))
        try writer.write(contentsOf: VaultFormat.be32(UInt32(sealed.ciphertext.count)))
        try writer.write(contentsOf: sealed.ciphertext)
        try writer.write(contentsOf: sealed.tag)
      }
      // Source must not have grown behind our back.
      if try reader.read(upToCount: 1)?.isEmpty == false {
        throw vaultError("io_error", "Source file changed size while encrypting.")
      }
      try writer.synchronize()
      try writer.close()
      try reader.close()
      try fm.moveItem(at: temp, to: destination)
      try VaultPaths.applyProtection(destination)
    } catch {
      SecureDelete.deleteQuietly(temp)
      throw mapError(error)
    }
    return Result(
      plaintextBytes: size,
      containerBytes: VaultFormat.expectedContainerBytes(header),
      chunkCount: header.chunkCount,
      sha256Plaintext: Data(hasher.finalize()).hexString)
  }

  static func decrypt(
    source: URL, destination: URL, vaultId: String, fileKey: Data
  ) throws -> Result {
    let fm = FileManager.default
    guard fm.fileExists(atPath: source.path) else {
      throw vaultError("io_error", "Container does not exist.")
    }
    guard !fm.fileExists(atPath: destination.path) else {
      throw vaultError("invalid_argument", "Destination already exists.")
    }
    let key = SymmetricKey(data: fileKey)
    let temp = tempURL(for: destination)
    var hasher = SHA256()
    var header: VaultFormat.Header
    do {
      let reader = try FileHandle(forReadingFrom: source)
      defer { try? reader.close() }
      let headerBytes = try readExactly(reader, count: VaultFormat.headerLength)
      header = try VaultFormat.decodeHeader(headerBytes)
      guard header.vaultBinding == VaultFormat.vaultBinding(vaultId: vaultId) else {
        throw vaultError("vault_mismatch", "Container belongs to a different vault.")
      }
      let total = (try fm.attributesOfItem(atPath: source.path)[.size] as? NSNumber)?
        .uint64Value ?? 0
      guard total == VaultFormat.expectedContainerBytes(header) else {
        throw vaultError("malformed_container", "Container length does not match header.")
      }
      try ensureFreeSpace(for: header.plaintextLength, at: destination)
      fm.createFile(atPath: temp.path, contents: nil,
        attributes: [.protectionKey: FileProtectionType.complete])
      let writer = try FileHandle(forWritingTo: temp)
      defer { try? writer.close() }
      for index in 0..<header.chunkCount {
        let expected = VaultFormat.chunkPlaintextLength(header, index: index)
        let prefix = try readExactly(reader, count: 4)
        guard prefix.count == 4,
          VaultFormat.readBe32([UInt8](prefix), at: 0) == UInt32(expected)
        else {
          throw vaultError("malformed_container", "Chunk length prefix mismatch.")
        }
        let ciphertext = try readExactly(reader, count: expected)
        let tag = try readExactly(reader, count: VaultFormat.tagLength)
        guard ciphertext.count == expected, tag.count == VaultFormat.tagLength else {
          throw vaultError("malformed_container", "Truncated chunk record.")
        }
        let nonce = try AES.GCM.Nonce(
          data: VaultFormat.chunkNonce(baseNonce: header.baseNonce, index: index))
        let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: ciphertext, tag: tag)
        let plain: Data
        do {
          plain = try AES.GCM.open(
            box, using: key,
            authenticating: VaultFormat.chunkAad(
              header: header, vaultId: vaultId, index: index,
              isFinal: index == header.chunkCount - 1))
        } catch {
          throw vaultError(
            "authentication_failed", "Container failed authentication (tampered or wrong key).")
        }
        hasher.update(data: plain)
        try writer.write(contentsOf: plain)
      }
      try writer.synchronize()
      try writer.close()
      try reader.close()
      try fm.moveItem(at: temp, to: destination)
      // Plaintext preview: complete protection + backup exclusion; caller deletes.
      try VaultPaths.applyProtection(destination)
    } catch {
      SecureDelete.deleteQuietly(temp)
      throw mapError(error)
    }
    return Result(
      plaintextBytes: header.plaintextLength,
      containerBytes: VaultFormat.expectedContainerBytes(header),
      chunkCount: header.chunkCount,
      sha256Plaintext: Data(hasher.finalize()).hexString)
  }

  // MARK: - Helpers

  private static func tempURL(for destination: URL) -> URL {
    destination.deletingLastPathComponent()
      .appendingPathComponent(".mdvault-tmp-\(UUID().uuidString)")
  }

  private static func readExactly(_ handle: FileHandle, count: Int) throws -> Data {
    if count == 0 { return Data() }
    var data = Data()
    data.reserveCapacity(count)
    while data.count < count {
      guard let chunk = try handle.read(upToCount: count - data.count), !chunk.isEmpty else {
        break
      }
      data.append(chunk)
    }
    return data
  }

  private static func ensureFreeSpace(for bytes: UInt64, at destination: URL) throws {
    let dir = destination.deletingLastPathComponent()
    if let values = try? dir.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]),
      let available = values.volumeAvailableCapacityForImportantUsage,
      available < Int64(bytes) + 16 * 1024 * 1024
    {
      throw vaultError("low_storage", "Not enough free storage for vault operation.")
    }
  }

  private static func mapError(_ error: Error) -> Error {
    // Coded vault errors pass through; everything else becomes a generic io_error
    // so filesystem paths never leak into JS errors/logs.
    if error is Exception { return error }
    return vaultError("io_error", "Vault file operation failed.")
  }
}
