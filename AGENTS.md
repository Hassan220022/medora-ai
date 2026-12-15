# Medora AI — Implementation Rules

Source of truth: `docs/PRD_v2.md`. Production software. No fake medical AI output presented as real.
Synthetic data only. No weights, records, keys, certs, or real patient fixtures in Git.

## Ownership partitions (parallel teams — do not edit outside your partition)
- Team A (mobile): `apps/mobile/**` except `apps/mobile/modules/**`
- Team B (native): `apps/mobile/modules/**`, `apps/mobile/plugins/**`, `model-registry/**`
- Team C (backend): `apps/api/**`, `infra/neon/**`, `infra/api/**`
- Team D (admin): `apps/admin/**`
- Team E (eval/docs/CI): `evaluation/**`, `docs/**` (except PRD_v2.md), `.github/**`, `infra/cloudflare/**`
- Orchestrator: root files, `packages/**`, integration, verification

## Shared contracts
All teams code against `packages/contracts` (Zod schemas + types), `packages/medical-policy`
(safety policy, red flags, role gates), `packages/prompts` (role templates), and
`packages/design-system` (tokens). If a contract is missing something, extend it in your
partition report — do not fork it locally.

## Non-negotiables from the PRD
- Offline-first; no silent cloud inference fallback; no Ollama/Python/external model API on phone.
- No autonomous diagnosis, prescribing, dosing changes, emergency clearance, diagnostic-image interpretation.
- OCR values require user confirmation before explanation. Deterministic range checks only.
- No PHI in logs, URLs, crash reports, public caches, model bucket, or generic persisted caches.
- SQLCipher local vault; keys in platform key store; records never in SecureStore.
- Role authorization enforced in services/backend, not only hidden tabs.
- Structured AI output validated with Zod; invalid output -> abstention/safe plain text.
- English first; Arabic RTL strings included but gated behind evaluation flag.
- Supabase is excluded. Neon PostgreSQL is the remote DB; D1 documented as alternative only.

## Design rules (Mikawi standing instructions)
- landing_page_design skill visual system: Manrope (one typeface), no italics, no ultra-bold,
  type scale steps only (12/14/16/18/20/24/30/36), spacing tokens 2/4/8/12/16/24/32/40/48/64/80/96,
  flat backgrounds (no gradients except hero heading text on web), Phosphor-style icons (no Material),
  motion cubic-bezier(0.22,1,0.36,1), skeleton loaders, empty/error states, focus rings.
- Verify 390px + desktop, light + dark, before calling UI done.
- No invented prices/stats/testimonials. No purple-gradient AI slop.

## Verification honesty
Pushed != deployed != verified. Simulator/web checks never prove real-device MedGemma performance.
Report exactly what ran, where, and what remains blocked (device, license, clinical, store).
