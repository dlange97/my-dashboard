import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import {
  TranslationProvider,
  useTranslation,
} from "../context/TranslationContext";
import Login from "../components/auth/Login";
import { formatMessage, detectInitialLocale } from "../i18n/locale";
import { formatDocumentTitle, useDocumentTitle } from "../hooks/useDocumentTitle";
import pl from "../i18n/fallback.pl.json";
import en from "../i18n/fallback.en.json";

const getTranslationsMock = vi.fn();

vi.mock("../context/AuthContext", () => ({
  SESSION_NOTICE_EXPIRED: "expired",
  useAuth: () => ({ user: null, login: vi.fn() }),
}));

vi.mock("../api/api", () => ({
  default: {
    getTranslations: (...args) => getTranslationsMock(...args),
    login: vi.fn(),
    requestAccess: vi.fn(),
  },
}));

function setBrowserLanguage(lang) {
  vi.spyOn(window.navigator, "language", "get").mockReturnValue(lang);
}

function LocaleSwitcher() {
  const { changeLocale } = useTranslation();
  return (
    <button type="button" onClick={() => changeLocale("en")}>
      EN
    </button>
  );
}

function TitledPage() {
  const { t } = useTranslation();
  useDocumentTitle(t("nav.todos"), "Praca");
  return null;
}

describe("i18n before login", () => {
  beforeEach(() => {
    localStorage.clear();
    getTranslationsMock.mockRejectedValue(new Error("service down"));
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows Polish login copy with a Polish browser and no translation service", () => {
    setBrowserLanguage("pl-PL");
    render(
      <MemoryRouter>
        <TranslationProvider>
          <Login />
        </TranslationProvider>
      </MemoryRouter>,
    );
    expect(screen.getByText("Zaloguj się do konta")).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("pl");
    // No request without an instance (public endpoint arrives in W4).
    expect(getTranslationsMock).not.toHaveBeenCalled();
  });

  it("switching to EN updates <html lang> and the document title", async () => {
    setBrowserLanguage("pl-PL");
    const user = userEvent.setup();
    render(
      <TranslationProvider>
        <TitledPage />
        <LocaleSwitcher />
      </TranslationProvider>,
    );
    expect(document.title).toBe("Zadania · Praca · MyDashboard");
    await user.click(screen.getByRole("button", { name: "EN" }));
    expect(document.documentElement.lang).toBe("en");
    expect(document.title).toBe("Tasks · Praca · MyDashboard");
    expect(localStorage.getItem("dashboard_lang")).toBe("en");
  });

  it("defaults to English for non-Polish browsers", () => {
    setBrowserLanguage("de-DE");
    expect(detectInitialLocale()).toBe("en");
  });
});

describe("i18n helpers", () => {
  it("interpolates placeholders and keeps unknown ones", () => {
    expect(formatMessage("Usunięto „{name}”.", { name: "Mleko" })).toBe(
      "Usunięto „Mleko”.",
    );
    expect(formatMessage("{a} {b}", { a: 1 })).toBe("1 {b}");
  });

  it("formats the document title", () => {
    expect(formatDocumentTitle("Pulpit", "Rodzina")).toBe(
      "Pulpit · Rodzina · MyDashboard",
    );
    expect(formatDocumentTitle("", null)).toBe("MyDashboard");
  });

  it("PL and EN fallback bundles have the same keys", () => {
    expect(Object.keys(pl).sort()).toEqual(Object.keys(en).sort());
  });
});
