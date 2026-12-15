import Foundation

// MARK: - Adapter boundary
//
// ALL LiteRT-LM vendor API usage lives in this file. The rest of the module
// talks only to the protocols below, so if the vendor surface differs from
// what is written here, the fix is contained to this file.
//
// VERIFY AT DEVICE SPIKE (PRD §4 refs [1] MedGemma/LiteRT-LM >= 0.20.1 and
// [5] LiteRTLM Swift package via SPM; vendor docs: LiteRT-LM Swift guide):
// - `EngineConfig(modelPath:backend:maxNumTokens:cacheDir:)` throwing init,
//   `Backend.gpu/.cpu` cases (TPU/NPU is Android/Pixel-only, see below).
// - `Engine(engineConfig:)`, `engine.initialize() async throws`,
//   `engine.createConversation(with:)`.
// - `ConversationConfig(systemMessage:samplerConfig:)` and
//   `SamplerConfig(topK:topP:temperature:)`.
// - `Message(contents:)` with `.text/.imageFile/.audioFile` content cases,
//   `conversation.sendMessageStream(_:)` returning an async sequence of
//   message chunks with `toString`, and a `channels` dictionary carrying
//   the thinking trace under a "thought" key.
// - Whether the vendor exposes an explicit cancel (e.g. `cancelProcess()`);
//   until confirmed, cancellation cancels the Swift Task consuming the
//   stream, which must be proven on-device to stop generation promptly.
// No simulator result proves any of this (PRD §4/§8).

/// One streamed chunk. Thinking traces are surfaced separately so the engine
/// actor can drop them — they must never reach JS, UI, or logs (PRD §4).
enum AdapterChunk: Sendable {
  case text(String)
  case thought(String)
}

struct AdapterEngineConfig: Sendable {
  let modelPath: String
  let backend: String // "cpu" | "gpu" | "tpu"
  let contextTokens: Int
  let cacheDirectory: String
  let thinkingEnabled: Bool
}

struct AdapterRequest: Sendable {
  let systemPrompt: String
  let userPrompt: String
  let imagePaths: [String]
  let audioPath: String?
  let toolNames: [String]
  let maxOutputTokens: Int
  let temperature: Double
}

protocol LiteRTLMConversationHandle: AnyObject, Sendable {
  func stream(_ request: AdapterRequest) -> AsyncThrowingStream<AdapterChunk, Error>
  func cancel()
  func close()
}

protocol LiteRTLMEngineHandle: AnyObject, Sendable {
  func makeConversation(systemPrompt: String, temperature: Double) async throws
    -> LiteRTLMConversationHandle
  func close()
}

enum LiteRTLMAdapter {
  static func makeEngine(config: AdapterEngineConfig) async throws -> LiteRTLMEngineHandle {
    if config.backend == "tpu" {
      // Pixel TPU needs its own compiled model package (PRD §4); there is no
      // iOS TPU backend. Fail typed instead of silently switching backends.
      throw EngineNativeError(
        code: "unsupported_device",
        message: "TPU backend is not available on iOS."
      )
    }
    #if canImport(LiteRTLM)
      return try await RealLiteRTLMEngine(config: config)
    #else
      // Framework not linked (SPM dependency missing). This is a build
      // misconfiguration, surfaced as a typed runtime failure — never a
      // fake engine and never a cloud fallback.
      throw EngineNativeError(
        code: "runtime_failure",
        message: "LiteRTLM framework is not linked into this build."
      )
    #endif
  }
}

#if canImport(LiteRTLM)
  import LiteRTLM

  final class RealLiteRTLMEngine: LiteRTLMEngineHandle, @unchecked Sendable {
    private let engine: Engine
    private let config: AdapterEngineConfig

    init(config: AdapterEngineConfig) async throws {
      self.config = config
      let backend: Backend = config.backend == "gpu" ? .gpu : .cpu
      let engineConfig = try EngineConfig(
        modelPath: config.modelPath,
        backend: backend,
        maxNumTokens: config.contextTokens,
        cacheDir: config.cacheDirectory
      )
      self.engine = Engine(engineConfig: engineConfig)
      // Model loading happens here, off the UI thread (actor + async init).
      try await engine.initialize()
    }

    func makeConversation(systemPrompt: String, temperature: Double) async throws
      -> LiteRTLMConversationHandle
    {
      let conversationConfig = ConversationConfig(
        systemMessage: Message(systemPrompt),
        samplerConfig: SamplerConfig(topK: 40, topP: 0.95, temperature: Float(temperature))
      )
      let conversation = try await engine.createConversation(with: conversationConfig)
      return RealLiteRTLMConversation(conversation: conversation, thinkingEnabled: config.thinkingEnabled)
    }

    func close() {
      // VERIFY AT DEVICE SPIKE: explicit vendor teardown if one exists;
      // dropping the last reference must release the ~4-5 GB working set.
    }
  }

  final class RealLiteRTLMConversation: LiteRTLMConversationHandle, @unchecked Sendable {
    private let conversation: Conversation
    private let thinkingEnabled: Bool
    private var streamTask: Task<Void, Never>?

    init(conversation: Conversation, thinkingEnabled: Bool) {
      self.conversation = conversation
      self.thinkingEnabled = thinkingEnabled
    }

    func stream(_ request: AdapterRequest) -> AsyncThrowingStream<AdapterChunk, Error> {
      AsyncThrowingStream { continuation in
        let task = Task { [conversation, thinkingEnabled] in
          do {
            if !request.toolNames.isEmpty {
              // Tool *definitions* (allowlisted, patient-scoped, read-only)
              // are registered by the app layer, not invented here; MedGemma
              // tool calling also requires thinking (PRD §4/§5). Until that
              // registration exists and is device-validated, refuse typed.
              guard thinkingEnabled else {
                throw EngineNativeError(
                  code: "invalid_input",
                  message: "Tool calling requires thinking to be enabled."
                )
              }
              throw EngineNativeError(
                code: "invalid_input",
                message: "Tool definitions are not registered on this build."
              )
            }
            var contents: [Content] = [.text(request.userPrompt)]
            for path in request.imagePaths {
              contents.append(.imageFile(path))
            }
            if let audioPath = request.audioPath {
              // Caller guarantees 16 kHz mono 16-bit PCM WAV, bounded clip.
              contents.append(.audioFile(audioPath))
            }
            let message = Message(contents: contents)
            for try await chunk in conversation.sendMessageStream(message) {
              if Task.isCancelled { break }
              // Thinking trace: separate channel, yielded only so the actor
              // can drop it explicitly. Never forwarded to JS.
              if let thought = chunk.channels["thought"], !thought.isEmpty {
                continuation.yield(.thought(thought))
              }
              let text = chunk.toString
              if !text.isEmpty {
                continuation.yield(.text(text))
              }
            }
            continuation.finish()
          } catch {
            continuation.finish(throwing: error)
          }
        }
        self.streamTask = task
        continuation.onTermination = { _ in task.cancel() }
      }
    }

    func cancel() {
      streamTask?.cancel()
    }

    func close() {
      streamTask?.cancel()
      streamTask = nil
    }
  }
#endif
