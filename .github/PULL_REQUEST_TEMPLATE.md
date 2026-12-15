<!--
  Medora AI PR template. Keep the description factual: what changed, how it
  was verified, and what remains blocked. Pushed != deployed != verified.
  Never paste real patient data, PHI, secrets, tokens, or model weights
  into a PR, its logs, or its screenshots. Synthetic data only.
-->

## What changed

<!-- Summary + partition touched (Team A-E / orchestrator, see AGENTS.md). -->

## Verification (actually run)

<!-- Commands, devices, environments. Simulator/web checks never prove
     real-device model performance — say which was used. -->

- [ ] `pnpm run typecheck` / `pnpm run lint` / `pnpm run test` / `pnpm run build` (or the affected subset, named below)
- [ ] API: `uv run ruff check .`, `uv run mypy`, `uv run pytest -q` (if `apps/api` touched)
- [ ] Evaluation harness run (if prompts, policy, model, or clinical behavior touched)
- [ ] UI checked at 390px and desktop, light and dark (if UI touched)

## Safety and privacy checklist

- [ ] No PHI in code, fixtures, logs, URLs, crash reports, caches, bucket keys, or screenshots; synthetic data only
- [ ] No secrets, keys, certificates, tokens, or model weights added to Git (secret scan must pass)
- [ ] No autonomous diagnosis, prescribing, dosing changes, emergency clearance, or diagnostic-image interpretation introduced
- [ ] OCR values still require user confirmation before explanation; deterministic range checks only
- [ ] Structured AI output still schema-validated; invalid output abstains / falls back to safe plain text
- [ ] Role authorization enforced in services/backend, not only by hidden UI
- [ ] No silent cloud inference fallback; offline-first behavior preserved (airplane-mode path considered)
- [ ] Local vault/key handling unchanged or reviewed (SQLCipher, platform key store, no records in SecureStore)
- [ ] New dependencies: license checked, version pinned in lockfile, SBOM impact understood
- [ ] Arabic/RTL strings, if added, remain behind the evaluation flag until clinically evaluated

## Risk and rollback

<!-- What could break, who is affected, how to revert. Name any release-gate
     impact (evaluation/benchmarks/release-gates.md) and any follow-up that needs a human. -->
