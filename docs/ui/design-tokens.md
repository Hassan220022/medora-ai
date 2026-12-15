# Design Tokens

Source of truth: `packages/design-system/src/index.ts` (single file, no
build step — workspace packages export TypeScript source). Import in mobile:

```ts
import { spacing, radius, nestedRadius, typeScale, textStyles, fontFamily,
         lightTheme, darkTheme, motion, minTouchTarget, type Theme }
  from "@medora/design-system";
```

Admin (Next.js) mirrors these values in its global CSS variables — when you
change a token here, change the admin mirror in the same commit or the two
surfaces drift.

## Spacing

Numeric-key scale; keys are design-system steps, values are px/dp.

| Token | Value | Typical use |
|---|---|---|
| `spacing[0]` | 0 | reset |
| `spacing[25]` | 2 | hairline gaps (title/subtitle stacks) |
| `spacing[50]` | 4 | label→field gap, SegmentedControl padding |
| `spacing[75]` | 8 | chip/badge inner padding, button icon gap |
| `spacing[100]` | 12 | card inner gap, row gap, screen header gap |
| `spacing[200]` | 16 | **default**: screen padding, card padding, section gap |
| `spacing[300]` | 24 | button horizontal padding, lock-screen padding, chart pad |
| `spacing[400]` | 32 | large section separation |
| `spacing[500]` | 40 | — |
| `spacing[600]` | 48 | screen bottom padding |
| `spacing[700]` | 64 | — |
| `spacing[800]` | 80 | — |
| `spacing[900]` | 96 | — |

Rule: no raw spacing numbers in screens/components. The only sanctioned raw
values in `components.tsx` are structural (e.g. `minHeight: 96` for
multiline TextField, Skeleton default height 20, chart geometry).

## Radius

| Token | Value | Used by |
|---|---|---|
| `radius.sm` | 6 | SegmentedControl selected segment |
| `radius.md` | 8 | Button, TextField, Disclaimer, Skeleton, SegmentedControl track |
| `radius.lg` | 12 | Card, ListRow, ToggleRow, ErrorState |
| `radius.xl` | 16 | (available; large surfaces) |
| `radius["2xl"]` | 20 | (available; hero surfaces) |
| `radius.full` | 999 | Chip, Badge, ProgressBar |

**Nested radius formula** — when an element sits inside a rounded container
with a gap, its radius shrinks so corners stay concentric:

```ts
nestedRadius(outer, gap) = gap < 32 && outer - gap > 2 ? outer - gap : outer
// e.g. inner card inside radius.lg (12) with spacing[50] (4) gap → 8 = radius.md
```

Use `nestedRadius(radius.lg, spacing[100])` instead of eyeballing inner
radii.

## Typography

One typeface: **Manrope** (`fontFamily = "Manrope"`). Mobile loads three
weights in `apps/mobile/app/_layout.tsx` via `@expo-google-fonts/manrope`:
`Manrope_400Regular`, `Manrope_500Medium`, `Manrope_600SemiBold`. The app
never blocks on fonts — system font is the documented fallback.
`components.tsx` maps weight→family in `fontFor()` (600/700→SemiBold,
500→Medium, else Regular). No italics, no weight above 600.

### Type scale (`typeScale`)

| Step | fontSize / lineHeight |
|---|---|
| `xs` | 12 / 16 |
| `sm` | 14 / 20 |
| `base` | 16 / 24 |
| `lg` | 18 / 28 |
| `xl` | 20 / 28 |
| `2xl` | 24 / 32 |
| `3xl` | 30 / 36 |
| `4xl` | 36 / 40 |

No other sizes. (Tab glyphs at 18/22 and tab labels at 12 in the tab
layouts are the existing exceptions — they sit on scale steps.)

### Text styles (`textStyles`) — use these, not raw scale+weight

| Style | Scale | Weight | Used for |
|---|---|---|---|
| `heading3` | 4xl (36) | 600 | hero headings |
| `heading5` | 2xl (24) | 600 | Screen title, lock screen |
| `heading6` | xl (20) | 600 | SectionTitle |
| `title2` | lg (18) | 500 | EmptyState/ErrorState title, ListRow chevron |
| `title3` | base (16) | 500 | ListRow/ToggleRow title, AiOutputView item titles |
| `title4` | sm (14) | 500 | TextField label, Limitations heading |
| `body2` | base (16) | 500 | emphasized body |
| `body3` | base (16) | 400 | default body, TextField input, AiOutputView summary |
| `body5` | sm (14) | 500 | Chip label, SectionTitle action, SegmentedControl label |
| `body6` | sm (14) | 400 | secondary body, subtitles, Disclaimer (non-compact) |
| `buttonMd` | base (16) | 600 | Button label |
| `buttonSm` | sm (14) | 600 | small buttons |
| `caption2` | sm (14) | 400 | captions |
| `caption4` | xs (12) | 500 | Badge label, TextField error |
| `caption5` | xs (12) | 400 | meta text, helper text, Disclaimer (compact), chart labels |

