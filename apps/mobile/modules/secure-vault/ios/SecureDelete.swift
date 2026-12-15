import Foundation

/// Overwrite-then-unlink deletion.
/// Honest limit: on flash storage with wear levelling / APFS copy-on-write,
/// overwriting a file does not guarantee the old blocks are erased. The real
/// guarantee is cryptographic: vault contents are AES-GCM encrypted and
/// destroying the wrapped key (destroyVault) renders containers unreadable.
/// Overwrite + rename + unlink still removes plaintext staging copies from
/// ordinary recovery and from directory listings.
enum SecureDelete {
  static func delete(_ url: URL) throws {
    let fm = FileManager.default
    var isDirectory: ObjCBool = false
    guard fm.fileExists(atPath: url.path, isDirectory: &isDirectory) else { return }
    if isDirectory.boolValue {
      if let enumerator = fm.enumerator(at: url, includingPropertiesForKeys: nil) {
        for case let child as URL in enumerator {
          var childIsDir: ObjCBool = false
          if fm.fileExists(atPath: child.path, isDirectory: &childIsDir),
            !childIsDir.boolValue
          {
            try overwriteAndUnlink(child)
          }
        }
      }
      try fm.removeItem(at: url)
    } else {
      try overwriteAndUnlink(url)
    }
  }

  static func deleteQuietly(_ url: URL) {
    try? delete(url)
  }

  private static func overwriteAndUnlink(_ url: URL) throws {
    let fm = FileManager.default
    let size = (try? fm.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?
      .uint64Value ?? 0
    if size > 0, let handle = try? FileHandle(forWritingTo: url) {
      // Two passes: zeros, then random. Chunked to bound memory.
      for pass in 0..<2 {
        try? handle.seek(toOffset: 0)
        var remaining = size
        while remaining > 0 {
          let n = Int(min(UInt64(1024 * 1024), remaining))
          let chunk = pass == 0 ? Data(count: n) : (try? secureRandomData(count: n)) ?? Data(count: n)
          try? handle.write(contentsOf: chunk)
          remaining -= UInt64(n)
        }
        try? handle.synchronize()
      }
      try? handle.close()
    }
    // Rename to a random name first so the original name (which could hint at
    // content) does not linger in directory metadata, then unlink.
    let renamed = url.deletingLastPathComponent()
      .appendingPathComponent(".mdvault-del-\(UUID().uuidString)")
    if (try? fm.moveItem(at: url, to: renamed)) != nil {
      try fm.removeItem(at: renamed)
    } else {
      try fm.removeItem(at: url)
    }
  }
}
