# Medora Admin — Components & Design Tokens

Catalog of every exported component in `apps/admin/src/components/` plus the
`globals.css` token system. Companion file: [admin-pages.md](admin-pages.md)
(page layouts). Source of truth is the code; update this file in the same
change as any component/token edit.

## Conventions

- Import via the `@/` alias: `import { Card, Badge } from "@/components/ui"`,
  `import { Icon, type IconName } from "@/components/icons"`,
  `import { ThemeToggle } from "@/components/theme-toggle"`.
- `ui.tsx` and `icons.tsx` are server-safe (no `"use client"`); only
  `theme-toggle.tsx` is a client component. Keep it that way — pages are
  server components and pass already-rendered `ReactNode` into these.
- Styling is global CSS classes in `apps/admin/src/app/globals.css` (no
  Tailwind, no CSS modules, no styled-components). Components emit fixed class
  names; variants are modifier classes (`btn-primary`, `badge-danger`, …).
- Design rules: Manrope only, no italics, no ultra-bold (600 max), type steps
  12/14/16/18/20/24/30/36, flat backgrounds, Phosphor-style stroke icons (no
  Material, no emoji), 48px touch targets, skeleton loaders, visible focus
  rings, verify 390px + desktop in light + dark.

---

## `apps/admin/src/components/ui.tsx`

### PageHeader
```tsx
function PageHeader({ title, description, actions }:
  { title: string; description?: string; actions?: ReactNode })
```
- Renders: `div.page-header > div > h1 {title} [+ p {description}]`, then
  `{actions}` as the right-hand slot (flex, space-between, wraps).
- Every `(admin)` page starts with exactly one. Description is muted,
  max-width 65ch. Actions slot typically holds a `Badge` or `btn btn-sm` link.
- Real usage (dashboard):
  ```tsx
  <PageHeader title="Dashboard"
    description="Operational overview for Medora AI administration. Minimal metadata only — no patient records."
    actions={<Badge tone="accent">Policy {POLICY_VERSION}</Badge>} />
  ```
- Edit guide: layout in `.page-header` CSS; don't add per-page header markup —
  extend props here if a page needs more (e.g. breadcrumb slot).

### Card
```tsx
function Card({ title, children, actions }:
  { title?: string; children: ReactNode; actions?: ReactNode })
```
- Renders: `section.card` (`--surface`, 1px `--border`, radius `--r-xl` 16px,
  padding `--s-5` 24px, `min-width: 0`); if `title`, a `div.card-head` with
  `h2 {title}` + `{actions}` slot.
- Without `title` it's a plain padded panel (loading skeleton, empty states).
- Real usage (verification detail):
  ```tsx
  <Card title="Documents (metadata only)">…table…</Card>
  <Card title={org.name} actions={<StatusBadge status={org.status} />}>…</Card>
  ```
- Edit guide: nested radius rule — inner elements use `--r-lg`/`--r-md`, never
  `--r-xl` inside a card. `min-width: 0` is load-bearing for 390px overflow.

### Badge
```tsx
function Badge({ tone = "neutral", children }:
  { tone?: "neutral" | "success" | "warning" | "danger" | "accent"; children: ReactNode })
```
- Renders: `span.badge.badge-{tone}` — pill, 12px/600, `--surface-muted`
  background for all tones; tone changes **text color only**
  (success `--success`, warning `--warning`, danger `--danger`,
  accent `--accent`, neutral inherits `--text`).
- Real usage (settings): `<Badge tone="warning">enabled</Badge>`,
  `<Badge tone="success">configured (32+ chars)</Badge>`; deletion queue:
  `<Badge tone="danger">overdue</Badge>`.
- Edit guide: new tone = union member here + `.badge-{tone}` rule in CSS.
  Keep text short (nowrap); badges are labels, not sentences.

### statusTone (helper, exported)
```tsx
function statusTone(status: string):
  "success" | "warning" | "danger" | "neutral" | "accent"
```
- Mapping (exact, from source):
  - `success`: `verified`, `released`, `published`, `active`, `completed`, `success`
  - `warning`: `pending`, `staged`, `draft`, `trial`, `in_progress`, `legal_hold`
  - `danger`: `rejected`, `revoked`, `expired`, `suspended`, `failure`, `denied`
  - everything else → `neutral` (note: `accent` is in the return type but
    never returned today).
- Edit guide: **every new status string** anywhere (verification, model,
  reference, org, entitlement, deletion, audit outcome) must be added to the
  right list here or it renders neutral gray.

