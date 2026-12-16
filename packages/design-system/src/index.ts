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
  /**
   * Liquid Glass material tokens (Apple iOS 26 health/clinical system).
   * Used by the frosted fallback where the native GlassView is unavailable and
   * as the tint/rim for glass surfaces on iOS. Additive: no prior key changed.
   */
  glassTint: string; glassSurface: string; glassBorder: string;
}

export const lightTheme: Theme = {
  background: "#F2F6FB", surface: "#FFFFFF", surfaceMuted: "#E7EFF8", text: "#0B1526",
  textMuted: "#53647E", border: "#D8E2F0", accent: "#0071E3", onAccent: "#FFFFFF",
  success: "#0D9F61", warning: "#D97706", danger: "#E11D48", focus: "#0071E3",
  surfaceElevated: "#FFFFFF", borderStrong: "#B8C8DF",
  accentSoft: "#E5F1FF", successSoft: "#E3F8EE", warningSoft: "#FEF3DC", dangerSoft: "#FFE4EA",
  shadow: "#0B1526",
  glassTint: "rgba(255, 255, 255, 0.72)",
  glassSurface: "rgba(255, 255, 255, 0.82)",
  glassBorder: "rgba(255, 255, 255, 0.9)",
};

export const darkTheme: Theme = {
  background: "#050914", surface: "#0E1626", surfaceMuted: "#1A2742", text: "#F4F7FC",
  textMuted: "#8FA3C2", border: "#22314D", accent: "#3B9EFF", onAccent: "#041226",
  success: "#34D399", warning: "#FBBF24", danger: "#FB7185", focus: "#3B9EFF",
  surfaceElevated: "#141F35", borderStrong: "#33486E",
  accentSoft: "#0E264D", successSoft: "#0A2C22", warningSoft: "#2D2109", dangerSoft: "#35121D",
  shadow: "#000000",
  glassTint: "rgba(20, 31, 53, 0.62)",
  glassSurface: "rgba(18, 28, 48, 0.76)",
  glassBorder: "rgba(255, 255, 255, 0.14)",
};

export const motion = {
  curve: [0.22, 1, 0.36, 1] as const, // cubic-bezier(0.22,1,0.36,1)
  layoutMs: 500, colorMs: 300, revealMs: 700,
};
export const minTouchTarget = 48;
