# Mobile Components Catalog

Source: `apps/mobile/src/ui/components.tsx` (471 lines, **17 exported
components**). Import path from a screen:

```ts
import { Screen, Card, Button /* … */ } from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";
```

Shared internals (not exported): `fontFor(weight)` maps 600/700→
`Manrope_600SemiBold`, 500→`Manrope_500Medium`, else `Manrope_400Regular`;
`txt(style, color)` builds a TextStyle from a `textStyles` entry + theme
color; `useReducedMotion()` subscribes to `AccessibilityInfo`. Every
component calls `useTheme()` itself — never pass theme colors as props.
Tokens: [design-tokens.md](design-tokens.md).

Conventions for all components: flat `theme.surface` + 1px `theme.border`
cards, `radius.lg` surfaces / `radius.md` controls, pressed opacity 0.85,
48px min touch target on pressables, Manrope via `txt()`.

---

## 1. Screen — page shell

```ts
{ title?: string; subtitle?: string; children: ReactNode;
  scroll?: boolean; headerRight?: ReactNode; style?: StyleProp<ViewStyle> }
```

Layout tree:
```text
View (flex 1, theme.background)
└─ ScrollView (unless scroll={false}; keyboardShouldPersistTaps="handled", no indicator)
   └─ View (flex 1, paddingH spacing[200], paddingTop spacing[200],
            paddingBottom spacing[600], gap spacing[200], + style)
      ├─ header row (only if title): [title heading5/header-role + subtitle body6/textMuted] [headerRight]
      └─ children
```
Accessibility: title is `accessibilityRole="header"`. Theme: `background`,
`text`, `textMuted`.
Real usage (`app/(patient)/index.tsx`):
```tsx
<Screen title={t("home.title", "Your health, organized")} subtitle={…}>
  <EngineBanner compact /> …
</Screen>
```
Edit guide: every page uses Screen — do not build ad-hoc page padding.
Use `scroll={false}` only for fixed layouts (e.g. chat with composer).
Changing Screen padding changes every screen; screenshot several pages.

## 2. Card — surface container

```ts
{ children: ReactNode; onPress?: () => void;
  accessibilityLabel?: string; style?: StyleProp<ViewStyle> }
```
Static `View` without `onPress`; `Pressable` (role `button`, minHeight 48,
pressed opacity 0.85) with it. Style: `theme.surface`, 1px `theme.border`,
`radius.lg`, padding `spacing[200]`, gap `spacing[100]`.
```tsx
<Card onPress={() => router.push("/(patient)/lab-results" as any)}
      accessibilityLabel={t("home.flagged", "Values outside printed range")}>
  <Badge label="Outside printed range" tone="warning" /> …
</Card>
```
Edit guide: always pass `accessibilityLabel` on pressable cards. Override
layout via `style` (e.g. `alignItems: "flex-start"`), never by forking.

## 3. Button

```ts
{ label: string; onPress?: () => void;
  variant?: "primary" | "secondary" | "ghost" | "danger"; // default primary
  disabled?: boolean; loading?: boolean;
  accessibilityLabel?: string; style?: StyleProp<ViewStyle> }
```
Variants: primary = `accent` bg / `onAccent` text; secondary =
`surfaceMuted` bg + border; ghost = transparent + border; danger =
`danger` bg / `#FFFFFF` text (one sanctioned hardcoded hex).
Layout: Pressable row, centered, minHeight 48, `radius.md`,
paddingH `spacing[300]`, paddingV `spacing[100]`, gap `spacing[75]`;
`loading` shows small `ActivityIndicator` and disables. Disabled/loading
opacity 0.45. Accessibility: role `button`, label defaults to `label`,
state `{disabled, busy}`.
```tsx
<Button label={t("home.scan", "Scan a report")} onPress={…} style={{ flexGrow: 1 }} />
<Button label={t("home.ask", "Ask Medora")} variant="secondary" onPress={…} style={{ flexGrow: 1 }} />
```
Edit guide: one primary per screen section; destructive actions use
`danger` + confirmation. For side-by-side buttons wrap in
`View{flexDirection:"row",gap:spacing[100],flexWrap:"wrap"}` + `flexGrow:1`.

## 4. Chip — selectable pill

```ts
{ label: string; selected?: boolean; onPress?: () => void; accessibilityLabel?: string }
```
Pressable, minHeight 48, `radius.full`, 1px border. Selected: `accent`
bg/border + `onAccent` text; unselected: `surface` bg, `border`, `text`.
No `onPress` → disabled (display-only). State `{selected}`.
Edit guide: for filter/option sets. For 2–4 mutually exclusive modes
prefer SegmentedControl.

