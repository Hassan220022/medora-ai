package expo.modules.medgemma

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * Serialized owner of the single native engine (PRD §4). A [Mutex] guards
 * lifecycle operations; generation runs as one [Job] at a time on
 * [Dispatchers.Default] — the JS bridge queues FIFO and this manager
 * rejects overlap as a second line of defence. No PHI is logged.
 */
class EngineManager(
  context: Context,
  private val emit: (EngineEvent) -> Unit,
) {
  private val appContext: Context = context.applicationContext
  private val store = ModelStore(appContext)
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
  private val lifecycleMutex = Mutex()
  private val stateLock = Any()

  private var engine: LiteRtLmEngineHandle? = null
  private var loadedConfig: EngineConfigInput? = null
  private val sessions = mutableMapOf<String, Session>()
  private var activeRequestId: String? = null
  private var activeConversation: LiteRtLmConversationHandle? = null
  private var activeJob: Job? = null
  private val cancelledRequestIds = mutableSetOf<String>()
  private val terminalRequestIds = mutableSetOf<String>()

  @Volatile
  var state: String = "absent"
    private set

  private class Session(
    val patientScope: String,
    val policyId: String,
    var conversation: LiteRtLmConversationHandle? = null,
    var systemPrompt: String? = null,
  )

  private fun setState(next: String) {
    synchronized(stateLock) {
      if (state == next) return
      state = next
    }
    emit(EngineEvent.State(next))
  }

  fun probe(): DeviceCapabilitiesSnapshot {
    val snapshot = DeviceProbe.probe(appContext)
    when {
      snapshot.certifiedProfile == "unsupported" -> setState("unsupported")
      state == "unsupported" -> setState("absent")
    }
    return snapshot
  }

  /** Verify-only install (download lives in the sibling module). */
  suspend fun install(modelId: String): InstalledModelMetadata = lifecycleMutex.withLock {
    setState("verifying")
    try {
      val metadata = withContext(Dispatchers.IO) { store.verifyInstalled(modelId) }
      setState("ready")
      metadata
    } catch (error: kotlinx.coroutines.CancellationException) {
      throw error
    } catch (error: EngineNativeException) {
      setState(if (error.code == "offline_asset_unavailable") "absent" else "error")
      throw error
    } catch (error: Exception) {
      setState("error")
      throw EngineNativeException("runtime_failure", "Model verification failed.")
    }
  }

  suspend fun load(config: EngineConfigInput) {
    lifecycleMutex.withLock {
      val snapshot = DeviceProbe.probe(appContext)
      if (snapshot.certifiedProfile == "unsupported") {
        setState("unsupported")
        throw EngineNativeException(
          "unsupported_device",
          "Device does not meet on-device AI requirements.",
        )
      }
      if (snapshot.thermalState == "critical") {
        throw EngineNativeException("thermal_limit", "Device is too warm to load the model.")
      }
      if (config.backend == "gpu" && !snapshot.gpuSupported) {
        throw EngineNativeException(
          "unsupported_device",
          "GPU backend is not available on this device.",
        )
      }
      val current = loadedConfig
      if (
        engine != null && current != null &&
        current.modelId == config.modelId &&
        current.backend == config.backend &&
        current.contextTokens == config.contextTokens &&
        current.thinkingEnabled == config.thinkingEnabled
      ) {
        loadedConfig = config
        return
      }
      unloadLocked(nextState = "ready")

      val resolvedModelFile =
        withContext(Dispatchers.IO) { store.resolvedModelFile(config.modelId) }
      setState("loading")
      try {
        engine = withContext(Dispatchers.Default) {
          LiteRtLmAdapter.makeEngine(
            AdapterEngineConfig(
              modelPath = resolvedModelFile.absolutePath,
              backend = config.backend,
              contextTokens = config.contextTokens,
              cacheDirectory = store.cacheDir(config.modelId).absolutePath,
              thinkingEnabled = config.thinkingEnabled,
            ),
          )
        }
        loadedConfig = config
        setState("running")
      } catch (error: kotlinx.coroutines.CancellationException) {
        throw error
      } catch (error: EngineNativeException) {
        engine = null
        loadedConfig = null
        setState("error")
        throw error
      } catch (error: Exception) {
        engine = null
        loadedConfig = null
        setState("error")
        throw EngineNativeException("runtime_failure", "Model failed to load.")
      }
    }
  }

  fun createSession(patientScope: String, policyId: String): String {
    synchronized(stateLock) {
      if (engine == null) {
        throw EngineNativeException("runtime_failure", "Engine is not loaded.")
      }
      if (patientScope.isEmpty() || policyId.isEmpty()) {
        throw EngineNativeException(
          "invalid_input",
          "patientScope and policyId are required.",
        )
      }
      val sessionId = java.util.UUID.randomUUID().toString()
      sessions[sessionId] = Session(patientScope, policyId)
      return sessionId
    }
  }

  /**
   * Accept a generation and stream asynchronously. Returns on acceptance;
   * exactly one terminal event is emitted per requestId.
   */
  fun generate(request: InferenceRequestInput): String {
    val engineHandle: LiteRtLmEngineHandle
    val config: EngineConfigInput
    val session: Session
    synchronized(stateLock) {
      engineHandle = engine
        ?: throw EngineNativeException("runtime_failure", "Engine is not loaded.")
      config = loadedConfig
        ?: throw EngineNativeException("runtime_failure", "Engine is not loaded.")
      if (activeRequestId != null) {
        throw EngineNativeException(
          "runtime_failure",
          "Another request is already running.",
        )
      }
      session = sessions[request.sessionId]
        ?: throw EngineNativeException("invalid_input", "Unknown or closed sessionId.")
      if (session.patientScope != request.patientScope || session.policyId != request.policyId) {
        throw EngineNativeException(
          "invalid_input",
          "Request scope does not match its session.",
        )
      }
      if (request.toolNames.isNotEmpty() && !config.thinkingEnabled) {
        throw EngineNativeException(
          "invalid_input",
          "Tool calling requires thinking to be enabled.",
        )
      }
      activeRequestId = request.requestId
      terminalRequestIds.remove(request.requestId)
      cancelledRequestIds.remove(request.requestId)
    }
    if (DeviceProbe.thermalState(appContext) == "critical") {
      synchronized(stateLock) { activeRequestId = null }
      throw EngineNativeException("thermal_limit", "Device is too warm for inference.")
    }
    activeJob = scope.launch {
      runGeneration(request, engineHandle, config, session)
    }
    return request.requestId
  }

  private suspend fun runGeneration(
    request: InferenceRequestInput,
    engineHandle: LiteRtLmEngineHandle,
    config: EngineConfigInput,
    session: Session,
  ) {
    val buffer = StringBuilder()
    var lastFlushMs = System.currentTimeMillis()
    var emittedChars = 0
    val maxChars = config.maxOutputTokens * 8

    fun flush(force: Boolean) {
      if (buffer.isEmpty()) return
      val now = System.currentTimeMillis()
      // Batch token callbacks: ~50 ms or 16 chars (PRD §4).
      if (!force && buffer.length < 16 && now - lastFlushMs < 50) return
      emit(EngineEvent.TokenBatch(request.requestId, buffer.toString()))
      buffer.setLength(0)
      lastFlushMs = now
    }

    try {
      val conversation: LiteRtLmConversationHandle
      synchronized(stateLock) {
        val existing = session.conversation
        conversation = if (existing != null && session.systemPrompt == request.systemPrompt) {
          existing
        } else {
          existing?.close()
          engineHandle.makeConversation(request.systemPrompt, config.temperature).also {
            session.conversation = it
            session.systemPrompt = request.systemPrompt
          }
        }
        activeConversation = conversation
      }

      val adapterRequest = AdapterRequest(
        userPrompt = request.userPrompt,
        imagePaths = request.imagePaths.map { InferenceRequestInput.stripFileScheme(it) },
        audioPath = request.audioPath?.let { InferenceRequestInput.stripFileScheme(it) },
        toolNames = request.toolNames,
      )

      conversation.stream(adapterRequest).collect { chunk ->
        if (isTerminal(request.requestId)) return@collect
        if (isCancelled(request.requestId)) {
          conversation.cancel()
          return@collect
        }
        when (chunk) {
          is AdapterChunk.Thought -> Unit // Thinking never leaves native code.
          is AdapterChunk.Text -> {
            buffer.append(chunk.text)
            emittedChars += chunk.text.length
            if (emittedChars >= maxChars) {
              conversation.cancel()
              flush(force = true)
              finish(request.requestId, "length")
              return@collect
            }
            flush(force = false)
          }
        }
      }
      if (isTerminal(request.requestId)) return
      flush(force = true)
      finish(
        request.requestId,
        if (isCancelled(request.requestId)) "cancelled" else "stop",
      )
    } catch (error: kotlinx.coroutines.CancellationException) {
      flush(force = true)
      finish(request.requestId, "cancelled")
      throw error
    } catch (error: EngineNativeException) {
      flush(force = true)
      fail(request.requestId, error.code, error.message ?: "Inference failed.")
    } catch (error: Exception) {
      flush(force = true)
      if (isCancelled(request.requestId)) {
        finish(request.requestId, "cancelled")
      } else {
        fail(request.requestId, "runtime_failure", "Inference failed.")
      }
    }
  }

  private fun isCancelled(requestId: String): Boolean =
    synchronized(stateLock) { cancelledRequestIds.contains(requestId) }

  private fun isTerminal(requestId: String): Boolean =
    synchronized(stateLock) { terminalRequestIds.contains(requestId) }

  private fun finish(requestId: String, reason: String) {
    synchronized(stateLock) {
      if (!terminalRequestIds.add(requestId)) return
      if (activeRequestId == requestId) {
        activeRequestId = null
        activeConversation = null
        activeJob = null
      }
      cancelledRequestIds.remove(requestId)
    }
    emit(EngineEvent.InferenceComplete(requestId, reason))
  }

  private fun fail(requestId: String, code: String, message: String) {
    synchronized(stateLock) {
      if (!terminalRequestIds.add(requestId)) return
      if (activeRequestId == requestId) {
        activeRequestId = null
        activeConversation = null
        activeJob = null
      }
      cancelledRequestIds.remove(requestId)
    }
    emit(EngineEvent.InferenceError(requestId, code, message))
  }

  fun cancel(requestId: String) {
    val conversation: LiteRtLmConversationHandle?
    synchronized(stateLock) {
      if (activeRequestId != requestId) return // stale cancel: no-op
      cancelledRequestIds.add(requestId)
      conversation = activeConversation
    }
    conversation?.cancel()
  }

  fun closeSession(sessionId: String) {
    val session = synchronized(stateLock) { sessions.remove(sessionId) } ?: return
    session.conversation?.close()
  }

  suspend fun unload() {
    lifecycleMutex.withLock {
      unloadLocked(nextState = if (engine == null && loadedConfig == null) state else "ready")
    }
  }

  /** Release on patient change / logout / memory warning (PRD §4). */
  private fun unloadLocked(nextState: String) {
    val requestToCancel: String?
    synchronized(stateLock) {
      requestToCancel = activeRequestId
      if (requestToCancel != null) cancelledRequestIds.add(requestToCancel)
    }
    activeConversation?.cancel()
    activeJob?.cancel()
    if (requestToCancel != null) finish(requestToCancel, "cancelled")
    synchronized(stateLock) {
      sessions.values.forEach { it.conversation?.close() }
      sessions.clear()
      engine?.close()
      engine = null
      loadedConfig = null
      activeConversation = null
      activeJob = null
    }
    setState(nextState)
  }

  suspend fun remove(modelId: String) {
    lifecycleMutex.withLock {
      if (loadedConfig?.modelId == modelId) {
        unloadLocked(nextState = "ready")
      }
      withContext(Dispatchers.IO) { store.remove(modelId) }
      setState("absent")
    }
  }

  // Platform pressure handlers (wired by MedgemmaModule).

  suspend fun handleMemoryWarning() {
    emit(EngineEvent.MemoryWarning)
    lifecycleMutex.withLock {
      unloadLocked(nextState = "suspended")
    }
  }

  fun handleThermalChange() {
    val thermal = DeviceProbe.thermalState(appContext)
    if (thermal == "serious" || thermal == "critical") {
      emit(EngineEvent.ThermalWarning(thermal))
    }
    if (thermal == "critical") {
      val requestId = synchronized(stateLock) { activeRequestId }
      if (requestId != null) cancel(requestId)
    }
  }

  fun shutdown() {
    scope.launch {
      lifecycleMutex.withLock { unloadLocked(nextState = "absent") }
    }
  }
}
