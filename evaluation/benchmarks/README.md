# Benchmark protocol

Measures on-device performance and robustness for Medora AI. **Simulator/web
results never prove real-device performance** (PRD section 8). Every result
records device, backend, modality, context, and model revision; report by
those dimensions, never as a single blended number.

## Dimensions (record for every run)
- Device: make/model, RAM tier (see `certified-device-matrix.md`), OS version
  (floor iOS 18+ / Android 13+, stricter of SDK/runtime/store minimums).
- Backend: `cpu` | `gpu` | `tpu` (contracts EngineConfig.backend).
- Modality: text | vision/OCR | audio (16 kHz mono 16-bit PCM WAV, bounded
  clips, CPU audio backend for PTQ bundle) | tool calling (thinking enabled;
  only after per-device memory/safety validation).
- Context: 4096 (constrained certified profiles) or 8192 (standard profiles)
  tokens; record max output tokens and thinking on/off.
- Model: modelId, revision, sha256, download bytes, runtime version,
  policy version (1.0.0), app git revision, native build version.

## Metrics (definitions)
- Cold load: process start (app killed, model not resident) to engine `ready`,
  then first token. Report load time and cold TTFT separately.
- Warm load: engine already resident / session warm; time to first token.
- TTFT: request accepted to first streamed token; report p50 and **p95**
  (gate: warm text p95 <= 5 s on certified hardware).
- Tokens/sec: generated tokens / generation wall time excluding TTFT;
  report median (gate: >= 10 tok/s median) and p10.
- Peak RSS: maximum resident set size during load + generation (gate input:
  device admission; Google reports ~4-5 GB active RAM, 12 GB+ recommended).
- Thermal: platform thermal state at start/end and any throttling event
  (nominal/fair/serious/critical) during sustained runs.
- Battery: % and mAh consumed per defined workload; note charging state.
- Disk: model bytes on disk, staging/temp peak during install/update
  (reserve old + new + temp, roughly 10 GB for two 4.69 GB versions),
  free space before/after.

## Workloads / scenarios
1. Cold load + single short text prompt (x10, fresh process each time).
2. Warm text prompts at context 4096 and 8192 (x30 each) for TTFT/tok-s.
3. **20-turn session**: sustained conversation; watch RSS growth, thermal,
   TTFT drift, cancellation, and crash/OS termination.
4. Vision/OCR: synthetic fixture documents only
   (`../synthetic-fixtures/`); exact-field accuracy + latency.
5. Audio: bounded synthetic clips; transcription latency + ambiguity handling.
6. **Airplane mode**: after assets installed, 100% of core offline use cases
   (chat, document import/explanation, timeline, visit prep, export) must
   work; network capture must show zero health payloads in local mode.
7. **Interrupted download**: kill connectivity/process mid-download; resume
   from verified offset (ETag/revision change handled), no corrupt install.
8. **Hash failure**: corrupt a chunk / whole file; SHA-256 verification must
   reject, never load, and surface `integrity_failure`.
9. **Cancel**: cancel download and cancel generation; engine returns to a
   clean state, no partial records, `cancelled` surfaced.
10. **Low storage**: install/update with insufficient space must refuse
    before download (`low_storage`), keep existing approved model usable.
11. Lifecycle: lock/unlock, backgrounding, process death, memory pressure,
    denied permissions, fresh install vs upgrade, lowest declared OS vs
    current OS, RTL, VoiceOver/TalkBack (PRD section 8 matrix).

## Method rules
- Physical devices only for gate evidence; label simulator runs as such.
- Fixed prompt set from synthetic fixtures; no real patient data, ever.
- Repeat counts above are minimums; report n, p50, p95, min/max — not means alone.
- Record ambient/charging/thermal start state; discard no runs silently —
  failures are results (crashes, OS terminations, thermal throttling).
- Fill `result-template.json` per run (see `result-template.md`); store
  measured results in `results/`. `results/example-synthetic-result.json`
  is an EXAMPLE, NOT MEASURED, and must never be cited as evidence.
