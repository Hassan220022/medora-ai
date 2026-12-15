import AVFoundation
import ExpoModulesCore
import Foundation

/// Bounded voice capture for the on-device audio model: 16 kHz, mono,
/// 16-bit linear PCM WAV, hard-capped at 30 s (PRD §4). AVAudioRecorder
/// writes the WAV container directly with these settings, so no resampling
/// step can silently change the format; the header is verified on stop.
/// Recordings are backup-excluded with complete file protection. The app
/// owns consent UX and must delete recordings after inference.
final class AudioRecorderService {
  static let shared = AudioRecorderService()
  private let lock = NSLock()
  private var recorder: AVAudioRecorder?
  private var startInProgress = false
  private var outputURL: URL?
  private var startedAt: Date?
  private var maxDurationMs: Int = DocumentCaps.maxAudioDurationMs

  func start(outputURL: URL, maxDurationMs: Int) async throws {
    // Claim the slot before the permission await, or two concurrent starts
    // both pass the busy check and race to overwrite `recorder`.
    lock.lock()
    let busy = recorder != nil || startInProgress
    if !busy { startInProgress = true }
    lock.unlock()
    if busy {
      throw documentError("recording_in_progress", "A recording is already in progress.")
    }
    defer {
      lock.lock()
      startInProgress = false
      lock.unlock()
    }
    let granted = await requestPermission()
    guard granted else {
      throw documentError(
        "microphone_permission_denied", "Microphone permission was not granted.")
    }
    let session = AVAudioSession.sharedInstance()
    do {
      try session.setCategory(.record, mode: .measurement, options: [])
      try session.setActive(true)
    } catch {
      throw documentError("io_error", "Audio session could not be activated.")
    }
    let settings: [String: Any] = [
      AVFormatIDKey: Int(kAudioFormatLinearPCM),
      AVSampleRateKey: Double(DocumentCaps.audioSampleRate),
      AVNumberOfChannelsKey: 1,
      AVLinearPCMBitDepthKey: 16,
      AVLinearPCMIsFloatKey: false,
      AVLinearPCMIsBigEndianKey: false,
      AVLinearPCMIsNonInterleaved: false,
    ]
    do {
      let recorder = try AVAudioRecorder(url: outputURL, settings: settings)
      recorder.isMeteringEnabled = false
      let cappedMs = min(max(maxDurationMs, 1), DocumentCaps.maxAudioDurationMs)
      guard recorder.record(forDuration: Double(cappedMs) / 1000.0) else {
        throw documentError("io_error", "Recording could not start.")
      }
      lock.lock()
      self.recorder = recorder
      self.outputURL = outputURL
      self.startedAt = Date()
      self.maxDurationMs = cappedMs
      lock.unlock()
      DocumentPaths.applyProtection(outputURL)
    } catch let error where error is Exception {
      throw error
    } catch {
      throw documentError("io_error", "Recording could not start.")
    }
  }

  func stop() throws -> [String: Any] {
    lock.lock()
    let recorder = self.recorder
    let url = self.outputURL
    let startedAt = self.startedAt
    let capMs = self.maxDurationMs
    self.recorder = nil
    self.outputURL = nil
    self.startedAt = nil
    lock.unlock()
    guard let recorder, let url else {
      throw documentError("no_recording", "No recording is in progress.")
    }
    if recorder.isRecording { recorder.stop() }
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    DocumentPaths.applyProtection(url)

    let bytes = try DocumentPaths.fileSize(url)
    // Verify the WAV fmt chunk really is 16 kHz mono PCM16 before handing the
    // file to the audio model; a mismatch is a bug, not something to paper over.
    try verifyWavHeader(url)
    let elapsedMs = startedAt.map { Int(Date().timeIntervalSince($0) * 1000) } ?? capMs
    // PCM payload: 2 bytes per sample at 16 kHz mono.
    let payloadBytes = bytes > 44 ? bytes - 44 : 0
    let payloadMs = Int(payloadBytes) * 1000 / (DocumentCaps.audioSampleRate * 2)
    return [
      "path": url.path,
      "sampleRate": DocumentCaps.audioSampleRate,
      "channels": 1,
      "bitsPerSample": 16,
      "durationMs": min(capMs, max(payloadMs, min(elapsedMs, capMs))),
      "bytes": bytes,
    ]
  }

  func cancel() {
    lock.lock()
    let recorder = self.recorder
    let url = self.outputURL
    self.recorder = nil
    self.outputURL = nil
    self.startedAt = nil
    lock.unlock()
    recorder?.stop()
    recorder?.deleteRecording()
    if let url { try? FileManager.default.removeItem(at: url) }
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func requestPermission() async -> Bool {
    // AVAudioSession.requestRecordPermission is deprecated from iOS 17 in
    // favour of AVAudioApplication; keep the old path for iOS 16.4 only.
    if #available(iOS 17.0, *) {
      return await AVAudioApplication.requestRecordPermission()
    }
    return await withCheckedContinuation { continuation in
      AVAudioSession.sharedInstance().requestRecordPermission { granted in
        continuation.resume(returning: granted)
      }
    }
  }

  private func verifyWavHeader(_ url: URL) throws {
    guard let handle = try? FileHandle(forReadingFrom: url),
      let header = try? handle.read(upToCount: 44), header.count == 44
    else {
      throw documentError("io_error", "Recording file is unreadable.")
    }
    try? handle.close()
    let b = [UInt8](header)
    func ascii(_ range: Range<Int>) -> String {
      String(bytes: b[range], encoding: .ascii) ?? ""
    }
    func le16(_ offset: Int) -> Int { Int(b[offset]) | (Int(b[offset + 1]) << 8) }
    func le32(_ offset: Int) -> Int {
      le16(offset) | (le16(offset + 2) << 16)
    }
    // RIFF/WAVE, fmt: audioFormat=1 (PCM), channels=1, sampleRate=16000, bits=16.
    guard ascii(0..<4) == "RIFF", ascii(8..<12) == "WAVE",
      le16(20) == 1, le16(22) == 1,
      le32(24) == DocumentCaps.audioSampleRate, le16(34) == 16
    else {
      throw documentError("io_error", "Recording is not 16 kHz mono PCM16 WAV.")
    }
  }
}
