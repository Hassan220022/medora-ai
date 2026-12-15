import ExpoModulesCore
import Foundation
import UIKit

/// Expo bridge for MedoraModelDownload. All heavy lifting lives in
/// DownloadManager / ModelStore / ManifestVerifier; this file only converts
/// between JS values and native types and maps failures to coded exceptions
/// whose `code` is a stable EngineErrorCode.
///
/// SDK 58 note: AsyncFunction closures must be `async throws -> R` (the
/// concurrent overload). The legacy `(args..., promise: Promise) -> Void`
/// shape matches multiple generic overloads and made the Swift type
/// checker explode ("failed to produce diagnostic for expression"), so
/// every function below returns its value / throws instead. Keep return
/// types explicit and dictionary literals assigned to typed variables.
public class ModelDownloadModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MedoraModelDownload")

    Events("downloadProgress", "downloadStateChanged")

    OnCreate {
      DownloadManager.shared.onProgress = { [weak self] modelId, received, total in
        let payload: [String: Any] = [
          "modelId": modelId,
          "receivedBytes": received,
          "totalBytes": total,
        ]
        self?.sendEvent("downloadProgress", payload)
      }
      DownloadManager.shared.onStateChanged = { [weak self] state in
        let payload: [String: Any] = ["state": state]
        self?.sendEvent("downloadStateChanged", payload)
      }
    }

    OnDestroy {
      DownloadManager.shared.onProgress = nil
      DownloadManager.shared.onStateChanged = nil
    }

    AsyncFunction("verifyManifestSignature") {
      (canonicalPayload: String, signatureBase64: String) async throws -> Bool in
      do {
        let verified: Bool = try ManifestVerifier.verify(
          canonicalPayload: canonicalPayload, signatureBase64: signatureBase64)
        return verified
      } catch {
        throw Self.codedException(error)
      }
    }

    AsyncFunction("getReleaseKeyStatus") { () async -> [String: Any] in
      var payload: [String: Any] = [:]
      payload["isPlaceholder"] = ManifestVerifier.isPlaceholderKey
      if let fingerprint: String = ManifestVerifier.keyFingerprintSha256 {
        payload["fingerprintSha256"] = fingerprint
      } else {
        payload["fingerprintSha256"] = NSNull()
      }
      return payload
    }

    AsyncFunction("getFreeStorageBytes") { () async -> Int64 in
      let bytes: Int64 = ModelStore.shared.freeStorageBytes()
      return bytes
    }

    AsyncFunction("startDownload") {
      (manifestJson: String, canonicalPayload: String, optionsJson: String)
        async throws -> [String: Any] in
      do {
        let manifest: ModelManifestData = try Self.decode(
          ModelManifestData.self, from: manifestJson)
        let options: DownloadOptionsData = try Self.decode(
          DownloadOptionsData.self, from: optionsJson)
        let record: InstalledRecordData = try await DownloadManager.shared.start(
          manifest: manifest, canonicalPayload: canonicalPayload, options: options)
        let payload: [String: Any] = record.asDictionary()
        return payload
      } catch {
        throw Self.codedException(error)
      }
    }

    AsyncFunction("resumeDownload") {
      (modelId: String, optionsJson: String) async throws -> [String: Any] in
      do {
        let options: DownloadOptionsData = try Self.decode(
          DownloadOptionsData.self, from: optionsJson)
        let record: InstalledRecordData = try await DownloadManager.shared.resume(
          modelId: modelId, options: options)
        let payload: [String: Any] = record.asDictionary()
        return payload
      } catch {
        throw Self.codedException(error)
      }
    }

    AsyncFunction("pauseDownload") { (modelId: String) async in
      DownloadManager.shared.pause(modelId: modelId)
    }

    AsyncFunction("cancelDownload") { (modelId: String) async in
      DownloadManager.shared.cancel(modelId: modelId)
    }

    AsyncFunction("discardDownload") { (modelId: String) async in
      DownloadManager.shared.discard(modelId: modelId)
    }

    AsyncFunction("removeModel") { (modelId: String) async in
      DownloadManager.shared.discard(modelId: modelId)
      ModelStore.shared.removeModel(modelId: modelId)
    }

    AsyncFunction("getInstalledModel") {
      (modelId: String) async -> [String: Any]? in
      let record: InstalledRecordData? = ModelStore.shared.installedModel(modelId: modelId)
      guard let record else { return nil }
      let payload: [String: Any] = record.asDictionary()
      return payload
    }

    AsyncFunction("listInstalledModels") { () async -> [[String: Any]] in
      let records: [InstalledRecordData] = ModelStore.shared.listInstalledModels()
      var payload: [[String: Any]] = []
      payload.reserveCapacity(records.count)
      for record in records {
        payload.append(record.asDictionary())
      }
      return payload
    }

    AsyncFunction("rollback") {
      (modelId: String, runtimeVersion: String) async throws -> [String: Any] in
      do {
        let record: InstalledRecordData = try ModelStore.shared.rollback(
          modelId: modelId, runtimeVersion: runtimeVersion)
        let payload: [String: Any] = record.asDictionary()
        return payload
      } catch {
        throw Self.codedException(error)
      }
    }

    AsyncFunction("applyRevocation") {
      (manifestJson: String, canonicalPayload: String) async throws -> [String: Any]? in
      do {
        let manifest: ModelManifestData = try Self.decode(
          ModelManifestData.self, from: manifestJson)
        try ManifestVerifier.verifyAndBind(
          manifest: manifest, canonicalPayload: canonicalPayload)
        // If a revoked revision is mid-download, stop the transfer too.
        if manifest.revoked {
          DownloadManager.shared.discard(modelId: manifest.modelId)
        }
        let record: InstalledRecordData? = try ModelStore.shared.applyRevocation(
          manifest: manifest)
        guard let record else { return nil }
        let payload: [String: Any] = record.asDictionary()
        return payload
      } catch {
        throw Self.codedException(error)
      }
    }

    AsyncFunction("getDownloadState") {
      (modelId: String) async -> [String: Any] in
      let payload: [String: Any] = DownloadManager.shared.downloadState(modelId: modelId)
      return payload
    }
  }

  private static func decode<T: Decodable>(_ type: T.Type, from json: String) throws -> T {
    guard let data = json.data(using: .utf8) else {
      throw ModelDownloadFailure.invalidInput("Malformed JSON passed to native module.")
    }
    do {
      return try JSONDecoder().decode(type, from: data)
    } catch {
      throw ModelDownloadFailure.invalidInput(
        "Could not decode \(String(describing: type)): \(error.localizedDescription)")
    }
  }

  private static func codedException(_ error: Error) -> Exception {
    if let failure = error as? ModelDownloadFailure {
      return Exception(name: failure.code, description: failure.message, code: failure.code)
    }
    if let exception = error as? Exception {
      return exception
    }
    return Exception(
      name: "runtime_failure", description: error.localizedDescription, code: "runtime_failure")
  }
}

/// Forwards the background URLSession relaunch to DownloadManager so chunk
/// completion events are delivered (and the system completion handler is
/// called) after the OS wakes the app for finished transfers.
public class ModelDownloadAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication,
    handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    guard identifier == DownloadManager.backgroundIdentifier else {
      completionHandler()
      return
    }
    DownloadManager.shared.backgroundCompletionHandler = completionHandler
    DownloadManager.shared.reattachBackgroundSession()
  }
}