### StatusBadge
```tsx
function StatusBadge({ status }: { status: string })
```
- Renders `<Badge tone={statusTone(status)}>{status.replaceAll("_", " ")}</Badge>`
  — underscores become spaces (`legal_hold` → "legal hold").
- Real usage: `<StatusBadge status={release.status} />` on dashboard, models,
  verification, references, organizations, audit, deletion pages.
- Edit guide: display text derives from the raw status — don't pass
  prettified strings in; fix the status vocabulary in `lib/types.ts` instead.

### SyntheticBanner
```tsx
function SyntheticBanner({ source }: { source: DataSource })
  // DataSource = "api" | "synthetic-demo"  (lib/types.ts)
```
- Renders `null` unless `source === "synthetic-demo"`, then
  `div.banner.banner-warning[role=status]` with warning icon and fixed copy:
  "**Synthetic demo data.** Backend unreachable or not configured in this dev
  environment. Names, ids and hashes below are invented for local development
  — not real people, releases, or records."
- Real usage: directly under `PageHeader` on every data page:
  `<SyntheticBanner source={source} />` (settings omits it — no API data).
- Edit guide: **never** weaken/remove this. Any new page that renders
  `adminApi` data must render it with the returned `source`.

### EmptyState
```tsx
function EmptyState({ title, description }:
  { title: string; description?: string })
```
- Renders: `div.empty` — centered column, `Icon list 28`, `p.empty-title`,
  optional muted `p {description}`; padding `--s-7 --s-4`.
- Real usage: `<EmptyState title="No pending requests" description="The queue is clear…" />`;
  also the whole 404 page body.
- Edit guide: icon is hardcoded `list`; if a page needs a different glyph,
  add an optional prop here rather than forking markup in the page.

### ErrorState
```tsx
function ErrorState({ message }: { message: string })
```
- Renders: `div.banner.banner-danger[role=alert]` with warning icon + message.
- Real usage: API load errors, `?error=` params, invalid filter, and inside
  the `(admin)/error.tsx` boundary.
- Watch out: message renders verbatim — callers pass `ApiError.message` or
  fixed strings only; never interpolate PHI/secrets into it.

### StatCard
```tsx
function StatCard({ label, value, href, hint }:
  { label: string; value: number | string; href?: string; hint?: string })
```
- Renders: `card stat` panel — `span.stat-value` (30/36, 600),
  `span.stat-label` (14px muted), optional `span.stat-hint` (12px muted).
  With `href` it's an `<a class="card stat">` (hover: accent border, no
  underline); without, a `<div>`. Note: plain `<a>`, not `next/link`.
- Real usage (dashboard, inside `div.grid-stats`):
  ```tsx
  <StatCard label="Pending verifications" value={data.pendingVerifications}
            href="/verification" hint="Professionals awaiting review" />
  ```
- Edit guide: values must come from the API summary — never compute or
  hardcode a stat in the page.

### SkeletonRows
```tsx
function SkeletonRows({ rows = 5 }: { rows?: number })
```
- Renders: `div[aria-busy=true][aria-label=Loading]` with `rows` ×
  `div.skeleton` bars, widths `92 - i*7 %` (shrinking), 20px tall, pulse
  animation (disabled under `prefers-reduced-motion`).
- Real usage: `(admin)/loading.tsx` — `<Card><SkeletonRows rows={6} /></Card>`
  under a 36px title skeleton.
- Edit guide: keep widths positive — `rows` above ~13 makes width ≤0.

### Field
```tsx
function Field({ label, htmlFor, error, children }:
  { label: string; htmlFor: string; error?: string; children: ReactNode })
```
- Renders: `div.field` (column, gap `--s-1`) > `label[htmlFor]` (14px/600) +
  `{children}` (the input/select/textarea) + optional
  `p.field-error[role=alert]`.
- Real usage (model detail):
  ```tsx
  <Field label="Rollout percent (0–100)" htmlFor="rolloutPercent">
    <input id="rolloutPercent" name="rolloutPercent" type="number" … />
  </Field>
  ```
- Edit guide: `htmlFor` must match the child control's `id`. Helper text
  convention: `<span className="muted tiny">` after the input inside the
  Field (see verification expiry). Inline `error` prop exists but current
  pages surface errors via redirect `?error=` + `ErrorState` instead.

### DefinitionList
```tsx
function DefinitionList({ items }: { items: [string, ReactNode][] })
```
- Renders: `dl.dl` — responsive grid `repeat(auto-fit, minmax(220px, 1fr))`,
  gap `--s-4`; each item `div > dt` (12px/600 muted) + `dd` (14px,
  break-word). Nullish value renders `"—"`; keys must be unique (the label
  string is the React key — duplicate labels in one list will collide).
