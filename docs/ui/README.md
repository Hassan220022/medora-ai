# Medora AI — UI Documentation Index

Purpose: make every screen, widget, and layout in Medora AI editable by any
agent or human **without reverse-engineering the codebase**. Each file below
maps 1:1 to source files, gives exact props/tokens/routes, and ends with
edit recipes. If a doc and the source disagree, the source wins — fix the doc
in the same change.

Repo rules that outrank everything here: `../../AGENTS.md` (root) and
`../../docs/PRD_v2.md`.

## The files

| File | Covers | Source of truth |
|---|---|---|
| [mobile-onboarding.md](mobile-onboarding.md) | Welcome, language, role, capability, privacy, local-only, sign-in, verification-status, model-download screens + root index/lock gate | `apps/mobile/app/index.tsx`, `apps/mobile/app/_layout.tsx`, `apps/mobile/app/(onboarding)/` |
| [mobile-patient.md](mobile-patient.md) | Patient tab bar + Home, Chat, Records, Profile and hidden routes (scanner, document-preview, extraction-review, lab-results, timeline, medications, medication-reference, visit-prep, summary-export, conversations, permissions) | `apps/mobile/app/(patient)/` |
| [mobile-clinician.md](mobile-clinician.md) | Doctor tab bar + role gate, Home, Patients, AI workspace, Settings and hidden routes (verified-profile, patient-directory, create-patient, patient-context, source-viewer, review-queue, consultation-draft, soap-editor, reference-library, report-editor, approval-export) | `apps/mobile/app/(doctor)/` |
| [mobile-shared.md](mobile-shared.md) | Shared screens: settings, model-manager, storage, security, export-delete, support, appointments, sharing, clinic-membership, consent-history | `apps/mobile/app/(shared)/` |
| [mobile-components.md](mobile-components.md) | All 17 exported components: exact props, variants, layout tree, theme + accessibility, real usage, per-component edit guide | `apps/mobile/src/ui/components.tsx`, `apps/mobile/src/theme/ThemeProvider.tsx` |
| [admin-pages.md](admin-pages.md) | Next.js admin console pages: login, dashboard, verification queue/detail, models, references, organizations, audit, deletion queue, settings | `apps/admin/` (App Router) |
| [admin-components.md](admin-components.md) | Admin shell, tables, forms, banners, theme handling | `apps/admin/` components + global CSS |
| [design-tokens.md](design-tokens.md) | Every token: spacing, radius (+ nested formula), type scale, text styles, light/dark colors, motion, touch target — and where each is consumed | `packages/design-system/src/index.ts` |
| [editing-playbook.md](editing-playbook.md) | Step-by-step recipes: add a page/card/tab/form field, change copy/color, loading/empty/error states, verification commands, traps list | Whole repo |

## How to use these docs

1. **Find the screen** in the matching `mobile-*.md` / `admin-*.md` file.
   It names the exact source file, route, layout tree, data hooks, and
   copy keys.
2. **Check the component catalog** ([mobile-components.md](mobile-components.md))
   before writing new UI. If a component exists, reuse it; never fork a
   local copy with slightly different padding.
3. **Check tokens** ([design-tokens.md](design-tokens.md)) before hardcoding
   any number or hex. There is a token for almost everything; if there
   isn't, that is a design decision to flag, not a value to invent.
4. **Follow the recipe** in [editing-playbook.md](editing-playbook.md) for
   the kind of change you are making, including its verification steps.
5. **Verify visually** (390px + desktop, light + dark) before calling any
   UI change done. Commands are in the playbook.

## Golden rules

These are standing instructions (AGENTS.md + integration findings). Breaking
one is a defect, not a style choice.

1. **One typeface: Manrope.** Weights 400/500/600 only
   (`Manrope_400Regular`, `Manrope_500Medium`, `Manrope_600SemiBold`, loaded
   in `apps/mobile/app/_layout.tsx`). No italics, no ultra-bold (700+ maps
   to SemiBold in `fontFor`). Type sizes only from the scale:
   12/14/16/18/20/24/30/36.
2. **Flat backgrounds.** No gradients (sole exception: hero heading text on
   web), no glows, no purple-gradient AI slop, no invented
   prices/stats/testimonials.
3. **No Material icons.** Phosphor-style only. Current tab bars use text
   glyphs (`⌂ ◐ ▤ ◉ ≡`) in `TabGlyph` — keep that pattern or replace with
   Phosphor, never Material.
4. **Spacing/radius from tokens only.** Spacing steps
   2/4/8/12/16/24/32/40/48/64/80/96 (`spacing[25]`…`spacing[900]`);
   radius `sm/md/lg/xl/2xl/full`; nested elements use `nestedRadius()`.
5. **48px minimum touch target** (`minTouchTarget`). Every pressable —
   Button, Chip, ListRow, ToggleRow, SegmentedControl, SectionTitle
   action — already enforces it. New pressables must too.
6. **Skeletons, empty, and error states are mandatory.** Loading →
   `Skeleton`; no data → `EmptyState`; failure → `ErrorState` with retry.
   A blank screen or a lone spinner is unfinished work.
7. **Verify 390px + desktop, light + dark, by looking at the rendered
   page** before calling UI done. Typecheck passing is not visual proof.
8. **One global disclaimer — never per-page duplicates.** The disclaimer
   footer is rendered once in `apps/mobile/app/_layout.tsx`
   (`RootNavigator`, plus the lock screen). Do **not** add `<Disclaimer/>`
   to individual screens; that bug shipped once (22 screens) and was
   removed. Copy lives in `packages/medical-policy` (`DISCLAIMER`).
9. **Honest unavailable states.** No model downloaded, engine unavailable,
   backend unconfigured, Arabic gated — the UI must say so plainly
   (e.g. "Model not downloaded — AI explanations are unavailable…").
   Never fake AI output, never silently fall back to cloud inference.
10. **No invented medical content.** No diagnoses, dosing, reference
    ranges, citations, or drug facts that didn't come from a confirmed
    document or a vetted source. OCR values require user confirmation
    before explanation; range flags are deterministic code against the
    printed range only.
11. **Role authorization in services/backend, not hidden tabs.** The
    doctor layout gates on `can(role, "clinician_workspace")`; hiding a
    tab is never the security boundary.
12. **Arabic is gated.** Strings and red-flag patterns exist, but
    `ARABIC_EVALUATION_GATE = false` in `apps/mobile/src/i18n/index.ts`
    until Arabic OCR/clinical evaluation passes. Keep en/ar key parity;
    never flip the gate as a "translation" change.
13. **Pushed ≠ deployed ≠ verified.** Report exactly what ran, where, and
    what remains blocked (device, license, clinical, store).

## Where things live (quick map)

```text
packages/design-system/src/index.ts   tokens (spacing/radius/type/themes/motion)
packages/medical-policy/src/index.ts  DISCLAIMER, red flags, role capabilities
packages/contracts/src/index.ts       AiOutput + shared Zod schemas
apps/mobile/src/ui/components.tsx     17 shared components (the widget library)
apps/mobile/src/theme/ThemeProvider.tsx  useTheme() → { theme, scheme }
apps/mobile/app/_layout.tsx           fonts, i18n, lock gate, global disclaimer
apps/mobile/app/(patient)/_layout.tsx patient tabs (Home/Chat/Records/Profile)
apps/mobile/app/(doctor)/_layout.tsx  doctor tabs (Home/Patients/AI workspace/Settings)
apps/mobile/src/i18n/{en,ar,index}.ts copy keys, Arabic gate
apps/admin/                           Next.js admin console
```
