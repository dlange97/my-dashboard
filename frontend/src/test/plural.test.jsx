import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { TranslationProvider, useTranslation } from "../context/TranslationContext";
import { pluralCategory, resolvePlural } from "../i18n/locale";

vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("../api/api", () => ({ default: { getPublicTranslations: vi.fn(async () => null), getTranslations: vi.fn() } }));

const pl = (count, remote = null) => resolvePlural({ key: "sync.status.pending", locale: "pl", remote, count });

describe("tn(): plurals through Intl.PluralRules (U2)", () => {
  it("Polish: 1 zmiana / 2 zmiany / 5 zmian / 22 zmiany", () => {
    expect(pl(1)).toBe("1 zmiana czeka");
    expect(pl(2)).toBe("2 zmiany czekają");
    expect(pl(5)).toBe("5 zmian czeka");
    expect(pl(22)).toBe("22 zmiany czekają");
  });

  it("Polish categories: one / few / many (12-14 and 0 are many), fractions are other", () => {
    expect([1, 2, 4, 5, 12, 14, 21, 22, 25, 0, 112, 1.5].map((n) => pluralCategory("pl", n))).toEqual([
      "one", "few", "few", "many", "many", "many", "many", "few", "many", "many", "many", "other",
    ]);
  });

  it("English: one / other", () => {
    expect(resolvePlural({ key: "sync.status.pending", locale: "en", count: 1 })).toBe("1 change waiting");
    expect(resolvePlural({ key: "sync.status.pending", locale: "en", count: 5 })).toBe("5 changes waiting");
  });

  it("the service catalog wins per form; a missing form falls back to .other; counts are locale-formatted", () => {
    const remote = { "sync.status.pending.many": "{n} zmian w kolejce" };
    expect(pl(5, remote)).toBe("5 zmian w kolejce");
    expect(pl(2, remote)).toBe("2 zmiany czekają");
    expect(pl(5000)).toBe(`${new Intl.NumberFormat("pl").format(5000)} zmian czeka`);
    expect(resolvePlural({ key: "x.unknown", locale: "pl", count: 3, fallback: { few: "{n} rzeczy", other: "{n} rzecz." } })).toBe("3 rzeczy");
    expect(resolvePlural({ key: "x.unknown", locale: "pl", count: 3 })).toBe("x.unknown");
  });

  it("is exposed by the translation context next to t()", () => {
    localStorage.setItem("dashboard_lang", "pl");
    function Probe() {
      const { tn } = useTranslation();
      return <p>{[1, 2, 5, 22].map((n) => tn("sync.status.pending", n)).join(" | ")}</p>;
    }
    render(
      <TranslationProvider>
        <Probe />
      </TranslationProvider>,
    );
    expect(screen.getByText("1 zmiana czeka | 2 zmiany czekają | 5 zmian czeka | 22 zmiany czekają")).toBeInTheDocument();
    localStorage.clear();
  });
});