- Real usage: request/manifest/org/settings detail blocks; values are often
  `<span className="mono">`, `StatusBadge`, or `Badge` elements with explicit
  `key` props.
- Edit guide: add/remove rows by editing the `items` array at the call site;
  column count adapts automatically (1 col at 390px).

---

## `apps/admin/src/components/icons.tsx`

### Icon + IconName
```tsx
export type IconName = keyof typeof paths;
export function Icon({ name, size = 20 }: { name: IconName; size?: number })
```
- Phosphor-style inline SVG: 24×24 viewBox, `fill none`,
  `stroke currentColor`, strokeWidth 1.8, round caps/joins,
  `aria-hidden`, `focusable=false` (decorative — adjacent text carries meaning).
- All 17 names: `dashboard`, `shield`, `cube`, `book`, `buildings`, `list`,
  `trash`, `gear`, `warning`, `check`, `x`, `search`, `sun`, `moon`,
  `signout`, `lock`, `clock`.
- Sizes in use: 28 (EmptyState), 20 (brand mark, nav), 18 (banners, buttons).
- Real usage: `<Icon name="shield" size={20} />` (brand), nav icons via the
  `NAV` array in `(admin)/layout.tsx`, `<Icon name="warning" size={18} />`
  in banners.
- Edit guide: add an icon = one entry in the `paths` record (JSX fragment of
  rect/path/circle on the 24-grid, stroke style). `IconName` updates
  automatically. No Material icons, no emoji, no filled glyphs except the
  `list` dots (`fill="currentColor"`).

## `apps/admin/src/components/theme-toggle.tsx`

### ThemeToggle (client component)
```tsx
export function ThemeToggle()   // no props
```
- Renders: `button.btn.btn-sm` with `Icon moon|sun 18` + text `Dark|Light`,
  `aria-label` "Switch to dark/light theme".
- Behavior: theme = `localStorage["medora-admin-theme"]` if `light|dark`,
  else `prefers-color-scheme`. Toggle sets
  `document.documentElement.dataset.theme` + persists to localStorage.
  Implemented with `useSyncExternalStore` (server snapshot `null` → renders
  "Dark"/moon until hydration) + a version counter to re-render.
- Real usage: sidebar footer in `(admin)/layout.tsx`, next to Sign out.
- Edit guide: storage key and `data-theme` values are coupled to the
  `globals.css` selectors `:root[data-theme="dark"]` and
  `:root:not([data-theme="light"])` under the dark media query — change all
  three together. Root layout needs `suppressHydrationWarning` for this.

---

## `globals.css` tokens — `apps/admin/src/app/globals.css`

### Colors

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--bg` | `#FAFAF7` | `#000000` | page background |
| `--surface` | `#FFFFFF` | `#181818` | cards, sidebar, inputs, buttons |
| `--surface-muted` | `#F1F0EA` | `#1F1F1F` | banners, badges, hover, skeleton, progress track |
| `--text` | `#161713` | `#F4F4F0` | primary text |
| `--muted` | `#5C5E57` | `#A8AAA2` | secondary text, table headers, hints |
| `--border` | `#E3E1D8` | `#313131` | card/input/table borders |
| `--accent` | `#0E6B5C` | `#3EC6AE` | links, primary buttons, brand mark, progress fill |
| `--on-accent` | `#FFFFFF` | `#06231D` | text on accent |
| `--success` | `#168A4C` | `#4CC38A` | success badge text |
| `--warning` | `#9A6B00` | `#E5B84B` | warning badge text, warning banner border |
| `--danger` | `#B3261E` | `#F28B82` | danger badge/banner, field errors |
| `--focus` | `#0E6B5C` | `#3EC6AE` | `:focus-visible` outline |

Dark values are declared **twice** and must stay in sync:
`@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) }`
(system preference) and `:root[data-theme="dark"]` (manual toggle).
`btn-danger` text is hardcoded `#fff` in both themes.

### Spacing, radius, motion, type

| Token | Value |
|---|---|
| `--s-1` … `--s-8` | 4, 8, 12, 16, 24, 32, 40, 48 px |
| `--r-sm` / `--r-md` / `--r-lg` / `--r-xl` | 6 / 8 / 12 / 16 px (buttons+inputs md, banners lg, cards xl, focus ring sm) |
| `--ease` | `cubic-bezier(0.22, 1, 0.36, 1)` — all transitions (.3s bg, .5s progress width, 1.4s skeleton pulse) |
| Font | `"Manrope", system-ui, -apple-system, "Segoe UI", sans-serif`; body 16/24 |
| Headings | h1 30/36·600 (24/32 ≤820px), h2 20/28·600, h3 16/24·600 |
| Text helpers | `.small` 14/20, `.tiny` 12/16, `.muted`, `.mono` 12px ui-monospace + break-all |