In components, text is styled via the internal `txt(style, color)` helper,
which merges size/lineHeight/weight + Manrope family + theme color. In
screens, the established pattern is
`{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }`
— always pair a textStyle with a theme color and the matching Manrope
family (400→Regular, 500→Medium, 600→SemiBold).

## Color themes

`Theme` interface — 12 roles. Components consume via `useTheme()`
(`apps/mobile/src/theme/ThemeProvider.tsx`): preference from app store
(`themePreference: "system" | "light" | "dark"`, default `"system"`),
falling back to OS `useColorScheme()`. Returns `{ theme, scheme }`.

| Role | Light | Dark | Meaning |
|---|---|---|---|
| `background` | `#FAFAF7` | `#000000` | screen background (flat, warm off-white / true black) |
| `surface` | `#FFFFFF` | `#181818` | cards, rows, inputs, tab bar |
| `surfaceMuted` | `#F1F0EA` | `#1F1F1F` | secondary button, disclaimer, skeleton, segmented track |
| `text` | `#161713` | `#F4F4F0` | primary text |
| `textMuted` | `#5C5E57` | `#A8AAA2` | secondary text, placeholders, inactive tab |
| `border` | `#E3E1D8` | `#313131` | 1px card/row/input borders, chart axes |
| `accent` | `#0E6B5C` | `#3EC6AE` | primary button, selected chip, active tab, links, chart line |
| `onAccent` | `#FFFFFF` | `#06231D` | text on accent |
| `success` | `#168A4C` | `#4CC38A` | success badge, reference-range band/lines |
| `warning` | `#9A6B00` | `#E5B84B` | warning badge (action needed, abstention, demo mode) |
| `danger` | `#B3261E` | `#F28B82` | danger button, error state, field errors |
| `focus` | `#0E6B5C` | `#3EC6AE` | focused TextField border (2px) |

Rules:
- Never hardcode hex in screens/components. The one existing exception is
  Button danger foreground `"#FFFFFF"` in `components.tsx` — leave it, or
  fix it by adding an `onDanger` role to both themes (see below).
- Flat backgrounds only; no gradients/glows (web hero heading text is the
  sole exception).
- Every color must work in **both** themes — check contrast on
  `background`, `surface`, and `surfaceMuted`.

## Motion

```ts
motion = { curve: [0.22, 1, 0.36, 1], layoutMs: 500, colorMs: 300, revealMs: 700 }
```

- Curve is `cubic-bezier(0.22,1,0.36,1)` everywhere (web CSS:
  `cubic-bezier(0.22, 1, 0.36, 1)`).
- Durations: layout 500ms, color 300ms, reveal 700ms.
- Skeleton pulse is 700ms each way and **must** respect reduced motion
  (`useReducedMotion()` in `components.tsx` via `AccessibilityInfo`).
  Any new animation follows the same rule.

## Touch target

`minTouchTarget = 48`. Enforced by Button, Chip, pressable Card, ListRow,
ToggleRow, SegmentedControl segments, SectionTitle action, TextField.
Tab bar `minHeight: 56` in both tab layouts.

## Where tokens are consumed

- `apps/mobile/src/ui/components.tsx` — all 17 components (spacing, radius,
  textStyles, minTouchTarget, theme colors).
- Every screen under `apps/mobile/app/**` — `spacing`, `textStyles`,
  `useTheme()`.
- `apps/mobile/app/_layout.tsx` — lock screen, loading skeletons,
  disclaimer footer padding.
- `apps/mobile/app/(patient)/_layout.tsx` / `(doctor)/_layout.tsx` — tab
  bar colors (`accent`/`textMuted`/`surface`/`border`/`background`).
- `apps/admin/` global CSS — mirrored variables (keep in sync manually).

## Changing a token safely

1. Edit **only** `packages/design-system/src/index.ts` (orchestrator-owned;
   coordinate if your partition excludes `packages/**`).
2. If you add a `Theme` role, add it to the interface **and** both
   `lightTheme` and `darkTheme` — TypeScript will fail otherwise, which
   is the point.
3. Mirror color/spacing changes in the admin global CSS variables.
4. Grep for hardcoded copies of the old value:
   `grep -rn "#0E6B5C" apps/ packages/ --include="*.tsx" --include="*.ts" --include="*.css"`
5. Verify: `pnpm --filter @medora/mobile run typecheck`,
   `pnpm --filter @medora/mobile run test`, admin typecheck/build, then
   screenshot 390px + desktop, light + dark (see
   [editing-playbook.md](editing-playbook.md)). A token change touches
   every screen — spot-check patient home, a form screen, and admin
   dashboard at minimum.
6. Never rename/remove a token key without grepping all consumers first:
   `grep -rn "spacing\[200\]" apps/mobile | wc -l` tells you the blast
   radius.
