export const THEME_STORAGE_KEY = "dashboard_theme";
export const THEME_PREFERENCES = ["system", "light", "dark"];
/** Default without a stored preference: follow the OS (UX project, F2 step 15). Keep in sync with index.html. */
export const DEFAULT_THEME_PREFERENCE = "system";

export function readThemePreference() {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    return THEME_PREFERENCES.includes(stored) ? stored : DEFAULT_THEME_PREFERENCE;
  } catch {
    return DEFAULT_THEME_PREFERENCE;
  }
}

/** Applies the preference to <html data-theme>; "system" removes the attribute. */
export function applyThemePreference(preference, root = document.documentElement) {
  if (preference === "light" || preference === "dark") {
    root.setAttribute("data-theme", preference);
  } else {
    root.removeAttribute("data-theme");
  }
}
