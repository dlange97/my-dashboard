import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import WishSearchPage, { safeHttpUrl } from "../pages/WishSearchPage";

const apiMock = vi.hoisted(() => ({ getWishTopics: vi.fn(), runWishSearch: vi.fn() }));
vi.mock("../api/api", () => ({ default: apiMock }));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));
vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1", instanceId: "i1" } }) }));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  apiMock.getWishTopics.mockResolvedValue({
    topics: [
      { key: "books", label: "Books", icon: "📚", fields: [{ name: "genre", label: "Genre", type: "text" }] },
      { key: "films", label: "Films", icon: "🎬", fields: [] },
    ],
    config: { provider: "anthropic", maxLimit: 10 },
  });
});

describe("WishSearchPage", () => {
  it("only renders http(s) links from AI results", async () => {
    expect(safeHttpUrl("https://example.com/a")).toBe("https://example.com/a");
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,x")).toBeNull();

    const user = userEvent.setup();
    apiMock.runWishSearch.mockResolvedValue({
      count: 2,
      items: [
        { title: "Safe", url: "https://example.com/book" },
        { title: "Evil", url: "javascript:alert(1)" },
      ],
    });
    render(<WishSearchPage />);
    await user.type(await screen.findByLabelText(/^genre/i), "fantasy");
    await user.click(screen.getByRole("button", { name: "Search" }));
    const results = await screen.findByRole("region", { name: "Results: 2" });
    expect(within(results).getByRole("link", { name: "Safe" })).toHaveAttribute("href", "https://example.com/book");
    expect(within(results).queryByRole("link", { name: "Evil" })).not.toBeInTheDocument();
    expect(apiMock.runWishSearch).toHaveBeenCalledWith({ topic: "books", criteria: { genre: "fantasy" }, limit: 5 });
  });

  it("switches topics with pressed-state buttons", async () => {
    const user = userEvent.setup();
    render(<WishSearchPage />);
    const books = await screen.findByRole("button", { name: /books/i });
    expect(books).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: /films/i }));
    expect(screen.getByRole("button", { name: /films/i })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByLabelText(/^genre/i)).not.toBeInTheDocument();
  });
});
