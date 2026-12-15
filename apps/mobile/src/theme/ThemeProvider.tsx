import React, { createContext, useContext, useMemo } from "react";
import { useColorScheme } from "react-native";
import { darkTheme, lightTheme, type Theme } from "@medora/design-system";
import { useAppStore } from "../state/store";

interface ThemeContextValue { theme: Theme; scheme: "light" | "dark"; }
const ThemeContext = createContext<ThemeContextValue>({ theme: lightTheme, scheme: "light" });

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  // Store shape per INTERFACES.md; cast guards against setter-name drift in A3.
  const themePreference = useAppStore((s: any) => (s?.themePreference ?? "system") as "system" | "light" | "dark");
  const value = useMemo<ThemeContextValue>(() => {
    const scheme: "light" | "dark" =
      themePreference === "light" || themePreference === "dark"
        ? themePreference
        : systemScheme === "dark" ? "dark" : "light";
    return { theme: scheme === "dark" ? darkTheme : lightTheme, scheme };
  }, [themePreference, systemScheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
