package expo.modules.medgemma

import org.json.JSONObject
import java.io.File
import java.util.UUID

/**
 * Typed native error. [code] is an `EngineErrorCode` contract value; the
 * Expo module rejects with this code so JS `mapNativeError` stays exact.
 * Messages never contain PHI, prompt text, or patient identifiers.
 */
class EngineNativeException(
  val code: String,
  message: String,
) : Exception("$code: $message")

/** Events emitted to JS; names/payloads match the `EngineEvent` union. */
sealed class EngineEvent(val name: String, val payload: Map<String, Any?>) {
  class DownloadProgress(modelId: String, receivedBytes: Long, totalBytes: Long) :
    EngineEvent(
      "downloadProgress",
      mapOf(
        "type" to "downloadProgress",
        "modelId" to modelId,
        "receivedBytes" to receivedBytes,
        "totalBytes" to totalBytes,
      ),
    )

  class State(state: String) :
    EngineEvent("engineState", mapOf("type" to "engineState", "state" to state))

  class TokenBatch(requestId: String, text: String) :
    EngineEvent(
      "tokenBatch",
      mapOf("type" to "tokenBatch", "requestId" to requestId, "text" to text),
    )

  class InferenceComplete(requestId: String, finishReason: String) :
    EngineEvent(
      "inferenceComplete",
      mapOf(
        "type" to "inferenceComplete",
        "requestId" to requestId,
        "finishReason" to finishReason,
      ),
    )

  class InferenceError(requestId: String, code: String, message: String) :
    EngineEvent(
      "inferenceError",
      mapOf(
        "type" to "inferenceError",
        "requestId" to requestId,
        "code" to code,
        "message" to message,
      ),
    )

  class ThermalWarning(state: String) :
    EngineEvent("thermalWarning", mapOf("type" to "thermalWarning", "state" to state))

  object MemoryWarning : EngineEvent("memoryWarning", mapOf("type" to "memoryWarning"))
}

data class EngineConfigInput(
  val modelId: String,
  val backend: String,
  val contextTokens: Int,
  val maxOutputTokens: Int,
  val temperature: Double,
  val thinkingEnabled: Boolean,
) {
  companion object {
    fun fromMap(map: Map<String, Any?>): EngineConfigInput {
      val modelId = map["modelId"] as? String
        ?: throw EngineNativeException("invalid_input", "modelId is required.")
      ModelStore.assertValidModelId(modelId)
      val backend = map["backend"] as? String ?: "gpu"
      if (backend !in setOf("cpu", "gpu", "tpu")) {
        throw EngineNativeException("invalid_input", "backend must be cpu, gpu or tpu.")
      }
      val contextTokens = (map["contextTokens"] as? Number)?.toInt() ?: 8192
      if (contextTokens != 4096 && contextTokens != 8192) {
        throw EngineNativeException("invalid_input", "contextTokens must be 4096 or 8192.")
      }
      val maxOutputTokens = (map["maxOutputTokens"] as? Number)?.toInt() ?: 1024
      if (maxOutputTokens !in 64..4096) {
        throw EngineNativeException("invalid_input", "maxOutputTokens out of range.")
      }
      val temperature = (map["temperature"] as? Number)?.toDouble() ?: 0.2
      if (temperature !in 0.0..1.0) {
        throw EngineNativeException("invalid_input", "temperature out of range.")
      }
      return EngineConfigInput(
        modelId = modelId,
        backend = backend,
        contextTokens = contextTokens,
        maxOutputTokens = maxOutputTokens,
        temperature = temperature,
        thinkingEnabled = map["thinkingEnabled"] as? Boolean ?: false,
      )
    }
  }
}

