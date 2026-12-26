import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { THEME_COLORS, contrastRatio } from "../theme/tokens";

const AA_TEXT = 4.5;
const AA_UI = 3;

describe.each(Object.entries(THEME_COLORS))("tokens (%s theme)", (_name, c) => {
  it("primary button text meets AA (>= 4.5:1)", () => {
    expect(contrastRatio(c.primary, c.onPrimary)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrastRatio(c.primaryHover, c.onPrimary)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it("body, secondary and muted text meet AA on surface and bg", () => {
    for (const fg of [c.text, c.text2, c.textMuted, c.primaryText]) {
      expect(contrastRatio(fg, c.surface)).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrastRatio(fg, c.bg)).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });

  it("status texts meet AA on surface", () => {
    for (const fg of [c.dangerText, c.successText, c.warningText, c.infoText]) {
      expect(contrastRatio(fg, c.surface)).toBeGreaterThanOrEqual(AA_TEXT);
    }
  });

  it("focus ring and input border meet non-text contrast (>= 3:1)", () => {
    expect(contrastRatio(c.focusRing, c.surface)).toBeGreaterThanOrEqual(AA_UI);
    expect(contrastRatio(c.inputBorder, c.surface)).toBeGreaterThanOrEqual(AA_UI);
  });

  it("navigation text meets AA on the nav background", () => {
    expect(contrastRatio(c.navText, c.navBg)).toBeGreaterThanOrEqual(AA_TEXT);
  });
});

describe("tokens.css", () => {
  const css = readFileSync(resolve(__dirname, "../styles/tokens.css"), "utf8");

  it("matches the JS mirror for the primary colours", () => {
    expect(css).toMatch(/--indigo-600:\s*#4f46e5/);
    expect(css).toMatch(/--color-primary:\s*var\(--indigo-600\)/);
  });

  it("defines a global focus-visible ring and reduced-motion rules", () => {
    expect(css).toMatch(/:focus-visible\s*{\s*outline:\s*2px solid var\(--color-focus-ring\)/);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
  });
});
