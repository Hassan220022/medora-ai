import ExpoModulesCore
import Foundation
import UIKit

/// Expo bridge for MedoraModelDownload. All heavy lifting lives in
/// DownloadManager / ModelStore / ManifestVerifier; this file only converts
/// between JS values and native types and maps failures to coded exceptions
/// whose `code` is a stable EngineErrorCode.
public class ModelDownloadModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MedoraModelDownload")

    Events("downloadProgress", "downloadStateChanged")

    OnCreate {
      DownloadManager.shared.onProgress = { [weak self] modelId, received, total in
        self?.sendEvent(
          "downloadProgress",
          [
            "modelId": modelId,
            "receivedBytes": received,
            "totalBytes": total,
          ])
      }
      DownloadManager.shared.onStateChanged = { [weak self] state in
        self?.sendEvent("downloadStateChanged", ["state": state])
      }
    }

    OnDestroy {
      DownloadManager.shared.onProgress = nil
      DownloadManager.shared.onStateChanged = nil
    }

    AsyncFunction("verifyManifestSignature") {
      (canonicalPayload: String, signatureBase64: String, promise: Promise) -> Void in
      do {
        promise.resolve(
          try ManifestVerifier.verify(
            canonicalPayload: canonicalPayload, signatureBase64: signatureBase64))
      } catch {
        promise.reject(Self.codedException(error))
      }
    }

    AsyncFunction("getReleaseKeyStatus") { (promise: Promise) -> Void in
      promise.resolve([
        "isPlaceholder": ManifestVerifier.isPlaceholderKey,
        "fingerprintSha256": ManifestVerifier.keyFingerprintSha256 ?? NSNull(),
      ])
    }

    AsyncFunction("getFreeStorageBytes") { (promise: Promise) -> Void in
      promise.resolve(ModelStore.shared.freeStorageBytes())
    }

    AsyncFunction("startDownload") {
      (manifestJson: String, canonicalPayload: String, optionsJson: String,
        promise: Promise) -> Void in
      Task {
        do {
          let manifest = try Self.decode(ModelManifestData.self, from: manifestJson)
          let options = try Self.decode(DownloadOptionsData.self, from: optionsJson)
          let record = try await DownloadManager.shared.start(
            manifest: manifest, canonicalPayload: canonicalPayload, options: options)
          promise.resolve(record.asDictionary())
        } catch {
          promise.reject(Self.codedException(error))
        }
      }
    }

    AsyncFunction("resumeDownload") {
      (modelId: String, optionsJson: String, promise: Promise) -> Void in
      Task {
        do {
          let options = try Self.decode(DownloadOptionsData.self, from: optionsJson)
          let record = try await DownloadManager.shared.resume(
            modelId: modelId, options: options)
          promise.resolve(record.asDictionary())
        } catch {
          promise.reject(Self.codedException(error))
        }
      }
    }

    AsyncFunction("pauseDownload") { (modelId: String, promise: Promise) -> Void in
      DownloadManager.shared.pause(modelId: modelId)
      promise.resolve(nil)
    }

    AsyncFunction("cancelDownload") { (modelId: String, promise: Promise) -> Void in
      DownloadManager.shared.cancel(modelId: modelId)
      promise.resolve(nil)
    }

    AsyncFunction("discardDownload") { (modelId: String, promise: Promise) -> Void in
      DownloadManager.shared.discard(modelId: modelId)
      promise.resolve(nil)
    }

    AsyncFunction("removeModel") { (modelId: String, promise: Promise) -> Void in
      DownloadManager.shared.discard(modelId: modelId)
      ModelStore.shared.removeModel(modelId: modelId)
      promise.resolve(nil)
    }

    AsyncFunction("getInstalledModel") { (modelId: String, promise: Promise) -> Void in
      promise.resolve(ModelStore.shared.installedModel(modelId: modelId)?.asDictionary())
    }

    AsyncFunction("listInstalledModels") { (promise: Promise) -> Void in
      promise.resolve(
        ModelStore.shared.listInstalledModels().map { $0.asDictionary() })
    }

    AsyncFunction("rollback") {
      (modelId: String, runtimeVersion: String, promise: Promise) -> Void in
      do {
        let record = try ModelStore.shared.rollback(
          modelId: modelId, runtimeVersion: runtimeVersion)
        promise.resolve(record.asDictionary())
      } catch {
        promise.reject(Self.codedException(error))
      }
    }

    AsyncFunction("applyRevocation") {
      (manifestJson: String, canonicalPayload: String, promise: Promise) -> Void in
      do {
        let manifest = try Self.decode(ModelManifestData.self, from: manifestJson)
        try ManifestVerifier.verifyAndBind(
          manifest: manifest, canonicalPayload: canonicalPayload)
        // If a revoked revision is mid-download, stop the transfer too.
        if manifest.revoked {
          DownloadManager.shared.discard(modelId: manifest.modelId)
        }
        let record = try ModelStore.shared.applyRevocation(manifest: manifest)
        promise.resolve(record?.asDictionary())
      } catch {
        promise.reject(Self.codedException(error))
      }
    }

    AsyncFunction("getDownloadState") { (modelId: String, promise: Promise) -> Void in
      promise.resolve(DownloadManager.shared.downloadState(modelId: modelId))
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
