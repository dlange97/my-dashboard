/**
 * Colour values of the semantic tokens that carry text/UI contrast
 * requirements. Mirrors `styles/tokens.css` and is used by the contrast
 * unit test (and later by `packages/shared/tokens.json`, F3).
 */
export const THEME_COLORS = {
  light: {
    bg: "#f8fafc",
    surface: "#ffffff",
    surface2: "#f1f5f9",
    text: "#0f172a",
    text2: "#475569",
    textMuted: "#64748b",
    inputBorder: "#64748b",
    primary: "#4f46e5",
    primaryHover: "#4338ca",
    primaryText: "#4338ca",
    onPrimary: "#ffffff",
    danger: "#dc2626",
    dangerText: "#991b1b",
    successText: "#166534",
    warningText: "#92400e",
    infoText: "#075985",
    focusRing: "#6366f1",
    navBg: "#1e293b",
    navText: "#cbd5e1",
  },
  dark: {
    bg: "#020617",
    surface: "#0f172a",
    surface2: "#1e293b",
    text: "#f1f5f9",
    text2: "#cbd5e1",
    textMuted: "#94a3b8",
    inputBorder: "#64748b",
    primary: "#818cf8",
    primaryHover: "#a5b4fc",
    primaryText: "#a5b4fc",
    onPrimary: "#020617",
    danger: "#f87171",
    dangerText: "#f87171",
    successText: "#4ade80",
    warningText: "#fbbf24",
    infoText: "#38bdf8",
    focusRing: "#a5b4fc",
    navBg: "#0b1222",
    navText: "#cbd5e1",
  },
};

function channel(value) {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex) {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(h.slice(i, i + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG 2.x contrast ratio between two hex colours. */
export function contrastRatio(a, b) {
  const [l1, l2] = [relativeLuminance(a), relativeLuminance(b)].sort(
    (x, y) => y - x,
  );
  return (l1 + 0.05) / (l2 + 0.05);
}
