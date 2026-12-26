import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { TranslationProvider, resetPublicTranslationCache, useTranslation } from "../context/TranslationContext";

const publicMock = vi.fn();
const fullMock = vi.fn();
const auth = vi.hoisted(() => ({ user: null }));

vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ user: auth.user }) }));
vi.mock("../api/api", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    default: { getPublicTranslations: (...a) => publicMock(...a), getTranslations: (...a) => fullMock(...a) },
  };
});

function Probe() {
  const { t } = useTranslation();
  return (
    <>
      <p data-testid="custom">{t("login.custom", "fallback-custom")}</p>
      <p data-testid="builtin">{t("common.cancel", "Cancel")}</p>
    </>
  );
}

const renderProvider = () =>
  render(
    <TranslationProvider>
      <Probe />
    </TranslationProvider>,
  );

describe("public translations before login (W4)", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("dashboard_lang", "pl");
    resetPublicTranslationCache();
    auth.user = null;
    publicMock.mockReset();
    fullMock.mockReset();
  });
  afterEach(() => vi.restoreAllMocks());

  it("loads the public catalog without an instance and merges it over the bundled fallbacks", async () => {
    publicMock.mockResolvedValue({ data: { "login.custom": "Z serwera" }, etag: '"v1"' });
    renderProvider();
    await waitFor(() => expect(screen.getByTestId("custom")).toHaveTextContent("Z serwera"));
    expect(publicMock).toHaveBeenCalledWith("pl", null);
    expect(fullMock).not.toHaveBeenCalled();
    expect(screen.getByTestId("builtin")).toHaveTextContent("Anuluj"); // bundled PL still resolves
  });

  it("revalidates with If-None-Match and keeps the cache on 304", async () => {
    publicMock.mockResolvedValueOnce({ data: { "login.custom": "Z serwera" }, etag: '"v1"' });
    const first = renderProvider();
    await waitFor(() => expect(screen.getByTestId("custom")).toHaveTextContent("Z serwera"));
    first.unmount();

    publicMock.mockResolvedValueOnce({ notModified: true });
    renderProvider();
    expect(screen.getByTestId("custom")).toHaveTextContent("Z serwera"); // from cache at once
    await waitFor(() => expect(publicMock).toHaveBeenLastCalledWith("pl", '"v1"'));
    expect(screen.getByTestId("custom")).toHaveTextContent("Z serwera");
  });

  it("falls back to the bundled messages when the endpoint is unavailable", async () => {
    publicMock.mockResolvedValue(null);
    renderProvider();
    await waitFor(() => expect(publicMock).toHaveBeenCalled());
    expect(screen.getByTestId("custom")).toHaveTextContent("fallback-custom");
    expect(screen.getByTestId("builtin")).toHaveTextContent("Anuluj");
  });

  it("uses the full instance catalog after login", async () => {
    auth.user = { id: 1, instanceId: 5 };
    fullMock.mockResolvedValue({ "login.custom": "Z instancji" });
    renderProvider();
    await waitFor(() => expect(screen.getByTestId("custom")).toHaveTextContent("Z instancji"));
    expect(publicMock).not.toHaveBeenCalled();
  });
});

describe("fetchPublicTranslations", () => {
  beforeEach(() => localStorage.setItem("dashboard_instance_id", "9"));
  afterEach(() => vi.restoreAllMocks());

  it("sends no instance header and no credentials, only If-None-Match", async () => {
    const actual = await vi.importActual("../api/api");
    global.fetch = vi.fn(async () => ({ status: 304, ok: false, headers: { get: () => null } }));
    const result = await actual.fetchPublicTranslations("pl", '"v1"');
    expect(result).toEqual({ notModified: true });
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe("/translation/public/pl");
    expect(options.headers).toEqual({ "If-None-Match": '"v1"' });
    expect(options.credentials).toBeUndefined();
  });

  it("returns data and ETag on 200 and null on 404 or network failure", async () => {
    const actual = await vi.importActual("../api/api");
    global.fetch = vi.fn(async () => ({ status: 200, ok: true, headers: { get: () => '"v2"' }, json: async () => ({ a: "b" }) }));
    expect(await actual.fetchPublicTranslations("en")).toEqual({ data: { a: "b" }, etag: '"v2"' });
    global.fetch = vi.fn(async () => ({ status: 404, ok: false, headers: { get: () => null } }));
    expect(await actual.fetchPublicTranslations("xx")).toBeNull();
    global.fetch = vi.fn(async () => {
      throw new TypeError("offline");
    });
    expect(await actual.fetchPublicTranslations("pl")).toBeNull();
  });
});
