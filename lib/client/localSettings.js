export const readLocalSetting = (key) => { try { return (typeof window !== "undefined" && window.localStorage?.getItem(key)) || null; } catch { return null; } };
export const readLocalJson = (key) => { try { const v = readLocalSetting(key); return v ? JSON.parse(v) : null; } catch { return null; } };
export const writeLocalSetting = (key, value) => {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    if (value == null) window.localStorage.removeItem(key); else window.localStorage.setItem(key, String(value));
  } catch { }
};
export const writeLocalJson = (key, value) => writeLocalSetting(key, value == null ? null : JSON.stringify(value));
