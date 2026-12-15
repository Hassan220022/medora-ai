# Editing Playbook — Recipes for Agents

How to make common Medora AI UI changes correctly the first time.
Read [README.md](README.md) golden rules first. All paths relative to repo
root. Mobile app: `apps/mobile/` (Expo SDK 58, Expo Router). Admin:
`apps/admin/` (Next.js). Tokens: [design-tokens.md](design-tokens.md).
Components: [mobile-components.md](mobile-components.md).

---

## Recipe 1 — Add a page (mobile)

1. Create the route file in the right group:
   - Patient: `apps/mobile/app/(patient)/<name>.tsx`
   - Clinician: `apps/mobile/app/(doctor)/<name>.tsx`
   - Shared: `apps/mobile/app/(shared)/<name>.tsx`
   - Onboarding: `apps/mobile/app/(onboarding)/<name>.tsx`
2. Register it in that group's `_layout.tsx` as a hidden route
   (`<Tabs.Screen name="<name>" options={{ href: null }} />`) unless it is
   a tab (Recipe 5). Unregistered files still route, but explicit
   registration is the house pattern.
3. Build from the shell — copy this skeleton:

```tsx
import React from "react";
import { Text } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { spacing, textStyles } from "@medora/design-system";
import { Button, Card, EmptyState, ErrorState, Screen, SectionTitle, Skeleton }
  from "../../src/ui/components";
import { useTheme } from "../../src/theme/ThemeProvider";

export default function MyPage() {
  const router = useRouter();
  const { t } = useTranslation();
  const { theme } = useTheme();
  return (
    <Screen title={t("my.title", "My title")} subtitle={t("my.subtitle", "…")}>
      {/* sections */}
    </Screen>
  );
}
```

4. All copy through `t("key", "English default")` + en/ar keys (Recipe 3).
5. Loading/empty/error states (Recipe 7). No `<Disclaimer/>` — global
   footer already renders it.
6. Role-gate clinician/admin content with `can()` from
   `@medora/medical-policy` (see `(doctor)/_layout.tsx`), never by hiding.
7. Verify (Recipe 8).

## Recipe 2 — Add a card/section to a page

```tsx
<SectionTitle title={t("home.recent", "Recent documents")}
              actionLabel={t("home.all", "All records")} onAction={() => router.push(…)} />
<Card>
  <Badge label={t("home.confirmBadge", "Action needed")} tone="warning" />
  <Text style={{ ...textStyles.body6, color: theme.text, fontFamily: "Manrope_400Regular" }}>
    {t("home.confirmBody", "Extracted values must be confirmed by you before any explanation.")}
  </Text>
  <Button label={t("home.reviewValues", "Review extracted values")} onPress={…} />
</Card>
```

Rules: Screen already provides `gap: spacing[200]` between children — do
not add margins between sections. Text = `textStyles.*` + theme color +
matching Manrope family (400 Regular / 500 Medium / 600 SemiBold).
Side-by-side buttons: row View `gap: spacing[100]`, `flexWrap: "wrap"`,
each Button `style={{ flexGrow: 1 }}` (patient home pattern).

## Recipe 3 — Change copy (i18n, en/ar parity)

Copy files: `apps/mobile/src/i18n/en.ts` (source), `ar.ts`, wiring in
`index.ts`. Screens call `t("namespace.key", "English default")`.

1. Add/change the key in **both** `en.ts` and `ar.ts` — parity is
   mandatory even though Arabic is gated. Same nesting, same key name.
2. Update the English default in the `t()` call to match `en.ts`.
3. Medical copy (disclaimer, red-flag, abstention, consent) is policy, not
   copywriting: `DISCLAIMER` lives in `packages/medical-policy`; changing
   it needs policy-version awareness, not a string tweak.
4. Never invent medical claims, ranges, or drug facts in copy. Honest
   unavailable wording ("Model not downloaded…") stays honest.
5. Arabic gate: `ARABIC_EVALUATION_GATE = false` in
   `src/i18n/index.ts`. Do not flip it; it opens only after Arabic
   OCR/clinical evaluation. RTL needs app restart post-gate — use logical
   styles (`marginStart`, `paddingStart`) in new code.

