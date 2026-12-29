/** Note colours with names (colour is never the only cue: list shows a dot + the name for screen readers). */
export const DEFAULT_NOTE_COLOR = "#fef3c7";

export const NOTE_COLORS = [
  { value: "#fef3c7", key: "notes.colors.yellow", fallback: "Yellow" },
  { value: "#dbeafe", key: "notes.colors.blue", fallback: "Blue" },
  { value: "#dcfce7", key: "notes.colors.green", fallback: "Green" },
  { value: "#fce7f3", key: "notes.colors.pink", fallback: "Pink" },
  { value: "#ffe4e6", key: "notes.colors.red", fallback: "Red" },
  { value: "#ede9fe", key: "notes.colors.violet", fallback: "Violet" },
  { value: "#e2e8f0", key: "notes.colors.grey", fallback: "Grey" },
  { value: "#fde68a", key: "notes.colors.amber", fallback: "Amber" },
];

export function normalizeColor(value) {
  if (typeof value !== "string") return DEFAULT_NOTE_COLOR;
  const trimmed = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(trimmed) ? trimmed : DEFAULT_NOTE_COLOR;
}

export function colorName(value, t) {
  const match = NOTE_COLORS.find((option) => option.value === normalizeColor(value));
  return match ? t(match.key, match.fallback) : t("notes.colors.custom", "Custom colour");
}