data class InferenceRequestInput(
  val requestId: String,
  val sessionId: String,
  val patientScope: String,
  val policyId: String,
  val systemPrompt: String,
  val userPrompt: String,
  val imagePaths: List<String>,
  val audioPath: String?,
  val toolNames: List<String>,
) {
  companion object {
    val ALLOWED_TOOLS: Set<String> = setOf(
      "search_documents", "get_profile", "get_history", "retrieve_reference",
      "extract_observations", "compare_observations", "draft_visit_questions",
      "draft_note",
    )

    fun fromMap(map: Map<String, Any?>, sandboxRoot: File): InferenceRequestInput {
      fun requiredString(key: String): String {
        val value = map[key] as? String
        if (value.isNullOrEmpty()) {
          throw EngineNativeException("invalid_input", "$key is required.")
        }
        return value
      }
      val requestId = requiredString("requestId")
      try {
        UUID.fromString(requestId)
      } catch (_: IllegalArgumentException) {
        throw EngineNativeException("invalid_input", "requestId must be a UUID.")
      }
      val systemPrompt = map["systemPrompt"] as? String ?: ""
      if (systemPrompt.length > 12_000) {
        throw EngineNativeException("invalid_input", "systemPrompt exceeds the maximum length.")
      }
      val userPrompt = requiredString("userPrompt")
      if (userPrompt.length > 24_000) {
        throw EngineNativeException("invalid_input", "userPrompt exceeds the maximum length.")
      }
      val imagePaths = stringList(map["imagePaths"])
      if (imagePaths.size > 4) {
        throw EngineNativeException("invalid_input", "imagePaths exceeds the maximum count.")
      }
      imagePaths.forEach { assertSandboxPath(it, sandboxRoot) }
      val audioPath = map["audioPath"] as? String
      if (audioPath != null) assertSandboxPath(audioPath, sandboxRoot)
      val toolNames = stringList(map["toolNames"])
      if (toolNames.size > 8 || toolNames.any { it !in ALLOWED_TOOLS }) {
        throw EngineNativeException("invalid_input", "toolNames contains a non-allowlisted tool.")
      }
      return InferenceRequestInput(
        requestId = requestId,
        sessionId = requiredString("sessionId"),
        patientScope = requiredString("patientScope"),
        policyId = requiredString("policyId"),
        systemPrompt = systemPrompt,
        userPrompt = userPrompt,
        imagePaths = imagePaths,
        audioPath = audioPath,
        toolNames = toolNames,
      )
    }

    /**
     * String elements of a JS-supplied list, explicit loop instead of
     * `filterIsInstance`: this module compiles with
     * -Xskip-metadata-version-check against the Kotlin 2.4 stdlib from
     * litertlm-android while the compiler is 2.2.0 (see build.gradle).
     */
    fun stringList(value: Any?): List<String> {
      val result = mutableListOf<String>()
      if (value is List<*>) {
        for (item in value) {
          if (item is String) result.add(item)
        }
      }
      return result
    }

    /**
     * Sandbox paths only: no base64/remote media, no traversal, and the
     * canonical path must stay inside app-private storage (PRD §4). Media
     * must be copied into the vault before inference.
     */
    fun assertSandboxPath(rawPath: String, sandboxRoot: File) {
      val path = rawPath.removePrefix("file://")
      val lowered = path.lowercase()
      if (
        !path.startsWith("/") ||
        lowered.startsWith("data:") ||
        lowered.startsWith("http:") ||
        lowered.startsWith("https:") ||
        path.split("/").contains("..")
      ) {
        throw EngineNativeException("invalid_input", "Media must be a sandbox file path.")
      }
      val canonical = File(path).canonicalFile
      val root = sandboxRoot.canonicalFile
      if (canonical != root && !canonical.path.startsWith(root.path + File.separator)) {
        throw EngineNativeException("invalid_input", "Media path is outside the app sandbox.")
      }
      if (!canonical.isFile) {
        throw EngineNativeException("invalid_input", "Media file does not exist.")
      }
    }

    fun stripFileScheme(path: String): String = path.removePrefix("file://")
  }
}

/** Metadata written by the sibling model-download module (README boundary). */
data class InstalledModelMetadata(
  val modelId: String,
  val revision: String,
  val bytes: Long,
  val sha256: String,
  val installedAt: String,
  val runtimeMinVersion: String,
  val policyVersion: String,
  val licenseAccepted: Boolean?,
) {
  fun toMap(): Map<String, Any?> = mapOf(
    "modelId" to modelId,
    "revision" to revision,
    "bytes" to bytes,
    "sha256" to sha256,
    "installedAt" to installedAt,
    "runtimeMinVersion" to runtimeMinVersion,
    "policyVersion" to policyVersion,
  )

  companion object {
    fun fromJson(json: JSONObject): InstalledModelMetadata = InstalledModelMetadata(
      modelId = json.getString("modelId"),
      revision = json.getString("revision"),
      bytes = json.getLong("bytes"),
      sha256 = json.getString("sha256"),
      installedAt = json.getString("installedAt"),
      runtimeMinVersion = json.getString("runtimeMinVersion"),
      policyVersion = json.getString("policyVersion"),
      licenseAccepted = if (json.has("licenseAccepted")) json.getBoolean("licenseAccepted") else null,
    )
  }
}
