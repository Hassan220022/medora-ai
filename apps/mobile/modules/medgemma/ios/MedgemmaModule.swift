import ExpoModulesCore
import Foundation
import UIKit

/// Expo module definition for the Medora on-device MedGemma engine.
/// Function/event names match the `MedicalEngine` / `EngineEvent` contract
/// in `packages/contracts` exactly. All real work is serialized in
/// `EngineActor`; vendor calls are isolated in `LiteRTLMAdapter.swift`.
///
/// VERIFY AT DEVICE SPIKE: Expo Modules API async `AsyncFunction` overload
/// and thrown-error propagation (the JS bridge recovers the contract error
/// code from the `"<code>: <message>"` description prefix if Expo does not
/// preserve a structured code).
public final class MedgemmaModule: Module {
  private var actor: EngineActor?
  private var observers: [NSObjectProtocol] = []

  private func engineActor() -> EngineActor {
    if let actor { return actor }
    let created = EngineActor { [weak self] event in
      self?.sendEvent(event.name, event.payload)
    }
    actor = created
    registerPressureObservers(for: created)
    return created
  }

  private func registerPressureObservers(for actor: EngineActor) {
    let center = NotificationCenter.default
    observers.append(
      center.addObserver(
        forName: UIApplication.didReceiveMemoryWarningNotification,
        object: nil,
        queue: nil
      ) { _ in
        Task { await actor.handleMemoryWarning() }
      }
    )
    observers.append(
      center.addObserver(
        forName: ProcessInfo.thermalStateDidChangeNotification,
        object: nil,
        queue: nil
      ) { _ in
        Task { await actor.handleThermalChange() }
      }
    )
    // Backgrounding does not promise continued inference (PRD §4); the app
    // layer cancels/unloads on patient change and logout. A long background
    // suspension is handled by the OS reclaiming memory, after which the
    // next load() re-verifies the asset before use.
  }

  public func definition() -> ModuleDefinition {
    Name("Medgemma")

    Events(
      "downloadProgress",
      "engineState",
      "tokenBatch",
      "inferenceComplete",
      "inferenceError",
      "thermalWarning",
      "memoryWarning"
    )

    AsyncFunction("probe") { () async -> [String: Any] in
      await self.engineActor().probe().dictionary
    }

    AsyncFunction("install") { (modelId: String) async throws -> [String: Any] in
      try await self.engineActor().install(modelId: modelId).dictionary
    }

    AsyncFunction("load") { (config: [String: Any]) async throws in
      try await self.engineActor().load(config: EngineConfigInput(dictionary: config))
    }

    AsyncFunction("createSession") { (patientScope: String, policyId: String) async throws -> String in
      try await self.engineActor().createSession(patientScope: patientScope, policyId: policyId)
    }

    AsyncFunction("generate") { (request: [String: Any]) async throws -> [String: Any] in
      let requestId = try await self.engineActor().generate(
        request: InferenceRequestInput(dictionary: request)
      )
      return ["requestId": requestId]
    }

    AsyncFunction("cancel") { (requestId: String) async in
      await self.engineActor().cancel(requestId: requestId)
    }

    AsyncFunction("closeSession") { (sessionId: String) async in
      await self.engineActor().closeSession(sessionId: sessionId)
    }

    AsyncFunction("unload") { () async in
      await self.engineActor().unload()
    }

    AsyncFunction("remove") { (modelId: String) async throws in
      try await self.engineActor().remove(modelId: modelId)
    }

    OnDestroy {
      for observer in self.observers {
        NotificationCenter.default.removeObserver(observer)
      }
      self.observers.removeAll()
      if let actor = self.actor {
        Task { await actor.unload() }
      }
      self.actor = nil
    }
  }
}
