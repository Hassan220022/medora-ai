import CryptoKit
import Foundation
import LocalAuthentication
import Security

/// Per-vault key lifecycle (iOS).
///
/// Each vault has two independent random 256-bit keys generated on device:
/// a file key (AES-GCM containers) and a database key (SQLCipher). The 64-byte
/// key bundle is wrapped, never stored raw:
/// - Preferred: ECIES to a Secure Enclave P-256 key (the SE cannot hold AES
///   keys directly). With `requireBiometric`, the SE key's access control is
///   `.biometryCurrentSet`, so changing the enrolled face/fingerprints makes
///   unwrap impossible — that is the enrollment-change / key-loss behaviour:
///   the vault is unrecoverable without an explicit encrypted export, and the
///   UI must say so before enabling biometric binding.
/// - Fallback (no SE, e.g. simulator): bundle in a Keychain generic-password
///   item, `WhenUnlockedThisDeviceOnly` (never synced, never in backups),
///   with a `biometryCurrentSet` access control when required.
///
/// Unwrapped keys live only in this process's memory until `lock`.
/// References: Apple Keychain Services, Secure Enclave key generation
/// (SecKeyCreateRandomKey + kSecAttrTokenIDSecureEnclave), LocalAuthentication.
final class KeyManager {
  static let shared = KeyManager()
  private let service = "win.medora.securevault"
  private let lock = NSLock()
  private var unlocked: [String: VaultKeys] = [:]

  struct VaultKeys {
    var fileKey: Data
    var databaseKey: Data
    mutating func zeroize() {
      fileKey.zeroize()
      databaseKey.zeroize()
    }
  }

  struct Metadata: Codable {
    var requireBiometric: Bool
    var wrapping: String  // "secure_enclave" | "keychain"
    var createdAt: String
    var domainStateHash: String?
    var invalidated: Bool
  }

  // MARK: - Public API

  func ensureVault(vaultId: String, requireBiometric: Bool) throws -> [String: Any] {
    if let meta = metadata(vaultId: vaultId) {
      return stateDict(vaultId: vaultId, meta: meta)
    }
    var bundle = try secureRandomData(count: 64)  // fileKey(32) || databaseKey(32)
    defer { bundle.zeroize() }
    let wrapping: String
    if let wrapped = try? wrapWithSecureEnclave(
      vaultId: vaultId, bundle: bundle, requireBiometric: requireBiometric)
    {
      try keychainStore(account: keysAccount(vaultId), data: wrapped, accessControl: nil)
      wrapping = "secure_enclave"
    } else {
      // No Secure Enclave (simulator / very old device): Keychain item carries
      // the access control itself.
      let control = requireBiometric ? try makeAccessControl(biometric: true, privateKey: false) : nil
      try keychainStore(account: keysAccount(vaultId), data: bundle, accessControl: control)
      wrapping = "keychain"
    }
    let meta = Metadata(
      requireBiometric: requireBiometric, wrapping: wrapping,
      createdAt: ISO8601DateFormatter().string(from: Date()),
      domainStateHash: currentDomainStateHash(), invalidated: false)
    try storeMetadata(vaultId: vaultId, meta: meta)
    _ = try? VaultPaths.vaultDirectory(vaultId: vaultId)
    return stateDict(vaultId: vaultId, meta: meta)
  }

  func keyState(vaultId: String) -> [String: Any] {
    guard let meta = metadata(vaultId: vaultId) else {
      return [
        "vaultId": vaultId, "status": "absent", "authRequired": false,
        "enrollmentBound": false, "wrapping": "none",
      ]
    }
    return stateDict(vaultId: vaultId, meta: meta)
  }

