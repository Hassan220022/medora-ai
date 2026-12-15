import Foundation

/// Events emitted to JS. Names/payloads match the `EngineEvent` contract
/// union exactly; the Expo module converts these to dictionaries.
enum EngineEvent: Sendable {
  case downloadProgress(modelId: String, receivedBytes: Int64, totalBytes: Int64)
  case engineState(String)
  case tokenBatch(requestId: String, text: String)
  case inferenceComplete(requestId: String, finishReason: String)
  case inferenceError(requestId: String, code: String, message: String)
  case thermalWarning(state: String)
  case memoryWarning

  var name: String {
    switch self {
    case .downloadProgress: return "downloadProgress"
    case .engineState: return "engineState"
    case .tokenBatch: return "tokenBatch"
    case .inferenceComplete: return "inferenceComplete"
    case .inferenceError: return "inferenceError"
    case .thermalWarning: return "thermalWarning"
    case .memoryWarning: return "memoryWarning"
    }
  }

  var payload: [String: Any] {
    switch self {
    case let .downloadProgress(modelId, receivedBytes, totalBytes):
      return ["type": name, "modelId": modelId, "receivedBytes": receivedBytes, "totalBytes": totalBytes]
    case let .engineState(state):
      return ["type": name, "state": state]
    case let .tokenBatch(requestId, text):
      return ["type": name, "requestId": requestId, "text": text]
    case let .inferenceComplete(requestId, finishReason):
      return ["type": name, "requestId": requestId, "finishReason": finishReason]
    case let .inferenceError(requestId, code, message):
      return ["type": name, "requestId": requestId, "code": code, "message": message]
    case let .thermalWarning(state):
      return ["type": name, "state": state]
    case .memoryWarning:
      return ["type": name]
    }
  }
}

struct EngineConfigInput: Sendable {
  let modelId: String
  let backend: String
  let contextTokens: Int
  let maxOutputTokens: Int
  let temperature: Double
  let thinkingEnabled: Bool

  init(dictionary: [String: Any]) throws {
    guard let modelId = dictionary["modelId"] as? String else {
      throw EngineNativeError(code: "invalid_input", message: "modelId is required.")
    }
    try ModelStore.assertValidModelId(modelId)
    let backend = dictionary["backend"] as? String ?? "gpu"
    guard ["cpu", "gpu", "tpu"].contains(backend) else {
      throw EngineNativeError(code: "invalid_input", message: "backend must be cpu, gpu or tpu.")
    }
    let contextTokens = (dictionary["contextTokens"] as? NSNumber)?.intValue ?? 8192
    guard contextTokens == 4096 || contextTokens == 8192 else {
      throw EngineNativeError(code: "invalid_input", message: "contextTokens must be 4096 or 8192.")
    }
    let maxOutputTokens = (dictionary["maxOutputTokens"] as? NSNumber)?.intValue ?? 1024
    guard (64...4096).contains(maxOutputTokens) else {
      throw EngineNativeError(code: "invalid_input", message: "maxOutputTokens out of range.")
    }
    let temperature = (dictionary["temperature"] as? NSNumber)?.doubleValue ?? 0.2
    guard (0.0...1.0).contains(temperature) else {
      throw EngineNativeError(code: "invalid_input", message: "temperature out of range.")
    }
    self.modelId = modelId
    self.backend = backend
    self.contextTokens = contextTokens
    self.maxOutputTokens = maxOutputTokens
    self.temperature = temperature
    self.thinkingEnabled = dictionary["thinkingEnabled"] as? Bool ?? false
  }
}

struct InferenceRequestInput: Sendable {
  let requestId: String
  let sessionId: String
  let patientScope: String
  let policyId: String
  let systemPrompt: String
  let userPrompt: String
  let imagePaths: [String]
  let audioPath: String?
  let toolNames: [String]

  static let allowedTools: Set<String> = [
    "search_documents", "get_profile", "get_history", "retrieve_reference",
    "extract_observations", "compare_observations", "draft_visit_questions",
    "draft_note",
  ]