## Recipe 4 — Change a color

1. Edit the role in **both** `lightTheme` and `darkTheme` in
   `packages/design-system/src/index.ts` (orchestrator-owned partition —
   coordinate). See [design-tokens.md](design-tokens.md#changing-a-token-safely).
2. Mirror in admin global CSS variables.
3. Grep for hardcoded old hex:
   `grep -rn "#0E6B5C" apps/ packages/ --include="*.ts" --include="*.tsx" --include="*.css"`
4. Check contrast in both themes on `background`/`surface`/`surfaceMuted`.
5. Screenshot patient home + a form + admin dashboard, light + dark.
Never hardcode a new hex in a screen to "just fix this one spot".

## Recipe 5 — Add a tab

Patient tabs: `apps/mobile/app/(patient)/_layout.tsx`
(Home `⌂` / Chat `◐` / Records `▤` / Profile `◉`).
Doctor tabs: `apps/mobile/app/(doctor)/_layout.tsx`
(Home `⌂` / Patients `◉` / AI workspace `◐` / Settings `≡`).

1. Create the screen file in the group folder.
2. Add `<Tabs.Screen name="<file>" options={tab(t("tabs.<key>", "Label"), "<glyph>")} />`
   in tab order; add `tabs.<key>` to en/ar.
3. Glyphs are text characters in `TabGlyph` (Manrope SemiBold 18/22) —
   Phosphor-style only, **never Material icons**. If you introduce real
   icons, replace all glyphs consistently.
4. Keep hidden routes registered with `href: null`.
5. Tab bar styling is shared in `screenOptions` (`accent` active,
   `textMuted` inactive, `surface` bar, `border` top, minHeight 56,
   label Manrope Medium 12) — don't restyle per tab.
6. Adding a 5th tab is a product decision; flag it, don't just do it.

## Recipe 6 — Add a form field

Stack: react-hook-form + zod (`@hookform/resolvers`) + `TextField`.

```tsx
const schema = z.object({ email: z.string().email("Enter a valid email address") });
// in the form:
<TextField label={t("auth.email", "Email")} value={value} onChangeText={onChange}
           placeholder="you@example.com" keyboardType="email-address"
           autoCapitalize="none" error={errors.email?.message}
           helper={t("auth.emailHelp", "Used only for sign-in.")} />
```

Rules: controlled `value`/`onChangeText` always; correct `keyboardType`;
`autoCapitalize="none"` for emails/codes/usernames; `secureTextEntry` for
secrets; error messages say how to fix; submit Button uses `loading`
while submitting and `disabled` when invalid. Clinical fields (values,
units, ranges) additionally require confirmation UX — see
`(patient)/extraction-review.tsx` ToggleRow pattern. No PHI in logs,
URLs, or analytics — ever.

## Recipe 7 — Loading / empty / error states

Every data-driven section needs all three:

```tsx
{query.isLoading ? (
  <><Skeleton height={36} width="60%" /><Skeleton height={20} /><Skeleton height={20} width="80%" /></>
) : query.isError ? (
  <ErrorState body={t("common.loadError", "Your records are safe on this device.")}
              onRetry={() => query.refetch()} />
) : items.length === 0 ? (
  <EmptyState title={t("records.empty", "No documents yet")}
              body={t("records.emptyBody", "Scan or import a lab report, letter or prescription.")}
              actionLabel={t("records.scan", "Scan a report")} onAction={…} />
) : (
  items.map(…)
)}
```

Unavailable-feature states are a fourth kind: say what is unavailable and
why, with the next action (patient home "Model not downloaded" card +
"Open model manager"). Never render fake data to fill a state; synthetic
demo data must carry the `SYNTHETIC DEMO MODE` warning badge.

## Recipe 8 — Verify (exact commands)

From repo root unless noted. RAM is tight on this VM — run sequentially.

```bash
# Typecheck + lint + tests (mobile)
pnpm --filter @medora/mobile run typecheck    # tsc --noEmit
pnpm --filter @medora/mobile exec eslint app/ src/
pnpm --filter @medora/mobile run test         # jest, 154 tests

# Admin (when admin or tokens changed)
pnpm --filter @medora/admin run typecheck
pnpm --filter @medora/admin run test
pnpm --filter @medora/admin run build

# Backend (only if API touched)
cd apps/api && uv run pytest -q
```

Visual verification (mandatory for UI changes):

```bash
cd apps/mobile
NODE_OPTIONS=--max-old-space-size=2560 CI=1 npx expo export --platform web
cd dist && python3 -m http.server 4173 &
# screenshot with headless Chromium at 390x844 and 1280x900,
# light and dark (--blink-settings=preferredColorScheme=0 for dark),
# then LOOK at the images: overflow, overlap, contrast, tap targets.
```

Check: no horizontal scroll at 390px, single disclaimer, honest states,
48px targets, both themes readable. Web export proves layout only — it
never proves native/device behavior (MedGemma, OCR, biometrics, SQLCipher
are device-gated; say so in your report).

## Traps list (learned the hard way)

1. **Metro static require rule.** Metro rejects dynamic `require(id)`.
   Optional native modules use the thunk pattern:
   `optionalRequire(() => require("expo-sqlite"))` — literal string inside
   a thunk, in `src/ai/engine.ts`, `src/ai/documentPipeline.ts`,
   `src/db/database.ts`, `src/security/keys.ts`, `src/security/vault.ts`.
   Never `require(variable)`.
2. **Jest harness is deliberately not jest-expo.** Under pnpm, Expo SDK
   58's winter runtime fails inside Jest. `apps/mobile/jest.config.js`
   uses plain babel-jest + `src/__tests__/reactNativeMock.ts` + setup
   mocks. Don't "fix" it back to the preset. Tests prove logic, never
   device behavior.
3. **Disclaimer duplication.** Global footer in `app/_layout.tsx` only.
   Per-screen `<Disclaimer/>` = duplicate on screen (shipped once across
   22 screens, removed). Same for lock screen — already handled.
4. **SQLCipher assertion.** `apps/mobile/app.config.ts` must keep
   `["expo-sqlite", { useSQLCipher: true }]`; the `withMedoraNative`
   plugin throws otherwise. Never remove/downgrade it to make a build
   pass. DB open also refuses non-SQLCipher at runtime
   (`cipher_version` check).
5. **Arabic gating.** `ARABIC_EVALUATION_GATE = false`. Keep en/ar parity,
   never flip the gate, never force RTL. Arabic red-flag patterns exist
   in medical-policy — don't remove them because UI Arabic is gated.
6. **Keys stay native.** No raw key material in JS/SecureStore. Vault keys
   live in Secure Enclave/Keystore via `modules/secure-vault`; SQLCipher
   key is revealed memory-only through the biometric gate. The
   non-production fallback (native module absent) must refuse real
   records and label itself.
7. **No fake AI / no cloud fallback.** Engine unavailable → honest UI
   state. AI output only via `AiOutputView` from validated `AiOutput`;
   invalid output → abstention. No `/chat/completions` exists — don't
   add one.
8. **OCR confirmation before explanation.** Extracted values are
   unconfirmed until the user confirms each against the original.
   Range flags = deterministic printed-range comparison only.
9. **Expo SDK 58 versions are exact.** `expo ~58.1.3`, RN 0.88, React
   19.3, reanimated ~4.8.1 + worklets ~0.14.1. Don't bump one package in
   isolation; SDK upgrades are a coordinated change.
10. **Admin mobile overflow.** Admin shell grid must stay
    `248px minmax(0,1fr)` with `min-width: 0` on main/card — reverting
    to `248px 1fr` reintroduces 390px horizontal scroll.
11. **Synthetic data only.** No real patient fixtures, weights, secrets,
    or credentials in Git. Demo data is banner/badge-labeled.
12. **Report honestly.** State what ran (commands + results), what was
    screenshotted, and what remains blocked. "Pushed" is not "deployed"
    is not "verified".

## Updating these docs

Any UI change that adds/renames a screen, component, token, tab, or copy
namespace updates the matching `docs/ui/*.md` file in the same change.
Stale UI docs are worse than none — the next agent will trust them.
