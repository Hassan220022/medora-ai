import ExpoModulesCore
import Foundation

struct EncryptFileRecord: Record {
  @Field var vaultId: String = ""
  @Field var sourcePath: String = ""
  @Field var destinationPath: String = ""
  @Field var deleteSourceAfterSuccess: Bool = false
}

struct DecryptFileRecord: Record {
  @Field var vaultId: String = ""
  @Field var sourcePath: String = ""
  @Field var destinationPath: String = ""
}

/// Expo module bridge. All crypto/key work lives in VaultCrypto/KeyManager;
/// this layer only validates arguments and shapes results. No PHI is logged.
public class SecureVaultModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SecureVault")

    Function("isAvailable") { true }

    AsyncFunction("getVaultDirectory") { (vaultId: String) async throws -> String in
      try VaultPaths.validateVaultId(vaultId)
      return try VaultPaths.vaultDirectory(vaultId: vaultId).path
    }

    AsyncFunction("ensureVault") { (vaultId: String, requireBiometric: Bool) async throws -> [String: Any] in
      try VaultPaths.validateVaultId(vaultId)
      return try KeyManager.shared.ensureVault(
        vaultId: vaultId, requireBiometric: requireBiometric)
    }

    AsyncFunction("getKeyState") { (vaultId: String) async throws -> [String: Any] in
      try VaultPaths.validateVaultId(vaultId)
      return KeyManager.shared.keyState(vaultId: vaultId)
    }

    AsyncFunction("unlockVault") { (vaultId: String, reason: String) async throws -> [String: Any] in
      try VaultPaths.validateVaultId(vaultId)
      return try await KeyManager.shared.unlock(vaultId: vaultId, reason: reason)
    }

    AsyncFunction("lockVault") { (vaultId: String) async throws in
      try VaultPaths.validateVaultId(vaultId)
      KeyManager.shared.lockVault(vaultId: vaultId)
    }

    AsyncFunction("encryptFile") { (request: EncryptFileRecord) async throws -> [String: Any] in
      try VaultPaths.validateVaultId(request.vaultId)
      let source = try VaultPaths.sandboxURL(request.sourcePath)
      let destination = try VaultPaths.sandboxURL(request.destinationPath)
      var fileKey = try await KeyManager.shared.fileKey(vaultId: request.vaultId)
      defer { fileKey.zeroize() }
      let result = try VaultCrypto.encrypt(
        source: source, destination: destination, vaultId: request.vaultId, fileKey: fileKey)
      if request.deleteSourceAfterSuccess {
        try SecureDelete.delete(source)
      }
      let payload: [String: Any] = [
        "destinationPath": destination.path,
        "plaintextBytes": result.plaintextBytes,
        "containerBytes": result.containerBytes,
        "chunkCount": result.chunkCount,
        "sha256Plaintext": result.sha256Plaintext,
      ]
      return payload
    }

    AsyncFunction("decryptFile") { (request: DecryptFileRecord) async throws -> [String: Any] in
      try VaultPaths.validateVaultId(request.vaultId)
      let source = try VaultPaths.sandboxURL(request.sourcePath)
      let destination = try VaultPaths.sandboxURL(request.destinationPath)
      var fileKey = try await KeyManager.shared.fileKey(vaultId: request.vaultId)
      defer { fileKey.zeroize() }
      let result = try VaultCrypto.decrypt(
        source: source, destination: destination, vaultId: request.vaultId, fileKey: fileKey)
      let payload: [String: Any] = [
        "destinationPath": destination.path,
        "plaintextBytes": result.plaintextBytes,
        "chunkCount": result.chunkCount,
        "sha256Plaintext": result.sha256Plaintext,
      ]
      return payload
    }

    AsyncFunction("revealDatabaseKeyForSqlCipher") {
      (vaultId: String, reason: String) async throws -> String in
      try VaultPaths.validateVaultId(vaultId)
      return try await KeyManager.shared.revealDatabaseKey(vaultId: vaultId, reason: reason)
    }

    AsyncFunction("secureDelete") { (path: String) async throws in
      let url = try VaultPaths.sandboxURL(path)
      try SecureDelete.delete(url)
    }

    AsyncFunction("applyBackupExclusion") { (path: String) async throws -> [String: Any] in
      let url = try VaultPaths.sandboxURL(path)
      try VaultPaths.applyProtection(url)
      let excluded = (try? url.resourceValues(forKeys: [.isExcludedFromBackupKey]))?
        .isExcludedFromBackup ?? false
      let payload: [String: Any] = [
        "path": url.path,
        "excludedFromBackup": excluded,
        "protection": "complete",
      ]
      return payload
    }

    AsyncFunction("destroyVault") { (vaultId: String) async throws in
      try VaultPaths.validateVaultId(vaultId)
      KeyManager.shared.destroyVault(vaultId: vaultId)
    }
  }
}