## 5. TextField

```ts
{ label: string; value: string; onChangeText: (v: string) => void;
  placeholder?: string; error?: string; helper?: string;
  multiline?: boolean; secureTextEntry?: boolean;
  keyboardType?: "default"|"email-address"|"numeric"|"decimal-pad"|"phone-pad";
  autoCapitalize?: "none"|"sentences"|"words"; // default sentences
  editable?: boolean; accessibilityLabel?: string }
```
Layout: `View(gap spacing[50])` → label (`title4`) → TextInput →
error (`caption4`, `danger`, role `alert`) **or** helper (`caption5`,
`textMuted`). Input: minHeight 48 (96 multiline), `radius.md`, `surface`
bg, border `border` → `focus` 2px when focused → `danger` when error,
paddingH `spacing[200]`, `body3` text, placeholder `textMuted`.
Edit guide: controlled only — wire to react-hook-form + zod (see
playbook). Always set `keyboardType`/`autoCapitalize="none"` for
emails/codes. Error text must say how to fix, not just "invalid".

## 6. SectionTitle

```ts
{ title: string; subtitle?: string; actionLabel?: string; onAction?: () => void }
```
Row: `[title heading6/header + subtitle body6/textMuted] [action pressable]`,
marginTop `spacing[100]`. Action renders only if both `actionLabel` and
`onAction`; minHeight 48, `body5` in `accent`.
```tsx
<SectionTitle title={t("home.recent", "Recent documents")} actionLabel={t("home.all", "All records")} onAction={…} />
```

## 7. EmptyState

```ts
{ title: string; body?: string; actionLabel?: string; onAction?: () => void }
```
Card (`alignItems:"flex-start"`) → title `title2`, body `body6/textMuted`,
optional secondary Button. Mandatory for every list with zero items.
```tsx
<EmptyState title="No documents yet" body="Scan or import a lab report…"
            actionLabel="Scan a report" onAction={…} />
```

## 8. ErrorState

```ts
{ title?: string; body?: string; onRetry?: () => void } // title default "Something went wrong"
```
View role `alert`, `surface` bg, 1px `danger` border, `radius.lg`,
padding `spacing[200]`: title `title2` in `danger`, body `body6`, optional
secondary "Try again" Button. Body must be honest about what failed —
never blame the user, never hide that data is safe/local when it is.

## 9. Skeleton — loading placeholder

```ts
{ height?: number; width?: number | `${number}%`; label?: string }
```
`Animated.View`, defaults height 20, width `"100%"`, `radius.md`,
`surfaceMuted`, opacity pulse 0.55↔1 over 700ms. Respects reduced motion
(static 0.7). Accessibility: role `progressbar`, label default "Loading".
```tsx
<Skeleton height={36} width="60%" /><Skeleton height={20} /><Skeleton height={20} width="80%" />
```
(root loading gate in `app/_layout.tsx`). Edit guide: match skeleton
shapes to the real content layout; 2–4 rows, not a full-screen shimmer.

## 10. ListRow

```ts
{ title: string; subtitle?: string; meta?: string; onPress?: () => void;
  right?: ReactNode; accessibilityLabel?: string }
```
Row card (`surface`, border, `radius.lg`, padding `spacing[200]`,
minHeight 48): `[title title3 + subtitle body6/textMuted + meta
caption5/textMuted] [right ?? (onPress ? "›" chevron title2/textMuted : null)]`.
Pressable with `onPress` (role `button`, label defaults to title).
Edit guide: pass `right` for Badge/value; keep subtitle one line-ish.

## 11. Badge

```ts
{ label: string; tone?: "neutral"|"success"|"warning"|"danger"|"accent" } // default neutral
```
Self-start pill: 1px border + `caption4` text in tone color
(neutral=`textMuted`, success/warning/danger/accent = theme roles),
`surface` bg, `radius.full`, paddingH `spacing[100]`, paddingV `spacing[25]`.
```tsx
<Badge label="SYNTHETIC DEMO MODE" tone="warning" />
<Badge label="Model not downloaded" tone="warning" />
```
Edit guide: badges state facts (status/flag), never marketing. Lab flags
map via `flagTone()` in `src/features/format.ts`.

## 12. Disclaimer — DO NOT add to pages

