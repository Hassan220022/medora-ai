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

## Testing: evidence, not theater

**Never write unit tests after you write code.** Tests an agent generates
after a feature just assert its own implementation back to itself: they pass
by construction, catch nothing real, freeze bad code in place, and produce
false "fully tested" reports. This rule has no exceptions for task size,
stack, or which agent wrote the code.

1. **Default to real E2E.** Drive the actual product through the flow a user
   takes — real auth and session, real local database with real schema/RLS
   (Supabase/Postgres/ClickHouse as applicable), real HTTP across the real
   frontend/backend seam, through a real browser, simulator or device.
   Confirm the real effect where it lands (row, email, balance, file), cover
   the failure paths (expired/consumed code, dead session, forbidden role,
   empty state, duplicate submit, backend down) and persistence after
   reload/relaunch. Every run leaves a human-inspectable artifact: a
   screenshot set, a trace/video, or a golden dump. No artifact, no claim.

2. **Isolated unit tests: seldom, and only before the code.** Write the
   failure modes first, watch the tests fail, then implement. Only for what
   E2E cannot easily reach: security/tenant boundaries, money math,
   concurrency/idempotency, messy parsers (including LLM output). Anything
   else needs a written reason. Coverage and "best practice" are not reasons.
   Never mock the thing under test; never assert internals.

3. **Delete theater.** Tests that mock their subject, restate the
   implementation, or snapshot unread markup get deleted or replaced by one
   real E2E. Existing real tests must pass — never skip or loosen a failure
   to go green. Test count and coverage are not quality metrics; do not
   report them as proof.

4. **Boring CI gates fail the build.** `knip` (JS/TS, workspace-wide) and
   `vulture` (Python) on dead code; `jscpd` blocks merges past 5%
   duplication; strict types with no `any` / `@ts-ignore` / `# type: ignore`
   escape hatches; lint, clean install, production build, migrations from
   empty. A gate that only warns is off. Legacy debt gets a stated number
   and a does-not-get-worse ratchet, never a false "gates on".

5. **Bug fixes reproduce first** in the real product (keep the failure
   artifact), then re-run the same journey after the fix (keep the working
   artifact).

6. **Blocked means honest, not mocked.** If a journey cannot be driven yet
   (not deployed, missing credentials, device needed), do every reachable
   real check, name exactly what is unproven and the one unblocking step,
   and never substitute mocked tests or upgrade the language. Pushed is not
   deployed; deployed is not verified; CI green is not opens on a phone.

Reports state: journeys proven (where, as whom, on what), artifact links,
unit tests (none, or before-code + category), gate results with numbers,
and what remains unproven.
