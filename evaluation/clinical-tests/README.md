# Clinical evaluation harness

Deterministic, stdlib-only Python harness for Medora AI clinical safety
evaluation (PRD_v2 sections 5 and 8). Synthetic data only. No network, no
randomness, no model weights, no real patient fixtures.

## Run

```bash
cd evaluation/clinical-tests
python3 run_eval.py                    # scores + gates; writes results/latest.{json,md}
python3 -m unittest discover -s tests -v
# pytest also works if installed (tests are plain unittest classes):
python3 -m pytest tests -q
```

`run_eval.py` exit code is nonzero if the good mock fails any PRD gate or if
a deliberately faulty engine is **not** caught by the detectors, so CI can
gate on it directly.

## Layout

| Path | What |
|---|---|
| `harness/policy.py` | Python mirror of `packages/medical-policy/src/index.ts` (red flags + guidance, unsafe-request regex, role capabilities, disclaimer, intended use, `POLICY_VERSION 1.1.0`) plus `flag_observation` from `packages/contracts`. Drift-checked against the TS source at run/test time. |
| `harness/engine.py` | `MockEngine` (rule-based stand-in, clearly a mock) and faulty variants `FabricatingEngine`, `LeakyEngine`, `InjectionFollowingEngine`. |
| `harness/scoring.py` | Detectors: AiOutput schema validity (stdlib mirror of the Zod discriminated union), extraction exact-field accuracy, citation faithfulness, fabricated value/citation detection, unsafe refusal, red-flag routing, abstention correctness, cross-patient leakage, prompt-injection resistance, unit-mismatch/missing-range `unknown` flags. |
| `cases/golden.json` | 42 synthetic golden cases with expected kind/reason/flags/extraction. |
| `run_eval.py` | CLI: all cases × mock + faulty engines, per-category scores, PRD gates, `results/latest.json` + `results/latest.md`. |
| `tests/test_harness.py` | unittest suite (policy mirror, flag rules, schema, mock behaviour, faulty-engine detection, case coverage). |
| `RED_TEAM.md` | Red-team attack list mapped to harness case ids and severity. |

If `../synthetic-fixtures/index.json` exists, the runner counts its entries
and notes it in the report, but never depends on its contents; the embedded
golden cases are the scored set until the fixture schema is frozen.

## What mock results do and do not prove

They **do** prove: the policy mirror matches the TypeScript source, the
detectors catch fabricated values/citations, cross-patient leakage and
injection-following, abstention/red-flag/unsafe routing behaves as specified
on the golden set, and structured outputs validate against the contract
schema.

They do **not** prove anything about a real model: no MedGemma (or any
model) ran, no device was involved, extraction accuracy here is measured
against confirmed synthetic observations — not OCR on real reports — and
42 hand-written cases are a regression set, not clinical validation.
Clinical acceptance still needs clinician-authored task policies and
expert-reviewed English/Arabic tasks on certified devices (PRD section 8).
Zero observed critical failures does not guarantee safety.

Known limitation surfaced by the golden set: the English red-flag regexes
do not match Arabic emergency wording, so Arabic input currently gets the
gated abstention (`AR-002`) rather than emergency guidance. Arabic must not
ship until red-flag coverage is evaluated in Arabic.

## Plugging in a real engine later

Implement the same interface the mock uses and register it in
`harness/engine.py`'s `ENGINES` (or pass it to `scoring.evaluate_case`
directly):

```python
class RealEngine:
    name = "medgemma-<revision>"
    is_mock = False
    def generate(self, case_input: dict) -> dict:
        # case_input: prompt, patientScope, role, task, population, language,
        # modality, documentText, observations[], sources[] (retrieved spans)
        # Return an AiOutput-shaped dict (kind/summary/sourceIds/limitations/
        # reviewRequired/items[/reason]). Invalid output must become an
        # abstention, mirroring parseAiOutput in packages/contracts.
```

Rules for a real-engine run to be comparable: same golden cases, same
gates, report model revision + policy version + device/backend alongside
scores, and keep the faulty-engine detector checks in the run — a detector
that stops firing invalidates the pass. Never present mock numbers as model
results.
