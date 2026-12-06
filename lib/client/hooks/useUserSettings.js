"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { UI_COMPLETION_SOUND_VOLUME_KEY, UI_FONT_SIZE_KEY, UI_WEB_SEARCH_KEY } from "@/lib/shared/storageKeys";
import { DEFAULT_ASSISTANT } from "@/lib/shared/preferences.mjs";
import { apiJson } from "@/lib/client/apiClient";
import { setThemePreference } from "@/lib/client/theme";
import { readLocalJson, readLocalSetting, writeLocalJson, writeLocalSetting } from "@/lib/client/localSettings";
import { DEFAULT_WEB_SEARCH_SETTINGS, normalizeWebSearchSettings } from "@/lib/shared/webSearch";

export function useUserSettings() {
  const [settings, setSettings] = useState(null), [isSettingsReady, setIsSettingsReady] = useState(false);
  const [fontSize, setFontSize] = useState("medium"), [webSearch, _setWebSearch] = useState(DEFAULT_WEB_SEARCH_SETTINGS);
  const [completionSoundVolume, setCompletionSoundVolume] = useState(60), [settingsError, setSettingsError] = useState(null);
  const reqRef = useRef(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      const localFont = readLocalSetting(UI_FONT_SIZE_KEY);
      if (localFont) setFontSize(localFont);
      _setWebSearch(normalizeWebSearchSettings(readLocalJson(UI_WEB_SEARCH_KEY), { defaultEnabled: true }));
      const vol = readLocalSetting(UI_COMPLETION_SOUND_VOLUME_KEY);
      if (vol !== null && Number.isFinite(Number(vol))) setCompletionSoundVolume(Number(vol));
    }, 0);
    return () => { clearTimeout(timer); reqRef.current?.abort(); };
  }, []);
  const setWebSearch = useCallback((nextValue) => {
    _setWebSearch((prev) => {
      const normalized = normalizeWebSearchSettings(typeof nextValue === "function" ? nextValue(prev) : nextValue, { defaultEnabled: prev?.enabled === true });
      writeLocalJson(UI_WEB_SEARCH_KEY, normalized); return normalized;
    });
  }, []);
  const resetSettings = useCallback(() => { reqRef.current?.abort(); reqRef.current = null; setIsSettingsReady(false); setSettingsError(null); setSettings(null); }, []);
  const fetchSettings = useCallback(async () => {
    reqRef.current?.abort();
    const c = new AbortController(); reqRef.current = c; setIsSettingsReady(false); setSettingsError(null);
    try {
      const data = await apiJson("/api/settings", { signal: c.signal });
      if (c.signal.aborted) return null;
      const next = data?.settings;
      if (!next || typeof next !== "object") { setSettingsError("Invalid settings response"); return null; }
      setSettings(next); setFontSize(next.appearance.fontSize); setCompletionSoundVolume(next.appearance.completionSoundVolume);
      setThemePreference(next.appearance.themeMode);
      writeLocalSetting(UI_FONT_SIZE_KEY, next.appearance.fontSize);
      writeLocalSetting(UI_COMPLETION_SOUND_VOLUME_KEY, String(next.appearance.completionSoundVolume));
      setIsSettingsReady(true); return next;
    } catch (e) { if (!c.signal.aborted) setSettingsError(e?.message); return null; }
    finally { if (reqRef.current === c) reqRef.current = null; }
  }, []);
  return {
    settings, assistant: settings?.assistant || DEFAULT_ASSISTANT, isSettingsReady, fontSize, webSearch, setWebSearch, completionSoundVolume, settingsError, fetchSettings, resetSettings,
    avatar: settings?.avatar ?? null, nickname: typeof settings?.nickname === "string" ? settings.nickname : "", chatSystemPrompt: typeof settings?.chatSystemPrompt === "string" ? settings.chatSystemPrompt : "",
  };
}
