import React, { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChunkLoadError, lazyChunk } from "../app/lazyChunk";
import ChunkBoundary from "../components/pwa/ChunkBoundary";
import { TranslationProvider, useTranslation } from "../context/TranslationContext";
import * as unsaved from "../utils/unsavedChanges";
import { FALLBACK_MESSAGES, loadFallbackMessages } from "../i18n/locale";

vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("../api/api", () => ({ default: { getPublicTranslations: vi.fn(async () => null) } }));

// What browsers say for a file that a new release replaced (nginx: 404 for /assets/*).
const gone = () => Promise.reject(new TypeError("Failed to fetch dynamically imported module: /assets/Page-old.js"));

function show(Part, props = {}) {
  return (
    <ChunkBoundary {...props}>
      <Suspense fallback={<p>loading</p>}>
        <Part />
      </Suspense>
    </ChunkBoundary>
  );
}

describe("ChunkBoundary (an old tab after a release)", () => {
  let controller;
  beforeEach(() => {
    controller = { applyUpdate: vi.fn(async () => {}) };
    vi.spyOn(console, "error").mockImplementation(() => {}); // React reports caught errors
  });
  afterEach(() => vi.restoreAllMocks());

  it("shows a message instead of an empty page and refreshes only on click", async () => {
    render(show(lazyChunk(gone), { controller, as: "h1" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Couldn't load this part of the app" })).toBeInTheDocument();
    expect(controller.applyUpdate).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(controller.applyUpdate).toHaveBeenCalledTimes(1);
  });

  it("asks first when there are unsaved changes", async () => {
    vi.spyOn(unsaved, "hasUnsavedChanges").mockReturnValue(true);
    render(show(lazyChunk(gone), { controller }));
    await userEvent.click(await screen.findByRole("button", { name: "Refresh" }));
    await userEvent.click(await screen.findByRole("button", { name: "Stay" }));
    expect(controller.applyUpdate).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await userEvent.click(await screen.findByRole("button", { name: "Discard and refresh" }));
    await waitFor(() => expect(controller.applyUpdate).toHaveBeenCalledTimes(1));
  });

  it("another page works again after navigation", async () => {
    const Good = lazyChunk(async () => ({ default: () => <p>good page</p> }));
    const { rerender } = render(show(lazyChunk(gone), { controller, resetKey: "/a" }));
    await screen.findByRole("button", { name: "Refresh" });
    rerender(show(Good, { controller, resetKey: "/b" }));
    expect(await screen.findByText("good page")).toBeInTheDocument();
  });

  it("a dialog part fails in a dialog that can be closed", async () => {
    const onClose = vi.fn();
    render(show(lazyChunk(gone), { controller, onClose }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });

  it("does not swallow other errors", () => {
    const Broken = () => {
      throw new Error("bug");
    };
    expect(() => render(show(Broken, { controller }))).toThrow("bug");
  });

  it("keeps the cause of the failure", async () => {
    const cause = new Error("net");
    expect(new ChunkLoadError(cause).cause).toBe(cause);
  });
});

describe("bundled messages, one file per language", () => {
  it("ignores unknown languages and loads a language once", async () => {
    await loadFallbackMessages("xx");
    expect(FALLBACK_MESSAGES.xx).toBeUndefined();
    const before = FALLBACK_MESSAGES.pl;
    await loadFallbackMessages("pl");
    expect(FALLBACK_MESSAGES.pl).toBe(before);
  });

  it("the last language chosen wins, also when its file is loaded first", async () => {
    localStorage.setItem("dashboard_lang", "en");
    let ctx;
    const Probe = () => {
      ctx = useTranslation();
      return null;
    };
    render(<TranslationProvider><Probe /></TranslationProvider>);
    await act(async () => {
      const slow = ctx.changeLocale("pl");
      const back = ctx.changeLocale("en");
      await Promise.all([slow, back]);
    });
    expect(ctx.locale).toBe("en");
    expect(localStorage.getItem("dashboard_lang")).toBe("en");
    localStorage.removeItem("dashboard_lang");
  });
});
