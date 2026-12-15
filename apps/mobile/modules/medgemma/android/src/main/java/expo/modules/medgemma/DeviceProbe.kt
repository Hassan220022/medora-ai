package expo.modules.medgemma

import android.app.ActivityManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.PowerManager
import android.os.StatFs

data class DeviceCapabilitiesSnapshot(
  val platform: String,
  val osVersion: String,
  val totalRamBytes: Long,
  val availableRamBytes: Long?,
  val freeStorageBytes: Long,
  val gpuSupported: Boolean,
  val tpuSupported: Boolean,
  val thermalState: String,
  val certifiedProfile: String,
  val features: Map<String, Boolean>,
) {
  fun toMap(): Map<String, Any?> {
    val map = mutableMapOf<String, Any?>(
      "platform" to platform,
      "osVersion" to osVersion,
      "totalRamBytes" to totalRamBytes,
      "freeStorageBytes" to freeStorageBytes,
      "gpuSupported" to gpuSupported,
      "tpuSupported" to tpuSupported,
      "thermalState" to thermalState,
      "certifiedProfile" to certifiedProfile,
      "features" to features,
    )
    if (availableRamBytes != null) map["availableRamBytes"] = availableRamBytes
    return map
  }
}

object DeviceProbe {
  /** PRD §4 floors: Android 13+ (API 33), 8 GB minimum experimental, 12 GB+ recommended. */
  const val MINIMUM_SDK = 33
  const val MINIMUM_RAM_BYTES: Long = 8_000_000_000L
  const val RECOMMENDED_RAM_BYTES: Long = 12_000_000_000L

  fun probe(context: Context): DeviceCapabilitiesSnapshot {
    val activityManager =
      context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    val memoryInfo = ActivityManager.MemoryInfo()
    activityManager.getMemoryInfo(memoryInfo)
    val totalRam = memoryInfo.totalMem
    val supported = Build.VERSION.SDK_INT >= MINIMUM_SDK && totalRam >= MINIMUM_RAM_BYTES

    return DeviceCapabilitiesSnapshot(
      platform = "android",
      osVersion = Build.VERSION.RELEASE ?: Build.VERSION.SDK_INT.toString(),
      totalRamBytes = totalRam,
      availableRamBytes = memoryInfo.availMem,
      freeStorageBytes = freeStorageBytes(context),
      gpuSupported = gpuSupported(context, activityManager),
      // Pixel TPU needs its own compiled model package (PRD §4); never
      // claim it from a generic probe.
      tpuSupported = false,
      thermalState = thermalState(context),
      // `certified` requires allowlist + on-device smoke test (app layer);
      // probe alone grants at most `experimental`.
      certifiedProfile = if (supported) "experimental" else "unsupported",
      features = mapOf(
        "text" to supported,
        "vision" to supported,
        "audio" to supported,
        "toolCalling" to supported,
      ),
    )
  }

  fun thermalState(context: Context): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return "unknown"
    val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    return when (powerManager.currentThermalStatus) {
      PowerManager.THERMAL_STATUS_NONE -> "nominal"
      PowerManager.THERMAL_STATUS_LIGHT -> "fair"
      PowerManager.THERMAL_STATUS_MODERATE -> "fair"
      PowerManager.THERMAL_STATUS_SEVERE -> "serious"
      PowerManager.THERMAL_STATUS_CRITICAL,
      PowerManager.THERMAL_STATUS_EMERGENCY,
      PowerManager.THERMAL_STATUS_SHUTDOWN -> "critical"
      else -> "unknown"
    }
  }

  private fun gpuSupported(context: Context, activityManager: ActivityManager): Boolean {
    val glEsVersion = activityManager.deviceConfigurationInfo.reqGlEsVersion
    val vulkan = context.packageManager.hasSystemFeature(
      PackageManager.FEATURE_VULKAN_HARDWARE_LEVEL,
    )
    // OpenGL ES 3.0+ or Vulkan is a necessary signal, not proof the LiteRT-LM
    // GPU delegate works on this SoC — that is a device-spike result.
    return glEsVersion >= 0x30000 || vulkan
  }

  private fun freeStorageBytes(context: Context): Long {
    return try {
      StatFs(context.filesDir.absolutePath).availableBytes
    } catch (_: IllegalArgumentException) {
      0L
    }
  }
}