```ts
{ compact?: boolean }
```
`surfaceMuted` box, `radius.md`, paddingH `spacing[200]`, text =
`DISCLAIMER` from `@medora/medical-policy` ("Medora AI explains
information and helps you prepare. It does not diagnose, prescribe, or
replace a qualified clinician. If you may be having an emergency, contact
emergency services."), `caption5` compact / `body6` full, role `text`.
**Rendered once globally** in `app/_layout.tsx` `RootNavigator` footer
(+ lock screen). Adding it to a screen duplicates it — that exact bug was
removed from 22 screens. To change copy, edit `DISCLAIMER` in
medical-policy (policy change, not a UI tweak).

## 13. AiOutputView — structured AI output renderer

```ts
{ output: AiOutput } // discriminated union from @medora/contracts
```
Card layout:
```text
Card
├─ badge row: "AI-generated — review required" (accent) or
│             "No verified answer" (warning, abstention)
│             + "Clinician review required" (warning) if reviewRequired
├─ summary (body3)
├─ kind-specific items:
│    explanation    → title title3 + body body6 + "Sources: id, id" caption5
│    lab_table      → "name: value unit" + flag Badge + plainLanguage body6
│    visit_questions→ "n. question" + "Why ask: …"
│    note_draft     → section title3 + body body6
│    abstention     → "Reason: …. Medora will not invent an answer…"
├─ "Source IDs: …" caption5 (if any)
└─ Limitations list (title4 + • body6/textMuted)
```
Edit guide: this is the **only** way AI output is displayed. Never render
raw model text. New output kinds start in `packages/contracts`
(`AiOutputSchema`), then add a branch here. Abstention rendering is a
safety feature — never soften it into a partial answer.

## 14. LabTrendChart — deterministic SVG trend

```ts
{ points: { label: string; value: number }[];
  referenceLow?: number; referenceHigh?: number; unit?: string; height?: number } // height default 180
```
`react-native-svg`: accent polyline (2.5) + dots (r4), dashed `success`
reference lines + 14%-opacity `success` band **only from the printed,
confirmed range**, `border` axes, first/latest labels, caption stating
"Deterministic check only — not a diagnosis" (or honest no-range text),
plus a text values line for accessibility. Empty points → EmptyState.
Width from `onLayout` (min 240). Role `image` with summary label.
Real usage: `app/(patient)/lab-results.tsx`.
Edit guide: never invent/interpolate a reference range; pass only
confirmed printed values. No LLM arithmetic anywhere near this component.

## 15. ProgressBar

```ts
{ value: number; label?: string } // value 0..1, clamped; NaN → 0
```
Optional `body6/textMuted` label with rounded %, track height
`spacing[75]`, `radius.full`, `surfaceMuted`, fill `accent`. Role
`progressbar` with `accessibilityValue {min:0,max:100,now}`.
```tsx
<ProgressBar value={receivedBytes / totalBytes} label={t("model.downloading", "Downloading and verifying")} />
```
(`app/(onboarding)/model-download.tsx`.)

## 16. ToggleRow

```ts
{ title: string; subtitle?: string; value: boolean;
  onValueChange: (v: boolean) => void; disabled?: boolean }
```
Row card: `[title title3 + subtitle body6/textMuted] [Switch]`.
Switch: track `border`/`accent`, thumb `surface`, role `switch`, state
`{checked, disabled}`, label = title.
```tsx
<ToggleRow title={t("privacy.analytics", "Share anonymous usage analytics")} value={…} onValueChange={…} />
```
Edit guide: consent toggles must default off and persist through the
consent service — a ToggleRow alone is not consent.

## 17. SegmentedControl — generic mode switch

```ts
<T extends string> { options: { label: string; value: T }[];
  value: T; onChange: (v: T) => void; accessibilityLabel?: string }
```
Row track (`surfaceMuted`, `radius.md`, padding/gap `spacing[50]`), each
segment flex 1, minHeight 48, `radius.sm`; selected = `surface` bg +
`text`, unselected = transparent + `textMuted`; state `{selected}`.
Edit guide: 2–4 options max; longer lists use Chips or ListRows.

---

## Theme hook (not a component, but every component needs it)

`apps/mobile/src/theme/ThemeProvider.tsx`:
```ts
const { theme, scheme } = useTheme(); // scheme: "light" | "dark"
```
Preference: app-store `themePreference` (`"system"|"light"|"dark"`) →
OS color scheme. Provider is mounted in `app/_layout.tsx`. In screens,
prefer components (they theme themselves); use `useTheme()` only for
custom Text/View styling, always with token colors.

## Adding a new component

1. Check this catalog first — extend props before creating a variant.
2. Add to `components.tsx` following the conventions above (useTheme,
   tokens, 48px targets, accessibility role/label/state, pressed 0.85).
3. Document it here in the same change (props, layout tree, usage).
4. Verify typecheck + tests + 390/desktop light/dark screenshots
   ([editing-playbook.md](editing-playbook.md)).
