package win.medora.documentprocessing

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import androidx.core.content.ContextCompat
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile

/**
 * Bounded voice capture for the on-device audio model: 16 kHz, mono,
 * 16-bit PCM WAV, hard-capped at 30 s (PRD §4). AudioRecord captures raw
 * PCM at exactly the target format (no resampling step); a WAV header is
 * written up front with placeholder sizes and patched on stop. The app owns
 * consent UX, runtime permission request, and deleting recordings after
 * inference. This module never uploads audio; there is no cloud speech path.
 */
object AudioRecorderService {
  private val lock = Any()
  private var recorder: AudioRecord? = null
  private var thread: Thread? = null
  @Volatile private var recording = false
  private var outputFile: File? = null
  private var maxDurationMs: Int = DocumentCaps.MAX_AUDIO_DURATION_MS
  @Volatile private var bytesWritten: Long = 0

  fun start(context: Context, output: File, maxDurationMs: Int) {
    synchronized(lock) {
      if (recorder != null) {
        throw documentError("recording_in_progress", "A recording is already in progress.")
      }
      if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO)
        != PackageManager.PERMISSION_GRANTED
      ) {
        throw documentError(
          "microphone_permission_denied", "Microphone permission was not granted."
        )
      }
      val minBuffer = AudioRecord.getMinBufferSize(
        DocumentCaps.AUDIO_SAMPLE_RATE,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT
      )
      if (minBuffer <= 0) throw documentError("unsupported", "16 kHz mono PCM capture is unsupported.")
      val record = AudioRecord.Builder()
        .setAudioSource(MediaRecorder.AudioSource.MIC)
        .setAudioFormat(
          AudioFormat.Builder()
            .setSampleRate(DocumentCaps.AUDIO_SAMPLE_RATE)
            .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .build()
        )
        .setBufferSizeInBytes(minBuffer * 2)
        .build()
      if (record.state != AudioRecord.STATE_INITIALIZED) {
        record.release()
        throw documentError("io_error", "Audio recorder could not initialise.")
      }
      val cappedMs = maxDurationMs.coerceIn(1, DocumentCaps.MAX_AUDIO_DURATION_MS)
      val maxPcmBytes = DocumentCaps.AUDIO_SAMPLE_RATE * 2L * cappedMs / 1000
      this.recorder = record
      this.outputFile = output
      this.maxDurationMs = cappedMs
      this.bytesWritten = 0
      this.recording = true
      record.startRecording()
      thread = Thread({
        FileOutputStream(output).use { out ->
          out.write(wavHeader(0)) // placeholder, patched on stop
          val buffer = ByteArray(minBuffer)
          var total = 0L
          while (recording && total < maxPcmBytes) {
            val toRead = minOf(buffer.size.toLong(), maxPcmBytes - total).toInt()
            val read = record.read(buffer, 0, toRead)
            if (read > 0) {
              out.write(buffer, 0, read)
              total += read
              bytesWritten = total
            } else if (read < 0) {
              break
            }
          }
          out.flush()
          out.fd.sync()
        }
      }, "medora-audio-recorder").apply { start() }
    }
  }

  fun stop(): Map<String, Any?> {
    val record: AudioRecord
    val output: File
    val capMs: Int
    synchronized(lock) {
      record = recorder ?: throw documentError("no_recording", "No recording is in progress.")
      output = outputFile ?: throw documentError("no_recording", "No recording is in progress.")
      capMs = maxDurationMs
      recording = false
      recorder = null
      outputFile = null
    }
    try {
      record.stop()
    } catch (e: Exception) {
      // Already stopped (e.g. hit the duration cap); file is still valid.
    }
    thread?.join(2000)
    thread = null
    record.release()
    val pcmBytes = bytesWritten
    patchWavHeader(output, pcmBytes)
    return mapOf(
      "path" to output.absolutePath,
      "sampleRate" to DocumentCaps.AUDIO_SAMPLE_RATE,
      "channels" to 1,
      "bitsPerSample" to 16,
      "durationMs" to minOf(capMs.toLong(), pcmBytes * 1000 / (DocumentCaps.AUDIO_SAMPLE_RATE * 2)),
      "bytes" to output.length()
    )
  }

  fun cancel() {
    val record: AudioRecord?
    val output: File?
    synchronized(lock) {
      record = recorder
      output = outputFile
      recording = false
      recorder = null
      outputFile = null
    }
    try {
      record?.stop()
    } catch (e: Exception) {
      // Best effort cleanup.
    }
    thread?.join(2000)
    thread = null
    record?.release()
    output?.delete()
  }

  /** Canonical 44-byte PCM WAV header: 16 kHz, mono, 16-bit. */
  private fun wavHeader(pcmBytes: Long): ByteArray {
    val header = ByteArray(44)
    fun ascii(offset: Int, text: String) {
      text.toByteArray(Charsets.US_ASCII).copyInto(header, offset)
    }
    fun le16(offset: Int, value: Int) {
      header[offset] = (value and 0xff).toByte()
      header[offset + 1] = ((value shr 8) and 0xff).toByte()
    }
    fun le32(offset: Int, value: Long) {
      for (i in 0 until 4) header[offset + i] = ((value shr (8 * i)) and 0xff).toByte()
    }
    val sampleRate = DocumentCaps.AUDIO_SAMPLE_RATE
    ascii(0, "RIFF"); le32(4, 36 + pcmBytes); ascii(8, "WAVE")
    ascii(12, "fmt "); le32(16, 16); le16(20, 1); le16(22, 1)
    le32(24, sampleRate.toLong()); le32(28, sampleRate * 2L)
    le16(32, 2); le16(34, 16)
    ascii(36, "data"); le32(40, pcmBytes)
    return header
  }

  private fun patchWavHeader(output: File, pcmBytes: Long) {
    RandomAccessFile(output, "rw").use { raf ->
      raf.seek(0)
      raf.write(wavHeader(pcmBytes))
      raf.fd.sync()
    }
  }
}