  /// Biometric gate + unwrap. Returns a BiometricGateResult dictionary;
  /// expected user outcomes (denied/cancelled/lockout) are results, not errors.
  func unlock(vaultId: String, reason: String) async throws -> [String: Any] {
    guard let meta = metadata(vaultId: vaultId) else {
      throw vaultError("vault_not_found", "Vault has not been created.")
    }
    if meta.invalidated {
      return gateResult("enrollment_changed", method: "none")
    }
    lock.lock()
    let already = unlocked[vaultId] != nil
    lock.unlock()
    if already { return gateResult("authenticated", method: biometryMethod()) }

    // Enrollment-change detection before prompting: a changed domain state
    // means the biometryCurrentSet-bound key can no longer unwrap.
    if meta.requireBiometric, let stored = meta.domainStateHash,
      let current = currentDomainStateHash(), stored != current
    {
      var updated = meta
      updated.invalidated = true
      try? storeMetadata(vaultId: vaultId, meta: updated)
      return gateResult("enrollment_changed", method: biometryMethod())
    }

    let context = LAContext()
    context.localizedReason = reason
    if meta.requireBiometric {
      let gate = await evaluateBiometrics(context: context, reason: reason)
      if gate.status != "authenticated" {
        return gateResult(gate.status, method: biometryMethod())
      }
    }
    do {
      let keys = try unwrap(vaultId: vaultId, meta: meta, context: context)
      lock.lock()
      unlocked[vaultId] = keys
      lock.unlock()
      return gateResult(
        meta.requireBiometric ? "authenticated" : "no_auth_required",
        method: meta.requireBiometric ? biometryMethod() : "none")
    } catch let error as NSError where error.domain == NSOSStatusErrorDomain {
      switch error.code {
      case Int(errSecAuthFailed), Int(errSecUserCanceled):
        return gateResult("denied", method: biometryMethod())
      case Int(errSecItemNotFound):
        throw vaultError("key_not_found", "Wrapped vault key is missing.")
      default:
        // SE/Keychain refusing unwrap after enrollment change surfaces here on
        // some OS versions; treat as invalidation, not a generic failure.
        if meta.requireBiometric {
          var updated = meta
          updated.invalidated = true
          try? storeMetadata(vaultId: vaultId, meta: updated)
          return gateResult("enrollment_changed", method: biometryMethod())
        }
        throw vaultError("key_invalidated", "Vault key could not be unwrapped.")
      }
    }
  }

  func lockVault(vaultId: String) {
    lock.lock()
    if var keys = unlocked.removeValue(forKey: vaultId) { keys.zeroize() }
    lock.unlock()
  }

  /// File key for crypto operations. Auto-unwraps only when the vault does not
  /// require biometrics; otherwise the app must call unlockVault explicitly so
  /// a prompt never appears mid-operation.
  func fileKey(vaultId: String) async throws -> Data {
    lock.lock()
    let cached = unlocked[vaultId]?.fileKey
    lock.unlock()
    if let cached { return cached }
    guard let meta = metadata(vaultId: vaultId) else {
      throw vaultError("vault_not_found", "Vault has not been created.")
    }
    if meta.invalidated {
      throw vaultError("enrollment_changed", "Biometric enrollment changed; vault key invalidated.")
    }
    guard !meta.requireBiometric else {
      throw vaultError("vault_locked", "Vault is locked; unlock with biometrics first.")
    }
    _ = try await unlock(vaultId: vaultId, reason: "Unlock Medora vault")
    lock.lock()
    let key = unlocked[vaultId]?.fileKey
    lock.unlock()
    guard let key else { throw vaultError("vault_locked", "Vault is locked.") }
    return key
  }

  func revealDatabaseKey(vaultId: String, reason: String) async throws -> String {
    let gate = try await unlock(vaultId: vaultId, reason: reason)
    guard let status = gate["status"] as? String,
      status == "authenticated" || status == "no_auth_required"
    else {
      throw vaultError("biometric_denied", "Biometric authentication did not succeed.")
    }
    lock.lock()
    let key = unlocked[vaultId]?.databaseKey
    lock.unlock()
    guard let key else { throw vaultError("vault_locked", "Vault is locked.") }
    return key.hexString
  }