  init(dictionary: [String: Any]) throws {
    func requiredString(_ key: String) throws -> String {
      guard let value = dictionary[key] as? String, !value.isEmpty else {
        throw EngineNativeError(code: "invalid_input", message: "\(key) is required.")
      }
      return value
    }
    self.requestId = try requiredString("requestId")
    guard UUID(uuidString: requestId) != nil else {
      throw EngineNativeError(code: "invalid_input", message: "requestId must be a UUID.")
    }
    self.sessionId = try requiredString("sessionId")
    self.patientScope = try requiredString("patientScope")
    self.policyId = try requiredString("policyId")
    self.systemPrompt = dictionary["systemPrompt"] as? String ?? ""
    guard systemPrompt.count <= 12_000 else {
      throw EngineNativeError(code: "invalid_input", message: "systemPrompt exceeds the maximum length.")
    }
    self.userPrompt = try requiredString("userPrompt")
    guard userPrompt.count <= 24_000 else {
      throw EngineNativeError(code: "invalid_input", message: "userPrompt exceeds the maximum length.")
    }
    self.imagePaths = dictionary["imagePaths"] as? [String] ?? []
    guard imagePaths.count <= 4 else {
      throw EngineNativeError(code: "invalid_input", message: "imagePaths exceeds the maximum count.")
    }
    for path in imagePaths { try Self.assertSandboxPath(path) }
    self.audioPath = dictionary["audioPath"] as? String
    if let audioPath { try Self.assertSandboxPath(audioPath) }
    self.toolNames = dictionary["toolNames"] as? [String] ?? []
    guard toolNames.count <= 8, toolNames.allSatisfy({ Self.allowedTools.contains($0) }) else {
      throw EngineNativeError(code: "invalid_input", message: "toolNames contains a non-allowlisted tool.")
    }
  }

  /// Sandbox paths only: no base64/remote media, no traversal, and the
  /// canonicalised path must stay inside the app container (PRD §4).
  static func assertSandboxPath(_ rawPath: String) throws {
    let path = rawPath.hasPrefix("file://") ? String(rawPath.dropFirst("file://".count)) : rawPath
    let lowered = path.lowercased()
    guard
      path.hasPrefix("/"),
      !lowered.hasPrefix("data:"),
      !lowered.hasPrefix("http:"),
      !lowered.hasPrefix("https:"),
      !path.split(separator: "/").contains("..")
    else {
      throw EngineNativeError(code: "invalid_input", message: "Media must be a sandbox file path.")
    }
    let canonical = URL(fileURLWithPath: path).standardizedFileURL.path
    let home = URL(fileURLWithPath: NSHomeDirectory()).standardizedFileURL.path
    guard canonical == home || canonical.hasPrefix(home + "/") else {
      throw EngineNativeError(code: "invalid_input", message: "Media path is outside the app sandbox.")
    }
    guard FileManager.default.fileExists(atPath: canonical) else {
      throw EngineNativeError(code: "invalid_input", message: "Media file does not exist.")
    }
  }
}

private struct Session {
  let patientScope: String
  let policyId: String
  var conversation: LiteRTLMConversationHandle?
  var systemPrompt: String?
}

