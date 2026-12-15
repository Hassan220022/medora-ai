package expo.modules.medgemma

import android.content.ComponentCallbacks2
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.os.PowerManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Expo module definition for the Medora on-device MedGemma engine.
 * Function/event names match the `MedicalEngine` / `EngineEvent` contract
 * exactly. Work is serialized in [EngineManager]; vendor calls are
 * isolated in `LiteRtLmAdapter.kt`.
 *
 * VERIFY AT DEVICE SPIKE: Expo Modules Kotlin `AsyncFunction` + [Promise]
 * overloads and `sendEvent(name, Map)` payload conversion for the pinned
 * Expo SDK.
 */
class MedgemmaModule : Module() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
  private var manager: EngineManager? = null
  private var thermalListener: PowerManager.OnThermalStatusChangedListener? = null
  private var memoryCallbacks: ComponentCallbacks2? = null

  private fun engineManager(): EngineManager {
    manager?.let { return it }
    val context = appContext.reactContext
      ?: throw EngineNativeException("runtime_failure", "React context is not available.")
    val created = EngineManager(context) { event ->
      sendEvent(event.name, event.payload)
    }
    manager = created
    registerPressureObservers(context, created)
    return created
  }

  private fun registerPressureObservers(context: Context, manager: EngineManager) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      val listener = PowerManager.OnThermalStatusChangedListener {
        manager.handleThermalChange()
      }
      thermalListener = listener
      powerManager.addThermalStatusListener(listener)
    }
    val callbacks = object : ComponentCallbacks2 {
      override fun onTrimMemory(level: Int) {
        if (
          level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL ||
          level == ComponentCallbacks2.TRIM_MEMORY_COMPLETE
        ) {
          scope.launch { manager.handleMemoryWarning() }
        }
      }

      override fun onConfigurationChanged(newConfig: Configuration) = Unit

      @Deprecated("Deprecated in Android API")
      override fun onLowMemory() {
        scope.launch { manager.handleMemoryWarning() }
      }
    }
    memoryCallbacks = callbacks
    context.applicationContext.registerComponentCallbacks(callbacks)
  }

  private fun Promise.rejectEngine(error: Throwable) {
    when (error) {
      is EngineNativeException -> reject(error.code, error.message, error)
      else -> reject("runtime_failure", "On-device AI runtime failed.", error)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("Medgemma")

    Events(
      "downloadProgress",
      "engineState",
      "tokenBatch",
      "inferenceComplete",
      "inferenceError",
      "thermalWarning",
      "memoryWarning",
    )

    AsyncFunction("probe") { promise: Promise ->
      try {
        promise.resolve(engineManager().probe().toMap())
      } catch (error: Throwable) {
        promise.rejectEngine(error)
      }
    }

    AsyncFunction("install") { modelId: String, promise: Promise ->
      scope.launch {
        try {
          promise.resolve(engineManager().install(modelId).toMap())
        } catch (error: Throwable) {
          promise.rejectEngine(error)
        }
      }
    }

    AsyncFunction("load") { config: Map<String, Any?>, promise: Promise ->
      scope.launch {
        try {
          engineManager().load(EngineConfigInput.fromMap(config))
          promise.resolve(null)
        } catch (error: Throwable) {
          promise.rejectEngine(error)
        }
      }
    }

    AsyncFunction("createSession") { patientScope: String, policyId: String, promise: Promise ->
      try {
        promise.resolve(engineManager().createSession(patientScope, policyId))
      } catch (error: Throwable) {
        promise.rejectEngine(error)
      }
    }

    AsyncFunction("generate") { request: Map<String, Any?>, promise: Promise ->
      try {
        val context = appContext.reactContext
          ?: throw EngineNativeException("runtime_failure", "React context is not available.")
        // Sandbox root is app-private storage; media must be copied into
        // the vault before inference (no shared-storage paths).
        val parsed = InferenceRequestInput.fromMap(request, context.dataDir)
        val requestId = engineManager().generate(parsed)
        promise.resolve(mapOf("requestId" to requestId))
      } catch (error: Throwable) {
        promise.rejectEngine(error)
      }
    }

    AsyncFunction("cancel") { requestId: String, promise: Promise ->
      try {
        engineManager().cancel(requestId)
        promise.resolve(null)
      } catch (error: Throwable) {
        promise.rejectEngine(error)
      }
    }

    AsyncFunction("closeSession") { sessionId: String, promise: Promise ->
      try {
        engineManager().closeSession(sessionId)
        promise.resolve(null)
      } catch (error: Throwable) {
        promise.rejectEngine(error)
      }
    }

    AsyncFunction("unload") { promise: Promise ->
      scope.launch {
        try {
          engineManager().unload()
          promise.resolve(null)
        } catch (error: Throwable) {
          promise.rejectEngine(error)
        }
      }
    }

    AsyncFunction("remove") { modelId: String, promise: Promise ->
      scope.launch {
        try {
          engineManager().remove(modelId)
          promise.resolve(null)
        } catch (error: Throwable) {
          promise.rejectEngine(error)
        }
      }
    }

    OnDestroy {
      val context = appContext.reactContext
      if (context != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        thermalListener?.let { powerManager.removeThermalStatusListener(it) }
      }
      thermalListener = null
      memoryCallbacks?.let { context?.applicationContext?.unregisterComponentCallbacks(it) }
      memoryCallbacks = null
      manager?.shutdown()
      manager = null
    }
  }
}
