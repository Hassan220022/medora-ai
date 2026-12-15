# ADR-0004: No silent cloud inference fallback

- **Status:** Proposed (non-negotiable in PRD/AGENTS.md; formal acceptance pending)
- **Date:** 2026-12-15 (per PRD v2.0)
- **Deciders:** Product, clinical safety, privacy/security

## Context

The product promise is offline-first, on-device inference with no server token
charges and no health payloads leaving the device in local mode. A silent fallback
to a remote model when the local engine is absent, unsupported, slow, or failing
would break that promise, change the data-residency and regulatory posture without
consent, and make clinical evaluation non-reproducible (different model, different
behavior). The default API therefore has no `/chat/completions`.

## Decision

**Never silently substitute remote inference.** When local AI is unavailable the app:

1. Shows the explicit engine state (`unsupported / absent / downloading / verifying /
   error` with typed codes such as `unsupported_device`, `memory_pressure`,
   `thermal_limit`, `integrity_failure`, `offline_asset_unavailable`).
2. Keeps non-AI features working (records, timeline, confirmed values, deterministic
   range flags, visit-prep checklists, export/delete).
3. Offers the consented model download where the device is capable, or explains why
   it is not — without marketing claims of universal compatibility.
4. Abstains rather than improvising medical content.

Any future connected-inference feature would be a new, separately approved product
decision requiring: explicit opt-in consent, updated privacy policy/terms and store
labels, vendor contract/residency review, clinical evaluation of that exact model,
and a superseding ADR. It must never be enabled by a server flag alone for existing
local-mode users.

## Consequences

- Positive: privacy claim stays auditable (network-capture test: zero health payloads
  in local mode); evaluation results map to one known model/policy/reference version;
  no per-token server cost in P0.
- Negative: lower-end devices get a reduced feature set; support must explain device
  gating honestly; model download size (4.69 GB) is a real adoption cost.
- Marketing, store listings, and support scripts must not imply cloud AI backup.

Refs: PRD §§1, 4, 6, 8–9; [data flow](../architecture/data-flow.md).