/// Serialized owner of the single native engine (PRD §4: native code owns
/// the engine, serialized requests, resource cleanup, file handles).
/// One active generation at a time; the JS bridge queues FIFO, and this
/// actor rejects overlap as a second line of defence.
actor EngineActor {
  typealias EventSink = @Sendable (EngineEvent) -> Void

  private let emit: EventSink
  private var store: ModelStore?
  private var engine: LiteRTLMEngineHandle?
  private var loadedConfig: EngineConfigInput?
  private var sessions: [String: Session] = [:]
  private var activeRequestId: String?
  private var activeConversation: LiteRTLMConversationHandle?
  private var cancelledRequestIds: Set<String> = []
  private var terminalRequestIds: Set<String> = []
  private(set) var state: String = "absent"

  init(emit: @escaping EventSink) {
    self.emit = emit
  }

  private func setState(_ next: String) {
    guard state != next else { return }
    state = next
    emit(.engineState(next))
  }

  private func modelStore() throws -> ModelStore {
    if let store { return store }
    let created = try ModelStore()
    store = created
    return created
  }

  func probe() -> DeviceCapabilitiesSnapshot {
    let snapshot = DeviceProbe.probe()
    if snapshot.certifiedProfile == "unsupported" {
      setState("unsupported")
    } else if state == "unsupported" {
      setState("absent")
    }
    return snapshot
  }

  /// Verify-only install (download lives in the sibling module). Emits
  /// verifying -> ready, or absent/error on typed failure.
  func install(modelId: String) throws -> InstalledModelMetadata {
    setState("verifying")
    do {
      let metadata = try modelStore().verifyInstalled(modelId: modelId)
      setState("ready")
      return metadata
    } catch let error as EngineNativeError {
      setState(error.code == "offline_asset_unavailable" ? "absent" : "error")
      throw error
    } catch {
      setState("error")
      throw EngineNativeError(code: "runtime_failure", message: "Model verification failed.")
    }
  }

  func load(config: EngineConfigInput) async throws {
    let snapshot = DeviceProbe.probe()
    guard snapshot.certifiedProfile != "unsupported" else {
      setState("unsupported")
      throw EngineNativeError(code: "unsupported_device", message: "Device does not meet on-device AI requirements.")
    }
    guard snapshot.thermalState != "critical" else {
      throw EngineNativeError(code: "thermal_limit", message: "Device is too warm to load the model.")
    }
    if config.backend == "gpu" && !snapshot.gpuSupported {
      throw EngineNativeError(code: "unsupported_device", message: "GPU backend is not available on this device.")
    }
    // Reloading the same config is a no-op; a different config unloads first.
    if engine != nil, let loadedConfig,
       loadedConfig.modelId == config.modelId,
       loadedConfig.backend == config.backend,
       loadedConfig.contextTokens == config.contextTokens,
       loadedConfig.thinkingEnabled == config.thinkingEnabled {
      self.loadedConfig = config
      return
    }
    await unloadInternal(nextState: "ready")

    let store = try modelStore()
    let modelURL = try store.resolvedModelURL(modelId: config.modelId)
    let cacheURL = try store.cacheDirectory(modelId: config.modelId)

    setState("loading")
    do {
      engine = try await LiteRTLMAdapter.makeEngine(
        config: AdapterEngineConfig(
          modelPath: modelURL.path,
          backend: config.backend,
          contextTokens: config.contextTokens,
          cacheDirectory: cacheURL.path,
          thinkingEnabled: config.thinkingEnabled
        )
      )
      loadedConfig = config
      setState("running")
    } catch let error as EngineNativeError {
      engine = nil
      loadedConfig = nil
      setState("error")
      throw error
    } catch {
      engine = nil
      loadedConfig = nil
      setState("error")
      throw EngineNativeError(code: "runtime_failure", message: "Model failed to load.")
    }
  }

  func createSession(patientScope: String, policyId: String) throws -> String {
    guard engine != nil else {
      throw EngineNativeError(code: "runtime_failure", message: "Engine is not loaded.")
    }
    guard !patientScope.isEmpty, !policyId.isEmpty else {
      throw EngineNativeError(code: "invalid_input", message: "patientScope and policyId are required.")
    }
    let sessionId = UUID().uuidString
    sessions[sessionId] = Session(patientScope: patientScope, policyId: policyId)
    return sessionId
  }

  /// Accept a generation and stream asynchronously. Returns as soon as the
  /// request is accepted; tokens/completion arrive as events. Exactly one
  /// terminal event (complete or error) is emitted per requestId.
  func generate(request: InferenceRequestInput) throws -> String {
    guard let engine, let loadedConfig else {
      throw EngineNativeError(code: "runtime_failure", message: "Engine is not loaded.")
    }
    guard activeRequestId == nil else {
      throw EngineNativeError(code: "runtime_failure", message: "Another request is already running.")
    }
    guard let session = sessions[request.sessionId] else {
      throw EngineNativeError(code: "invalid_input", message: "Unknown or closed sessionId.")
    }
    guard session.patientScope == request.patientScope, session.policyId == request.policyId else {
      throw EngineNativeError(code: "invalid_input", message: "Request scope does not match its session.")
    }
    if !request.toolNames.isEmpty && !loadedConfig.thinkingEnabled {
      throw EngineNativeError(code: "invalid_input", message: "Tool calling requires thinking to be enabled.")
    }
    if DeviceProbe.probe().thermalState == "critical" {
      throw EngineNativeError(code: "thermal_limit", message: "Device is too warm for inference.")
    }

    activeRequestId = request.requestId
    terminalRequestIds.remove(request.requestId)
    cancelledRequestIds.remove(request.requestId)

    Task { [weak self] in
      guard let self else { return }
      await self.runGeneration(
        request: request,
        engine: engine,
        loadedConfig: loadedConfig,
        session: session
      )
    }
    // Conversation caching is written back in runGeneration via
    // storeConversation (system prompt is fixed per vendor conversation).
    return request.requestId
  }

  private func runGeneration(
    request: InferenceRequestInput,
    engine: LiteRTLMEngineHandle,
    loadedConfig: EngineConfigInput,
    session: Session
  ) async {
    var buffer = ""
    var lastFlush = Date()
    var emittedChars = 0
    // Rough guard against runaway output; the runtime enforces token caps,
    // this bounds bridge traffic if it does not.
    let maxChars = loadedConfig.maxOutputTokens * 8

    func flush(force: Bool) {
      guard !buffer.isEmpty else { return }
      let elapsed = Date().timeIntervalSince(lastFlush)
      // Batch token callbacks: ~50 ms or 16 chars (PRD §4).
      guard force || buffer.count >= 16 || elapsed >= 0.05 else { return }
      emit(.tokenBatch(requestId: request.requestId, text: buffer))
      buffer = ""
      lastFlush = Date()
    }

    do {
      let conversation: LiteRTLMConversationHandle
      if let existing = session.conversation, session.systemPrompt == request.systemPrompt {
        conversation = existing
      } else {
        session.conversation?.close()
        conversation = try await engine.makeConversation(
          systemPrompt: request.systemPrompt,
          temperature: loadedConfig.temperature
        )
        storeConversation(conversation, systemPrompt: request.systemPrompt, sessionId: request.sessionId)
      }
      activeConversation = conversation

      let adapterRequest = AdapterRequest(
        systemPrompt: request.systemPrompt,
        userPrompt: request.userPrompt,
        imagePaths: request.imagePaths.map { Self.stripFileScheme($0) },
        audioPath: request.audioPath.map { Self.stripFileScheme($0) },
        toolNames: request.toolNames,
        maxOutputTokens: loadedConfig.maxOutputTokens,
        temperature: loadedConfig.temperature
      )

      for try await chunk in conversation.stream(adapterRequest) {
        if cancelledRequestIds.contains(request.requestId) {
          conversation.cancel()
          break
        }
        switch chunk {
        case .thought:
          continue // Thinking traces never leave native code.
        case let .text(text):
          buffer += text
          emittedChars += text.count
          if emittedChars >= maxChars {
            conversation.cancel()
            flush(force: true)
            finish(requestId: request.requestId, reason: "length")
            return
          }
          flush(force: false)
        }
      }
      flush(force: true)
      finish(
        requestId: request.requestId,
        reason: cancelledRequestIds.contains(request.requestId) ? "cancelled" : "stop"
      )
    } catch let error as EngineNativeError {
      flush(force: true)
      fail(requestId: request.requestId, code: error.code, message: error.message)
    } catch {
      flush(force: true)
      if cancelledRequestIds.contains(request.requestId) {
        finish(requestId: request.requestId, reason: "cancelled")
      } else {
        fail(requestId: request.requestId, code: "runtime_failure", message: "Inference failed.")
      }
    }
  }

  private func storeConversation(
    _ conversation: LiteRTLMConversationHandle,
    systemPrompt: String,
    sessionId: String
  ) {
    guard var session = sessions[sessionId] else {
      conversation.close()
      return
    }
    session.conversation = conversation
    session.systemPrompt = systemPrompt
    sessions[sessionId] = session
  }

  private func finish(requestId: String, reason: String) {
    guard terminalRequestIds.insert(requestId).inserted else { return }
    if activeRequestId == requestId {
      activeRequestId = nil
      activeConversation = nil
    }
    cancelledRequestIds.remove(requestId)
    emit(.inferenceComplete(requestId: requestId, finishReason: reason))
  }

  private func fail(requestId: String, code: String, message: String) {
    guard terminalRequestIds.insert(requestId).inserted else { return }
    if activeRequestId == requestId {
      activeRequestId = nil
      activeConversation = nil
    }
    cancelledRequestIds.remove(requestId)
    emit(.inferenceError(requestId: requestId, code: code, message: message))
  }

  func cancel(requestId: String) {
    guard activeRequestId == requestId else { return } // stale cancel: no-op
    cancelledRequestIds.insert(requestId)
    activeConversation?.cancel()
  }

  func closeSession(sessionId: String) {
    guard let session = sessions.removeValue(forKey: sessionId) else { return }
    session.conversation?.close()
  }

  func unload() async {
    await unloadInternal(nextState: engine == nil && loadedConfig == nil ? state : "ready")
  }

  /// Release on patient change / logout / memory warning (PRD §4).
  private func unloadInternal(nextState: String) async {
    if let activeRequestId {
      cancelledRequestIds.insert(activeRequestId)
      activeConversation?.cancel()
      finish(requestId: activeRequestId, reason: "cancelled")
    }
    for session in sessions.values {
      session.conversation?.close()
    }
    sessions.removeAll()
    engine?.close()
    engine = nil
    loadedConfig = nil
    activeConversation = nil
    setState(nextState)
  }

  func remove(modelId: String) async throws {
    if loadedConfig?.modelId == modelId {
      await unloadInternal(nextState: "ready")
    }
    try modelStore().remove(modelId: modelId)
    setState("absent")
  }

  // MARK: - Platform pressure handlers (wired by MedgemmaModule)

  func handleMemoryWarning() async {
    emit(.memoryWarning)
    // Free the ~4-5 GB working set before jetsam does it for us.
    await unloadInternal(nextState: "suspended")
  }

  func handleThermalChange() {
    let thermal = DeviceProbe.thermalStateString(ProcessInfo.processInfo.thermalState)
    if thermal == "serious" || thermal == "critical" {
      emit(.thermalWarning(state: thermal))
    }
    if thermal == "critical", let activeRequestId {
      cancelledRequestIds.insert(activeRequestId)
      activeConversation?.cancel()
    }
  }

  private static func stripFileScheme(_ path: String) -> String {
    path.hasPrefix("file://") ? String(path.dropFirst("file://".count)) : path
  }
}
