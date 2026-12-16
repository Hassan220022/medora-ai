import fs from "node:fs";
import path from "node:path";
import { darkTheme, lightTheme, type Theme } from "@medora/design-system";

const REQUIRED_TOKENS: (keyof Theme)[] = [
  "background",
  "surface",
  "surfaceMuted",
  "surfaceElevated",
  "text",
  "textMuted",
  "border",
  "borderStrong",
  "accent",
  "onAccent",
  "success",
  "warning",
  "danger",
  "focus",
  "accentSoft",
  "successSoft",
  "warningSoft",
  "dangerSoft",
  "shadow",
  "glassTint",
  "glassSurface",
  "glassBorder",
];

describe("design-system theme tokens", () => {
  it.each([
    ["lightTheme", lightTheme],
    ["darkTheme", darkTheme],
  ])("%s defines every required semantic token as a non-empty string", (_name, theme) => {
    for (const key of REQUIRED_TOKENS) {
      expect(typeof theme[key]).toBe("string");
      expect(String(theme[key]).trim().length).toBeGreaterThan(0);
    }
  });

  it("light and dark surfaces/backgrounds are distinct", () => {
    expect(lightTheme.background).not.toBe(darkTheme.background);
    expect(lightTheme.surface).not.toBe(darkTheme.surface);
    expect(lightTheme.surfaceMuted).not.toBe(darkTheme.surfaceMuted);
    expect(lightTheme.surfaceElevated).not.toBe(darkTheme.surfaceElevated);
    expect(lightTheme.text).not.toBe(darkTheme.text);
    expect(lightTheme.border).not.toBe(darkTheme.border);
  });

  it("light theme is light and dark theme is dark", () => {
    const luminance = (hex: string) => {
      const clean = hex.replace("#", "");
      const full = clean.length === 3 ? clean.split("").map((c) => c + c).join("") : clean;
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    expect(luminance(lightTheme.background)).toBeGreaterThan(0.8);
    expect(luminance(darkTheme.background)).toBeLessThan(0.2);
  });
});

function walkTsx(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsx(full));
    else if (entry.isFile() && full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

describe("mobile app design-system compliance (static scan)", () => {
  const appDir = path.resolve(__dirname, "../../app");
  const files = walkTsx(appDir);

  it("finds the app screens to scan", () => {
    expect(files.length).toBeGreaterThan(30);
  });

  const violations = (pattern: RegExp): string[] => {
    const found: string[] = [];
    for (const file of files) {
      const src = fs.readFileSync(file, "utf8");
      src.split(/\r?\n/).forEach((line, i) => {
        if (pattern.test(line)) {
          found.push(`${path.relative(appDir, file)}:${i + 1}: ${line.trim()}`);
        }
      });
    }
    return found;
  };

  it("contains zero raw #HEX color literals", () => {
    expect(violations(/#[0-9a-fA-F]{3,8}\b/)).toEqual([]);
  });

  it("contains zero italics", () => {
    expect(violations(/\bitalic\b/i)).toEqual([]);
  });

  it("contains zero 700/800/900/bold font weights", () => {
    expect(violations(/fontWeight\s*[:=]\s*["']?(700|800|900|bold)\b/i)).toEqual([]);
    expect(violations(/\b(bold|ultrabold|black)\b/i)).toEqual([]);
  });

  it("contains zero LinearGradient usage", () => {
    expect(violations(/LinearGradient/)).toEqual([]);
  });

  it("contains zero icon-font imports (@expo/vector-icons / Material icons)", () => {
    expect(
      violations(/@expo\/vector-icons|MaterialIcons|MaterialCommunityIcons|Ionicons|FontAwesome|Feather|Entypo/),
    ).toEqual([]);
  });

  it("contains zero raw numeric fontSize literals (use typeScale/textStyles)", () => {
    expect(violations(/fontSize\s*:\s*\d/)).toEqual([]);
  });
});
