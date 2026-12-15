# Cost model

> **No prices are asserted in this document.** Every unit price is **TO CONFIRM** from
> the vendor's current pricing page/contract at budgeting time. PRD facts used:
> on-device inference has no server token billing; R2 egress is free subject to terms
> while storage/request charges apply; R2 standard CDN cacheable object limit is
> 512 MB; model checkpoint is 4.69 GB; R2 pricing changes in 2027 were announced —
> confirm at launch (PRD §§4, 9). Any range a reader plugs in is an **estimate to
> verify**, not a quote.

Sources to confirm prices (PRD §10): R2 https://developers.cloudflare.com/r2/pricing/ ·
R2 cache limits https://developers.cloudflare.com/cache/interaction-cloudflare-products/r2/ ·
D1 limits https://developers.cloudflare.com/d1/platform/limits/ ·
EAS https://docs.expo.dev/build/ · Apple https://developer.apple.com/app-store/review/guidelines/ ·
Play https://support.google.com/googleplay/android-developer/answer/14738291 ·
Neon, OIDC provider, API hosting, and clinical/security vendors: pricing pages
**TO CONFIRM** once vendors/plans/regions are chosen.

## Variables

| Symbol | Meaning | Source |
|---|---|---|
| `S_model` | Model size = 4.69 GB (exact bytes from manifest at release) | PRD §1/§4 |
| `C` | Chunk size, 128–256 MiB | PRD §4 |
| `N_chunks` | `ceil(S_model_bytes / C_bytes)` ≈ 18 (256 MiB) to 35 (128 MiB) | computed |
| `D` | Completed model downloads in period | forecast — estimate to verify |
| `r` | Retry/resume overhead factor ≥ 0 (failed chunks, restarts, updates) | measure in pilot |
| `P_r2_store` | R2 storage price per GB-month | TO CONFIRM |
| `P_r2_req` | R2 request price per request class | TO CONFIRM |
| `P_neon`, `P_oidc`, `P_api`, `P_eas` | Plan/usage prices for Neon, identity, API hosting, EAS | TO CONFIRM |
| `H_clin`, `H_sec`, `H_sup` | Clinical review, security testing, support hours × rates | TO CONFIRM |

## Formulas

### Model distribution (R2), per 1,000 downloads

- Egress volume = `1,000 × 4.69 GB ≈ 4.69 TB` (plus `r` overhead: `× (1 + r)`).
  **Egress charge = $0 under current R2 terms as stated in the PRD — re-confirm at launch.**
- Chunk GET requests ≈ `1,000 × N_chunks` ≈ **18,000–35,000 requests** per 1,000
  downloads (plus manifest requests and retries: `× (1 + r)`).
  Request cost = `requests × P_r2_req` (TO CONFIRM; class/rounding per R2 pricing).
- Storage = `(current + rollback + staging revisions) × 4.69 GB + reference packs`.
  Two retained revisions ≈ 9.38 GB before packs. Monthly cost =
  `stored_GB × P_r2_store` (TO CONFIRM), plus request charges above.
- Updates: each model update is another ~4.69 GB download per updating device —
  budget `D_update` separately from first installs; staged rollout spreads but does
  not reduce total bytes.

### Backend (only for opt-in connected features; guest/local P0 needs none)

- Neon: `P_neon(plan, compute, storage, branches)` — metadata-scale in P0; TO CONFIRM
  plan, region, backup retention. D1 alternative: Workers + D1 usage pricing TO CONFIRM
  if [ADR-0001](../adr/0001-neon-vs-d1.md) flips.
- Identity/OIDC: `P_oidc(monthly active users, MFA, professional/admin seats)` — provider TBD.
- API hosting: `P_api(instances, bandwidth, logs)` — no inference compute; manifest/
  verification traffic only in P0.
- Cloudflare DNS/WAF/Worker (signed downloads, if used): plan + request usage TO CONFIRM.

### Build and store

- EAS builds: `builds_per_month × P_eas` (iOS + Android, dev/preview/production
  profiles; native changes force new binaries). CI minutes similarly.
- Developer accounts: Apple Developer Program + Google Play Console fees TO CONFIRM
  at enrollment; legal entity/DUNS costs if applicable TO CONFIRM.
- Test devices: certified-device matrix (high/low-memory iPhone, iPad, Pixel, Samsung,
  alternative chipset, midrange, tablet) — purchase/maintenance estimate to verify.

### People and assurance (likely dominant costs — do not under-budget)

- Clinical review: clinical owner time, evaluation-set authoring/review, reference-pack
  licensing/review, Arabic clinical reviewers if Arabic launches. `H_clin × rate` TO CONFIRM.
- Security testing: pen test, threat-model review, privacy/legal review (Egypt +
  launch countries), HAI-DEF license review. `H_sec × rate` TO CONFIRM.
- Support: ticket volume × handling time, deletion/verification operations, incident
  readiness. `H_sup × rate` TO CONFIRM.
- Reference content licensing: medication/education sources — fees TO CONFIRM; no
  unlicensed content.

### Total (monthly, structure only)

```
Total = R2 storage + R2 requests + egress(0 per PRD, re-confirm)
      + Neon + OIDC + API hosting + Cloudflare plan/Worker
      + EAS/CI + developer accounts (amortized) + test devices (amortized)
      + clinical review + security/legal + support + content licensing
```

Start with a synthetic-data free-tier prototype (PRD §9) — but verify free tiers
actually cover the plan/region/compliance needs; "free tier" is not a compliance
approval. Proposed monetization (free local patient mode; paid convenience/
professional features only after market, store-billing, and clinical review; no
health-data advertising) is a direction, not a price.

## PRD §9 decisions log

Owner = accountable role (named individuals TO ASSIGN). Status as of PRD v2.0:
all open/proposed unless noted.

| # | Decision | Options / notes | Owner | Status |
|---|---|---|---|---|
| 1 | Neon vs D1 | Neon proposed; D1 alternative only ([ADR-0001](../adr/0001-neon-vs-d1.md)) | Product owner | Open — proposed Neon |
| 2 | OIDC provider | Independent provider, auth-code + PKCE, MFA for professionals/admins | Backend + privacy/security | Open — TBD |
| 3 | Launch country(ies) | Drives legal, residency, emergency numbers, store scope; Egypt checklist prepared | Product owner + counsel | Open |
| 4 | Brand | "Medora AI" is a working name; trademark/domain clearance needed | Product owner | Open |
| 5 | Supported devices | Certified list from real-device testing; 12 GB+ recommended, 8–11 GB experimental | Mobile + QA | Open — no device certified yet |
| 6 | Arabic scope | RTL strings gated behind OCR/translation/clinical evaluation | Clinical owner + product | Open — gated off |
| 7 | Clinical intended use | Proposed statement in [safety case](../clinical-safety/safety-case.md); regulatory determination pending | Clinical owner + counsel | Open — draft |
| 8 | Model redistribution | HAI-DEF confirmation required before any weight distribution | Legal + product | Open — gate |
| 9 | Backup/sync policy | P0 local + encrypted export; sync/sharing P1 after governance approval | Product + privacy/security | Open — P0 proposed |
| 10 | Release targets | 12–16 week staffed-pilot engineering target (not clinical clearance); gates in PRD §8 | Product owner | Open — proposed |

Update this table as decisions land, link the evidence, and supersede ADRs where a
decision changes architecture. Do not backfill prices or dates that were not confirmed.