  func destroyVault(vaultId: String) {
    lockVault(vaultId: vaultId)
    keychainDelete(account: keysAccount(vaultId))
    keychainDelete(account: metaAccount(vaultId))
    let query: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrApplicationTag as String: seTag(vaultId),
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
    ]
    SecItemDelete(query as CFDictionary)
  }

  // MARK: - Wrapping

  private func wrapWithSecureEnclave(
    vaultId: String, bundle: Data, requireBiometric: Bool
  ) throws -> Data {
    let accessControl = try makeAccessControl(biometric: requireBiometric, privateKey: true)
    let attributes: [String: Any] = [
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits as String: 256,
      kSecAttrTokenID as String: kSecAttrTokenIDSecureEnclave,
      kSecPrivateKeyAttrs as String: [
        kSecAttrIsPermanent as String: true,
        kSecAttrApplicationTag as String: seTag(vaultId),
        kSecAttrAccessControl as String: accessControl,
      ],
    ]
    var error: Unmanaged<CFError>?
    guard let privateKey = SecKeyCreateRandomKey(attributes as CFDictionary, &error),
      let publicKey = SecKeyCopyPublicKey(privateKey)
    else {
      throw vaultError("unsupported", "Secure Enclave unavailable.")
    }
    let algorithm = SecKeyAlgorithm.eciesEncryptionCofactorVariableIVX963SHA256AESGCM
    guard SecKeyIsAlgorithmSupported(publicKey, .encrypt, algorithm),
      let cipher = SecKeyCreateEncryptedData(
        publicKey, algorithm, bundle as CFData, &error)
    else {
      throw vaultError("unsupported", "Secure Enclave ECIES unavailable.")
    }
    return cipher as Data
  }

  private func unwrap(vaultId: String, meta: Metadata, context: LAContext) throws -> VaultKeys {
    guard let stored = try keychainLoad(account: keysAccount(vaultId), context: context) else {
      throw vaultError("key_not_found", "Wrapped vault key is missing.")
    }
    var bundle: Data
    if meta.wrapping == "secure_enclave" {
      let query: [String: Any] = [
        kSecClass as String: kSecClassKey,
        kSecAttrApplicationTag as String: seTag(vaultId),
        kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
        kSecReturnRef as String: true,
        kSecUseAuthenticationContext as String: context,
      ]
      var item: CFTypeRef?
      let status = SecItemCopyMatching(query as CFDictionary, &item)
      guard status == errSecSuccess, let item else {
        throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
      }
      let privateKey = item as! SecKey
      var error: Unmanaged<CFError>?
      guard
        let plain = SecKeyCreateDecryptedData(
          privateKey, .eciesEncryptionCofactorVariableIVX963SHA256AESGCM,
          stored as CFData, &error)
      else {
        let code = error.map { CFErrorGetCode($0.takeRetainedValue()) } ?? Int(errSecAuthFailed)
        throw NSError(domain: NSOSStatusErrorDomain, code: code)
      }
      bundle = plain as Data
    } else {
      bundle = stored
    }
    defer { bundle.zeroize() }
    guard bundle.count == 64 else {
      throw vaultError("key_invalidated", "Wrapped vault key bundle is malformed.")
    }
    return VaultKeys(
      fileKey: bundle.subdata(in: 0..<32), databaseKey: bundle.subdata(in: 32..<64))
  }

  private func makeAccessControl(biometric: Bool, privateKey: Bool) throws -> SecAccessControl {
    var flags: SecAccessControlCreateFlags = []
    if privateKey { flags.insert(.privateKeyUsage) }
    if biometric { flags.insert(.biometryCurrentSet) }
    var error: Unmanaged<CFError>?
    guard
      let control = SecAccessControlCreateWithFlags(
        nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, flags, &error)
    else {
      throw vaultError("unsupported", "Could not create key access control.")
    }
    return control
  }

  // MARK: - Biometrics

  private func evaluateBiometrics(
    context: LAContext, reason: String
  ) async -> (status: String, method: String) {
    var authError: NSError?
    guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &authError)
    else {
      switch authError?.code {
      case LAError.biometryNotEnrolled.rawValue: return ("not_enrolled", biometryMethod())
      case LAError.biometryLockout.rawValue: return ("lockout", biometryMethod())
      default: return ("unavailable", biometryMethod())
      }
    }
    return await withCheckedContinuation { continuation in
      context.evaluatePolicy(
        .deviceOwnerAuthenticationWithBiometrics, localizedReason: reason
      ) { success, error in
        if success {
          continuation.resume(returning: ("authenticated", self.biometryMethod()))
          return
        }
        switch (error as? LAError)?.code {
        case .userCancel, .systemCancel, .appCancel:
          continuation.resume(returning: ("cancelled", self.biometryMethod()))
        case .biometryLockout:
          continuation.resume(returning: ("lockout", self.biometryMethod()))
        case .biometryNotEnrolled:
          continuation.resume(returning: ("not_enrolled", self.biometryMethod()))
        case .biometryNotAvailable:
          continuation.resume(returning: ("unavailable", self.biometryMethod()))
        default:
          continuation.resume(returning: ("denied", self.biometryMethod()))
        }
      }
    }
  }

  private func biometryMethod() -> String {
    let context = LAContext()
    _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    // .opticID is iOS 17+; the pod deploys to iOS 16.4, so it cannot appear
    // in the switch unguarded.
    if #available(iOS 17.0, *), context.biometryType == .opticID {
      return "optic_id"
    }
    switch context.biometryType {
    case .faceID: return "face_id"
    case .touchID: return "touch_id"
    default: return "none"
    }
  }

  private func currentDomainStateHash() -> String? {
    let context = LAContext()
    guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil),
      let state = context.evaluatedPolicyDomainState
    else { return nil }
    return Data(SHA256.hash(data: state)).hexString
  }

  // MARK: - Keychain storage

  private func keysAccount(_ vaultId: String) -> String { "keys:\(vaultId)" }
  private func metaAccount(_ vaultId: String) -> String { "meta:\(vaultId)" }
  private func seTag(_ vaultId: String) -> Data {
    Data("win.medora.securevault.se.\(Data(SHA256.hash(data: Data(vaultId.utf8))).hexString)".utf8)
  }

  private func keychainStore(account: String, data: Data, accessControl: SecAccessControl?) throws {
    keychainDelete(account: account)
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecValueData as String: data,
    ]
    if let accessControl {
      query[kSecAttrAccessControl as String] = accessControl
    } else {
      // ThisDeviceOnly: never in iCloud Keychain, never in device backups.
      query[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    }
    let status = SecItemAdd(query as CFDictionary, nil)
    guard status == errSecSuccess else {
      throw vaultError("io_error", "Keychain store failed.")
    }
  }

  private func keychainLoad(account: String, context: LAContext?) throws -> Data? {
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    if let context { query[kSecUseAuthenticationContext as String] = context }
    var item: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &item)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess else {
      throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
    }
    return item as? Data
  }

  private func keychainDelete(account: String) {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
    ]
    SecItemDelete(query as CFDictionary)
  }

  private func metadata(vaultId: String) -> Metadata? {
    // keychainLoad returns Data? and throws; `try?` flattens Data?? to Data?,
    // so a single binding unwraps it (a second `let data` would bind the
    // already-unwrapped Data and fail to compile).
    guard let data = try? keychainLoad(account: metaAccount(vaultId), context: nil)
    else { return nil }
    return try? JSONDecoder().decode(Metadata.self, from: data)
  }

  private func storeMetadata(vaultId: String, meta: Metadata) throws {
    let data = try JSONEncoder().encode(meta)
    try keychainStore(account: metaAccount(vaultId), data: data, accessControl: nil)
  }

  private func stateDict(vaultId: String, meta: Metadata) -> [String: Any] {
    lock.lock()
    let isUnlocked = unlocked[vaultId] != nil
    lock.unlock()
    return [
      "vaultId": vaultId,
      "status": meta.invalidated ? "invalidated" : (isUnlocked ? "unlocked" : "locked"),
      "authRequired": meta.requireBiometric,
      "enrollmentBound": meta.requireBiometric,
      "wrapping": meta.wrapping,
      "createdAt": meta.createdAt,
    ]
  }

  private func gateResult(_ status: String, method: String) -> [String: Any] {
    ["status": status, "method": method]
  }
}
