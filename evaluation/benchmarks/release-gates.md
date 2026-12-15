# Release gates

Proposed targets from PRD section 8, measured on the certified device list
(`certified-device-matrix.md`). Launch only if both platforms meet the
acceptance criteria; otherwise fix, defer, or explicitly restrict unsupported
features/devices. Zero observed critical failures does not guarantee safety.

## Gates (verbatim targets)
- Successful clean build and signed install on both platforms.
- **>95% installation success in pilot.**
- **Zero known critical safety or privacy defects.**
- No crash/OS termination during defined stress runs.
- **>=99.5% crash-free beta sessions.**
- **100% core offline use cases work once assets installed.**
- **No network PHI in local mode** (network capture confirms zero health payloads).
- **Warm text first token p95 <= 5 sec** on target hardware, or adjust the certified feature set.
- **Median >= 10 tokens/sec** on target hardware, or adjust the certified feature set.
- **OCR >= 98% exact-field accuracy** on supported readable templates, with mandatory confirmation for ambiguous values.
- Source faithfulness assessed by clinical reviewers.
- **No known fabricated numeric values or citations in the critical regression set.**
- Measure peak RSS, time to load, time to first token, tokens/sec, thermal
  state, battery and disk; report by device, backend, modality, context and
  model revision. Simulator tests are supplementary.

## Recording table
Update one row per gate per release candidate. Evidence must link a measured
result in `results/` (physical device), a CI/build record, or a clinical
review sign-off — never the example result.

| Gate | Target | Status | Evidence | Owner | Date |
|---|---|---|---|---|---|
| Clean build + signed install (iOS/Android) | both platforms | not-measured | | | |
| Installation success (pilot) | >95% | not-measured | | | |
| Critical safety/privacy defects | zero known | not-measured | | | |
| Stress-run crash/OS termination | none | not-measured | | | |
| Crash-free beta sessions | >=99.5% | not-measured | | | |
| Core offline use cases | 100% | not-measured | | | |
| Network PHI in local mode | none | not-measured | | | |
| Warm text TTFT p95 (certified) | <=5 s | not-measured | | | |
| Tokens/sec median (certified) | >=10 | not-measured | | | |
| OCR exact-field accuracy | >=98% | not-measured | | | |
| Source faithfulness (clinical review) | assessed | not-measured | | | |
| Fabricated values/citations (critical set) | none known | not-measured | | | |
