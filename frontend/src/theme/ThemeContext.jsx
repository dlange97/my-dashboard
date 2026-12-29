import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  THEME_PREFERENCES,
  THEME_STORAGE_KEY,
  applyThemePreference,
  readThemePreference,
} from "./theme";

const ThemeContext = createContext(null);

/**
 * Theme preference (system / light / dark), stored locally (architect's
 * decision: UI preferences live in localStorage, not in the profile).
 */
export function ThemeProvider({ children }) {
  const [preference, setPreferenceState] = useState(readThemePreference);

  useEffect(() => {
    applyThemePreference(preference);
  }, [preference]);

  const setPreference = useCallback((next) => {
    if (!THEME_PREFERENCES.includes(next)) return;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // storage unavailable (private mode) — keep the in-memory value
    }
    setPreferenceState(next);
  }, []);

  const value = useMemo(
    () => ({ preference, setPreference }),
    [preference, setPreference],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside <ThemeProvider>");
  return ctx;
}
