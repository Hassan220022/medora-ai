"use client";
import { useState, useSyncExternalStore } from "react";
import { Icon } from "./icons";

type Theme = "light" | "dark";

function readTheme(): Theme {
  const saved = localStorage.getItem("medora-admin-theme");
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function ThemeToggle() {
  const [, setVersion] = useState(0);
  const theme = useSyncExternalStore<Theme | null>(
    () => () => undefined,
    () => readTheme(),
    () => null,
  );
  const toggle = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("medora-admin-theme", next);
    setVersion((v) => v + 1);
  };
  return (
    <button type="button" className="btn btn-sm" onClick={toggle}
      aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}>
      <Icon name={theme === "dark" ? "sun" : "moon"} size={18} />
      {theme === "dark" ? "Light" : "Dark"}
    </button>
  );
}
