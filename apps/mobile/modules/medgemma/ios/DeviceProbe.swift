import Darwin
import Foundation
import Metal
import UIKit

/// Typed device capability snapshot; `dictionary` is the exact
/// `DeviceCapabilities` contract shape sent across the bridge.
struct DeviceCapabilitiesSnapshot: Sendable {
  let platform: String
  let osVersion: String
  let totalRamBytes: Int64
  let availableRamBytes: Int64?
  let freeStorageBytes: Int64
  let gpuSupported: Bool
  let tpuSupported: Bool
  let thermalState: String
  let certifiedProfile: String
  let features: [String: Bool]

  var dictionary: [String: Any] {
    var dict: [String: Any] = [
      "platform": platform,
      "osVersion": osVersion,
      "totalRamBytes": totalRamBytes,
      "freeStorageBytes": freeStorageBytes,
      "gpuSupported": gpuSupported,
      "tpuSupported": tpuSupported,
      "thermalState": thermalState,
      "certifiedProfile": certifiedProfile,
      "features": features,
    ]
    if let availableRamBytes {
      dict["availableRamBytes"] = availableRamBytes
    }
    return dict
  }
}

enum DeviceProbe {
  /// PRD §4 floors: iOS 18+, 8 GB absolute minimum (experimental),
  /// 12 GB+ recommended. `certified` is never granted by probe alone —
  /// certification needs the physical-device allowlist + smoke test in the
  /// app layer, so a capable device reports `experimental` here.
  static let minimumOSMajor = 18
  static let minimumRamBytes: Int64 = 8_000_000_000
  static let recommendedRamBytes: Int64 = 12_000_000_000

  static func probe() -> DeviceCapabilitiesSnapshot {
    let processInfo = ProcessInfo.processInfo
    let os = processInfo.operatingSystemVersion
    let totalRam = Int64(processInfo.physicalMemory)
    // Per-process headroom before jetsam; a signal, not a guarantee.
    let available = Int64(os_proc_available_memory())
    let gpu = MTLCreateSystemDefaultDevice() != nil
    let supported = os.majorVersion >= minimumOSMajor && totalRam >= minimumRamBytes

    return DeviceCapabilitiesSnapshot(
      platform: "ios",
      osVersion: "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)",
      totalRamBytes: totalRam,
      availableRamBytes: available > 0 ? available : nil,
      freeStorageBytes: freeStorageBytes(),
      gpuSupported: gpu,
      tpuSupported: false,
      thermalState: thermalStateString(processInfo.thermalState),
      certifiedProfile: supported ? "experimental" : "unsupported",
      features: [
        "text": supported,
        "vision": supported,
        "audio": supported,
        // Model supports it; runtime gate is thinkingEnabled + registered
        // tool definitions (see LiteRTLMAdapter).
        "toolCalling": supported,
      ]
    )
  }

  static func thermalStateString(_ state: ProcessInfo.ThermalState) -> String {
    switch state {
    case .nominal: return "nominal"
    case .fair: return "fair"
    case .serious: return "serious"
    case .critical: return "critical"
    @unknown default: return "unknown"
    }
  }

  private static func freeStorageBytes() -> Int64 {
    let home = URL(fileURLWithPath: NSHomeDirectory())
    let values = try? home.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
    if let capacity = values?.volumeAvailableCapacityForImportantUsage {
      return capacity
    }
    let attributes = try? FileManager.default.attributesOfFileSystem(forPath: NSHomeDirectory())
    return (attributes?[.systemFreeSize] as? NSNumber)?.int64Value ?? 0
  }
}
