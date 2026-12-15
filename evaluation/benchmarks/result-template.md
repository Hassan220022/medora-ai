# Result template

Copy `result-template.json` to `results/<date>-<device>-<backend>-<modality>.json`
per measured run and fill every field. Rules:

- `status`: `pass` only if every gate in `gates` that applies is `true` and
  no scenario failed; `fail` if measured and any gate/scenario failed;
  `blocked` if the run could not be executed (state why in `notes`).
- `device.simulator: true` results are supplementary and can never satisfy a
  release gate. Gate evidence requires a named physical device.
- Null metrics mean "not measured" — never estimate or copy from another run.
- Record failures (crashes, OS terminations, thermal throttling, hash/cancel/
  low-storage behavior) in `notes`; discarded runs must be listed with reasons.
- Synthetic fixture inputs only; no real patient data in prompts or notes.
- `results/example-synthetic-result.json` shows the shape only:
  **EXAMPLE NOT MEASURED** — do not cite it as evidence.

| Field | Meaning |
|---|---|
| metrics.coldLoadSec / coldTtftSec | Fresh process: load to ready / to first token |
| metrics.warmTtftP50Sec / P95Sec | Warm time-to-first-token percentiles (gate p95 <= 5 s) |
| metrics.tokensPerSecMedian / P10 | Decode rate excluding TTFT (gate median >= 10) |
| metrics.peakRssGB | Peak resident memory during load + generation |
| metrics.thermalStart/End | Platform thermal state around the workload |
| scenarios.* | pass/fail/not-run per protocol scenario in `README.md` |
