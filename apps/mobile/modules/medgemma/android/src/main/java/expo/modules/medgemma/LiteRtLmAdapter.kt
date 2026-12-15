package expo.modules.medgemma

import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Content
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.Conversation
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.SamplerConfig
import com.google.ai.edge.litertlm.ThinkingConfig
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow

// MARK: - Adapter boundary
//
// ALL LiteRT-LM vendor API usage lives in this file
// (`com.google.ai.edge.litertlm`, pinned exactly in android/build.gradle).
// The rest of the module talks only to the interfaces below.
//
// VERIFY AT DEVICE SPIKE (PRD §4 refs [1] MedGemma/LiteRT-LM >= 0.20.1 and
// [6] litertlm-android on Google Maven; vendor docs: LiteRT-LM Android /
// Kotlin guide):
// - `EngineConfig(modelPath, backend, maxNumTokens, cacheDir)`,
//   `Backend.GPU()/CPU()` factories, `Engine(engineConfig)`,
//   `engine.initialize()`, `engine.createConversation(config)`,
//   `engine.close()` / `conversation.close()`.
// - `ConversationConfig(systemInstruction, samplerConfig)` and
//   `SamplerConfig(topK, topP, temperature)` named arguments.
// - `Contents.of(...)` (String / vararg Content / List<Content>) with
//   `Content.Text/ImageFile/AudioFile`,
//   `conversation.sendMessageAsync(contents): Flow<Message>`,
//   `message.contents.contents` text parts (`Message.contents` is a
//   `Contents`, whose `contents` is the `List<Content>`) and
//   `message.channels["thought"]` carrying the thinking trace.
// - `conversation.cancelProcess()` semantics and whether cancelling the
//   collecting coroutine alone stops generation promptly.
// No emulator result proves any of this (PRD §4/§8).

/** One streamed chunk; thinking is separate so the manager can drop it. */
sealed class AdapterChunk {
  data class Text(val text: String) : AdapterChunk()
  data class Thought(val text: String) : AdapterChunk()
}

data class AdapterEngineConfig(
  val modelPath: String,
  val backend: String, // "cpu" | "gpu" | "tpu"
  val contextTokens: Int,
  val cacheDirectory: String,
  val thinkingEnabled: Boolean,
)

data class AdapterRequest(
  val userPrompt: String,
  val imagePaths: List<String>,
  val audioPath: String?,
  val toolNames: List<String>,
)

interface LiteRtLmConversationHandle {
  fun stream(request: AdapterRequest): Flow<AdapterChunk>
  fun cancel()
  fun close()
}

interface LiteRtLmEngineHandle {
  fun makeConversation(systemPrompt: String, temperature: Double): LiteRtLmConversationHandle
  fun close()
}

object LiteRtLmAdapter {
  fun makeEngine(config: AdapterEngineConfig): LiteRtLmEngineHandle {
    if (config.backend == "tpu") {
      // Pixel TPU needs its own compiled model package (PRD §4). Fail typed
      // instead of silently switching backends.
      throw EngineNativeException(
        "unsupported_device",
        "TPU backend requires a TPU-compiled model package.",
      )
    }
    return RealLiteRtLmEngine(config)
  }
}

private class RealLiteRtLmEngine(
  private val config: AdapterEngineConfig,
) : LiteRtLmEngineHandle {
  private val engine: Engine

  init {
    val backend = if (config.backend == "gpu") Backend.GPU() else Backend.CPU()
    val engineConfig = EngineConfig(
      modelPath = config.modelPath,
      backend = backend,
      // Multimodal encoders need their own backends (official MedGemma 2
      // Kotlin example: vision on the main backend, audio on CPU for the
      // PTQ bundle); without them image/audio parts fail at runtime.
      visionBackend = if (config.backend == "gpu") Backend.GPU() else Backend.CPU(),
      audioBackend = Backend.CPU(),
      maxNumTokens = config.contextTokens,
      cacheDir = config.cacheDirectory,
    )
    engine = Engine(engineConfig)
    // Blocking model load; EngineManager calls this off the main thread.
    engine.initialize()
  }

  override fun makeConversation(
    systemPrompt: String,
    temperature: Double,
  ): LiteRtLmConversationHandle {
    val conversationConfig = ConversationConfig(
      systemInstruction = Contents.of(systemPrompt),
      samplerConfig = SamplerConfig(
        topK = 40,
        topP = 0.95,
        temperature = temperature,
      ),
      // Without this the configured thinking flag was silently ignored;
      // thought tokens arrive on the "thought" channel and are dropped
      // by EngineManager.
      thinkingConfig = ThinkingConfig(enableThinking = config.thinkingEnabled),
    )
    val conversation = engine.createConversation(conversationConfig)
    return RealLiteRtLmConversation(conversation, config.thinkingEnabled)
  }

  override fun close() {
    engine.close()
  }
}

private class RealLiteRtLmConversation(
  private val conversation: Conversation,
  private val thinkingEnabled: Boolean,
) : LiteRtLmConversationHandle {

  override fun stream(request: AdapterRequest): Flow<AdapterChunk> = flow {
    if (request.toolNames.isNotEmpty()) {
      // Tool definitions (allowlisted, patient-scoped, read-only) are
      // registered by the app layer; MedGemma tool calling also requires
      // thinking (PRD §4/§5). Until registration exists and is
      // device-validated, refuse typed rather than inventing tools.
      if (!thinkingEnabled) {
        throw EngineNativeException(
          "invalid_input",
          "Tool calling requires thinking to be enabled.",
        )
      }
      throw EngineNativeException(
        "invalid_input",
        "Tool definitions are not registered on this build.",
      )
    }
    val contents = mutableListOf<Content>(Content.Text(request.userPrompt))
    for (path in request.imagePaths) {
      contents.add(Content.ImageFile(path))
    }
    if (request.audioPath != null) {
      // Caller guarantees 16 kHz mono 16-bit PCM WAV, bounded clip.
      contents.add(Content.AudioFile(request.audioPath))
    }
    conversation.sendMessageAsync(Contents.of(contents)).collect { message ->
      val thought = message.channels["thought"]
      if (!thought.isNullOrEmpty()) {
        emit(AdapterChunk.Thought(thought))
      }
      // Explicit loop, no stdlib collection extensions: this module
      // compiles with -Xskip-metadata-version-check against the Kotlin
      // 2.4 stdlib pulled in by litertlm-android (compiler is 2.2.0),
      // and `message.contents` is a `Contents`, not a List — the parts
      // live in `message.contents.contents`.
      val textBuilder = StringBuilder()
      for (part in message.contents.contents) {
        if (part is Content.Text) {
          textBuilder.append(part.text)
        }
      }
      val text = textBuilder.toString()
      if (text.isNotEmpty()) {
        emit(AdapterChunk.Text(text))
      }
    }
  }

  override fun cancel() {
    conversation.cancelProcess()
  }

  override fun close() {
    conversation.close()
  }
}
