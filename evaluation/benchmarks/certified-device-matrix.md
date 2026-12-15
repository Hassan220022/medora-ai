# Certified device matrix

Admission is per physical device + OS + model variant, proven by a warm/cold
smoke test — **12 GB RAM is not a guarantee** (PRD section 4). Feature-level
gating: text, OCR, image, audio, and tool calling are certified independently.
No marketing claim of universal compatibility.

## Admission rules
| Tier | Rule | Experience |
|---|---|---|
| Certified | 12 GB+ total RAM, OS floor met, allowlisted device, GPU/runtime compatible, enough free disk, passes cold/warm smoke + stress runs | Full certified feature set for that device |
| Experimental | 8-11 GB RAM, OS floor met | Opt-in/beta only, reduced context (4096) and feature set as validated; clearly labeled experimental |
| Non-AI | <8 GB RAM, below OS floor, or failed smoke test | Non-AI features only (documents, timeline, organization); no model download offered |

- OS floors: **iOS 18+** and **Android 13+** (proposed baselines; use the
  stricter of SDK/runtime/store minimums when they differ).
- Admission inputs: OS/runtime support, physical-device allowlist, actual
  available memory, GPU compatibility, disk space, model variant.
- A device leaves the certified list on any critical safety/privacy defect,
  repeated OS termination, or failure to meet release gates; re-admission
  requires a fresh measured run (see `README.md` protocol).

## Device test groups (minimum plan, PRD section 8)
| Group | Devices to cover | Focus |
|---|---|---|
| iOS high | Current high-memory iPhone (12 GB+ class) | Certified baseline: TTFT/tok-s gates, Face ID, background download |
| iOS lower | Lower-memory supported iPhone (8-11 GB class) | Experimental tier behavior, memory termination, lock/interruptions |
| iPad | Current iPad (12 GB+ class where available) | Layout, multitasking/memory pressure, Touch ID/Face ID |
| Android Pixel | Current Pixel (GPU; TPU where supported) | Certified baseline, cpu/gpu/tpu backends |
| Android Samsung | Samsung flagship (12 GB+ class) | OEM battery restrictions, process death, permissions |
| Android alt-chipset | Alternative-chipset high-memory phone | GPU/driver compatibility beyond Pixel/Samsung |
| Android midrange | Midrange device (8-11 GB, and a <8 GB control) | Experimental limits; <8 GB must land in non-AI mode |
| Android tablet | Current Android tablet | Layout, memory pressure, OEM behavior |
| Both | Lowest declared OS + current OS per platform | Fresh install, upgrade, airplane mode, denied permissions, low storage, interrupted download, hash failure, cancel, thermal load, 20-turn session, PDF/camera/audio, RTL, VoiceOver/TalkBack |

Specific make/model/OS builds are recorded in each result file; this matrix
names classes, not marketing claims. A class is "certified" only with
measured, passing results in `results/` for a named physical device.
