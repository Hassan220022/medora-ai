/** Medora design tokens — landing_page_design visual system adapted for native + web. */
export const spacing = { 0: 0, 25: 2, 50: 4, 75: 8, 100: 12, 200: 16, 300: 24, 400: 32, 500: 40, 600: 48, 700: 64, 800: 80, 900: 96 } as const;
export const radius = { sm: 6, md: 8, lg: 12, xl: 16, "2xl": 20, full: 999 } as const;
/** Nested radius: inner = outer - gap when gap < 32 and result > 2. */
export const nestedRadius = (outer: number, gap: number) => (gap < 32 && outer - gap > 2 ? outer - gap : outer);

export const typeScale = {
  xs: { fontSize: 12, lineHeight: 16 }, sm: { fontSize: 14, lineHeight: 20 },
  base: { fontSize: 16, lineHeight: 24 }, lg: { fontSize: 18, lineHeight: 28 },
  xl: { fontSize: 20, lineHeight: 28 }, "2xl": { fontSize: 24, lineHeight: 32 },
  "3xl": { fontSize: 30, lineHeight: 36 }, "4xl": { fontSize: 36, lineHeight: 40 },
} as const;

export const textStyles = {
  heading3: { ...typeScale["4xl"], fontWeight: "600" as const },
  heading5: { ...typeScale["2xl"], fontWeight: "600" as const },
  heading6: { ...typeScale.xl, fontWeight: "600" as const },
  title2: { ...typeScale.lg, fontWeight: "500" as const },
  title3: { ...typeScale.base, fontWeight: "500" as const },
  title4: { ...typeScale.sm, fontWeight: "500" as const },
  body2: { ...typeScale.base, fontWeight: "500" as const },
  body3: { ...typeScale.base, fontWeight: "400" as const },
  body5: { ...typeScale.sm, fontWeight: "500" as const },
  body6: { ...typeScale.sm, fontWeight: "400" as const },
  buttonMd: { ...typeScale.base, fontWeight: "600" as const },
  buttonSm: { ...typeScale.sm, fontWeight: "600" as const },
  caption2: { ...typeScale.sm, fontWeight: "400" as const },
  caption4: { ...typeScale.xs, fontWeight: "500" as const },
  caption5: { ...typeScale.xs, fontWeight: "400" as const },
} as const;

export const fontFamily = "Manrope"; // one typeface; system fallback until font loads
/** Loaded Manrope faces (app/_layout). One typeface family, two weights + regular. */
export const fontFace = {
  regular: "Manrope_400Regular",
  medium: "Manrope_500Medium",
  semibold: "Manrope_600SemiBold",
} as const;
/** Readable column width for mobile layouts rendered on tablet/desktop web. */
export const contentMaxWidth = 720;

export interface Theme {
  background: string; surface: string; surfaceMuted: string; text: string;
  textMuted: string; border: string; accent: string; onAccent: string;
  success: string; warning: string; danger: string; focus: string;
  /** Additive semantic tokens (backward compatible: all prior keys remain). */
  surfaceElevated: string; borderStrong: string;
  accentSoft: string; successSoft: string; warningSoft: string; dangerSoft: string;
  /** Neutral elevation shadow color (same in light and dark; never a surface). */
  shadow: string;
}
export const lightTheme: Theme = {
  background: "#FAFAF7", surface: "#FFFFFF", surfaceMuted: "#F1F0EA", text: "#161713",
  textMuted: "#5C5E57", border: "#E3E1D8", accent: "#0E6B5C", onAccent: "#FFFFFF",
  success: "#168A4C", warning: "#9A6B00", danger: "#B3261E", focus: "#0E6B5C",
  surfaceElevated: "#FFFFFF", borderStrong: "#CFCCC0",
  accentSoft: "#E4F1EE", successSoft: "#E6F4EC", warningSoft: "#FBF1DC", dangerSoft: "#FBE9E7",
  shadow: "#000000",
};
export const darkTheme: Theme = {
  background: "#000000", surface: "#141615", surfaceMuted: "#1F2120", text: "#F4F4F0",
  textMuted: "#A8AAA2", border: "#2B2E2C", accent: "#3EC6AE", onAccent: "#06231D",
  success: "#4CC38A", warning: "#E5B84B", danger: "#F28B82", focus: "#3EC6AE",
  surfaceElevated: "#181818", borderStrong: "#3D413F",
  accentSoft: "#0C2B26", successSoft: "#0E2A1E", warningSoft: "#2C2310", dangerSoft: "#2E1614",
  shadow: "#000000",
};

export const motion = {
  curve: [0.22, 1, 0.36, 1] as const, // cubic-bezier(0.22,1,0.36,1)
  layoutMs: 500, colorMs: 300, revealMs: 700,
};
export const minTouchTarget = 48;
