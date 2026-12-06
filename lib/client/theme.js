"use client";
import { useEffect, useSyncExternalStore } from "react";
import { MotionConfig } from "framer-motion";
import { UI_THEME_MODE_KEY } from "@/lib/shared/storageKeys";

const THEME_EVENT = "vrelay-theme-change", MODES = ["system", "light", "dark"];
const readTheme = () => { const s = localStorage.getItem(UI_THEME_MODE_KEY); return MODES.includes(s) ? s : "system"; };

export function setThemePreference(mode) {
  if (!MODES.includes(mode)) throw new TypeError("Invalid theme mode.");
  localStorage.setItem(UI_THEME_MODE_KEY, mode);
  window.dispatchEvent(new Event(THEME_EVENT));
}

function subscribe(cb) {
  const storage = (e) => { if (e.key === UI_THEME_MODE_KEY || e.key === null) cb(); };
  window.addEventListener(THEME_EVENT, cb); window.addEventListener("storage", storage);
  return () => { window.removeEventListener(THEME_EVENT, cb); window.removeEventListener("storage", storage); };
}

export const useThemePreference = () => ({ themeMode: useSyncExternalStore(subscribe, readTheme, () => "system"), setThemeMode: setThemePreference });

export function AppearanceProvider({ children }) {
  const { themeMode } = useThemePreference();
  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const mode = readTheme(), dark = mode === "dark" || (mode === "system" && query.matches), color = dark ? "#111815" : "#ffffff", root = document.documentElement;
      root.classList.toggle("dark-mode", dark); root.style.colorScheme = dark ? "dark" : "light"; root.style.backgroundColor = color;
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
    };
    apply(); query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, [themeMode]);
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