### Layout & component classes (quick index)

| Class | Role |
|---|---|
| `.shell` | app grid `248px minmax(0,1fr)`, `min-height 100dvh` |
| `.sidebar` / `.nav` / `.sidebar-foot` | sticky 100dvh column; nav links 48px min-height; foot pinned via `margin-top:auto` |
| `.brand` / `.brand-mark` | 18px/600 wordmark; 36px accent square, radius md |
| `.main` | content column, max-width 1200px, padding `--s-6`, gap `--s-5`, `min-width:0` |
| `.page-header` / `.topbar` | flex space-between, wrap, gap `--s-4` |
| `.card` / `.card-head` | panel + title/actions row (see Card) |
| `.grid-stats` / `.grid-2` / `.form-grid` | auto-fit grids: minmax(180px/300px/220px, 1fr), gap `--s-4` |
| `.stat` `.stat-value` `.stat-label` `.stat-hint` | StatCard internals |
| `.table-wrap` | `overflow-x:auto; max-width:100%` — **every table must be wrapped** |
| `table` `th` `td` | 14px; th 12px/600 muted nowrap; cell padding `--s-2/--s-3` th, `--s-3` td |
| `.dl` | DefinitionList grid (see above) |
| `.badge` `.badge-{tone}` | pill label (see Badge) |
| `.banner` `.banner-warning` `.banner-danger` | flex notice, radius lg, `--surface-muted`; variants recolor border only |
| `.empty` `.empty-title` | EmptyState |
| `.skeleton` | loading bar + pulse keyframes |
| `.btn` `.btn-primary` `.btn-danger` `.btn-sm` | 48px min-height (40px sm), radius md, 14px/600; `[disabled]` 50% + not-allowed |
| `.field` `.field-error` | label+control stack; error text danger 14px |
| `input, select, textarea` | 16px font (prevents iOS zoom), 48px min-height, radius md, full width; textarea 96px min, vertical resize |
| `.toolbar` | flex wrap, `align-items:end`; `.field` children flex `1 1 180px` (filter/search rows) |
| `.actions` | button row, gap `--s-3`, wrap, margin-top `--s-4` |
| `.progress` | 8px pill track; inner div accent fill, width % inline |
| `.login-wrap` `.login-card` | centered 100dvh; card max-width 440px column gap `--s-4` |
| `.stack` / `.row-between` | column gap `--s-4` / flex space-between wrap — the two layout utilities pages compose with |

### Responsive behavior & the overflow rule

One breakpoint: **`@media (max-width: 820px)`** (covers 390px phones):

- `.shell` collapses to one column `minmax(0,1fr)`; `.sidebar` becomes a
  static top bar (auto height, bottom border instead of right).
- `.nav` turns into a horizontal scroll row (`overflow-x:auto`, links
  nowrap, 44px min-height) — all 8 destinations reachable by swipe.
- `.sidebar-foot` becomes a row (identity left, toggle/sign-out right).
- `.main` padding `--s-6 → --s-4`; `.card` padding `--s-5 → --s-4`;
  `h1` 30/36 → 24/32.
- Grids (`.grid-stats`, `.grid-2`, `.form-grid`, `.dl`) collapse via their
  `auto-fit minmax` floors; tables scroll inside `.table-wrap`.

**Overflow rule (learned the hard way, do not regress):** the shell grid is
`248px minmax(0,1fr)` — never plain `248px 1fr` — and `.main` and `.card`
both carry `min-width: 0`, with `.table-wrap { max-width: 100% }`. Without
the `minmax(0,…)`/`min-width:0` pair, wide tables force the whole page into
horizontal scroll at 390px. Any new grid/flex container that holds a table
or long mono hash needs the same treatment.

### Accessibility & motion defaults

- `:focus-visible` → 2px `--focus` outline, 2px offset, radius sm.
- Touch targets: nav links and buttons 48px (`.btn-sm` 40px — secondary
  actions only), inputs 48px, decision radio rows 48px min-height.
- `@media (prefers-reduced-motion: reduce)`: skeleton pulse off, all
  transitions off.
- Icons are `aria-hidden`; status/progress use `role=status|alert|progressbar`
  with aria values at the call sites (see admin-pages.md).
