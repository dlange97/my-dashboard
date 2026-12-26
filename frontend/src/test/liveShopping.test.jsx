import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ShoppingPage from "../pages/ShoppingPage";
import { ToastProvider } from "../components/ui";
import { invalidateForChange } from "../live/invalidate";
import { QueryWrapper, createTestQueryClient } from "./utils/queryClient";
import { mockViewport } from "./mocks/matchMedia";

/**
 * L0 on shopping: a background refresh keeps the list on screen and never
 * drops or overwrites an inline edit, even when the product moves to another
 * category group (that remounts the row).
 */
const ME = "user-me";
const product = (id, name, category, extra = {}) => ({ id, name, qty: 1, weight: "szt", category, bought: false, ...extra });
const list = (products, extra = {}) => ({
  id: 10,
  name: "Weekly groceries",
  status: "active",
  ownerId: ME,
  sharedWithUserIds: [],
  dueDate: null,
  categoryOrder: null,
  products,
  ...extra,
});

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    getLists: vi.fn(),
    updateList: vi.fn(),
    updateProduct: vi.fn(),
    suggestCategory: vi.fn(),
    setProductBought: vi.fn(),
  },
}));
vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: ME, instanceId: 1 }, hasPermission: () => true }),
}));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

function renderShopping(client) {
  return render(
    <QueryWrapper client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/shopping/10"]}>
          <Routes>
            <Route path="/shopping/:listId?" element={<ShoppingPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryWrapper>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockViewport(1280);
  apiMock.suggestCategory.mockResolvedValue({ category: null, confidence: null });
});
afterEach(() => {
  delete window.matchMedia;
});

describe("Shopping: invisible background refresh (L0)", () => {
  it("keeps the list on screen during a refetch and ticks in place", async () => {
    const client = createTestQueryClient();
    apiMock.getLists.mockResolvedValueOnce([list([product(1, "Bread", "bakery")])]);
    const { container } = renderShopping(client);
    const box = await screen.findByRole("checkbox", { name: "Bread" });

    apiMock.getLists.mockResolvedValueOnce([list([product(1, "Bread", "bakery", { bought: true })])]);
    await act(() => invalidateForChange(client, { entityType: "shoppingProduct", id: 1, instanceId: 1 }, 1));

    await waitFor(() => expect(box).toBeChecked());
    expect(screen.getByRole("checkbox", { name: /Bread/ })).toBe(box);
    expect(container.querySelector(".skeleton-frame")).toBeNull();
  });

  it("an inline product edit survives the product moving to another category elsewhere", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    apiMock.getLists.mockResolvedValueOnce([list([product(1, "Bread", "bakery"), product(2, "Milk", "dairy")])]);
    renderShopping(client);
    await user.click(await screen.findByRole("button", { name: "Edit Bread" }));
    const editForm = () => document.querySelector(".product-row--editing form");
    const name = within(editForm()).getByRole("textbox", { name: "Product name" });
    await user.clear(name);
    await user.type(name, "Rye bread");

    // someone else moved Bread to "dairy" and renamed it
    apiMock.getLists.mockResolvedValueOnce([list([product(1, "Bread roll", "dairy"), product(2, "Milk", "dairy")])]);
    await act(() => client.invalidateQueries({ queryKey: ["shopping-lists"] }));

    await waitFor(() => expect(screen.queryByRole("heading", { level: 3, name: "Bakery" })).not.toBeInTheDocument());
    const form = editForm();
    expect(within(form).getByRole("textbox", { name: "Product name" })).toHaveValue("Rye bread");
    expect(within(form).getByText(/Changed elsewhere/)).toBeInTheDocument();

    await user.click(within(form).getByRole("button", { name: "Load their version" }));
    expect(within(form).getByRole("textbox", { name: "Product name" })).toHaveValue("Bread roll");
  });

  it("the list name form keeps a dirty draft and shows the notice", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    apiMock.getLists.mockResolvedValueOnce([list([product(1, "Bread", "bakery")])]);
    renderShopping(client);
    await user.click(await screen.findByRole("button", { name: "Actions for list “Weekly groceries”" }));
    await user.click(screen.getByRole("menuitem", { name: "Edit name and due date" }));
    const name = screen.getByRole("textbox", { name: "List name" });
    await user.type(name, " 2");

    apiMock.getLists.mockResolvedValueOnce([list([product(1, "Bread", "bakery")], { name: "Party" })]);
    await act(() => client.invalidateQueries({ queryKey: ["shopping-lists"] }));

    expect(await screen.findByText(/Changed elsewhere/)).toBeInTheDocument();
    expect(name).toHaveValue("Weekly groceries 2");
    expect(name).toHaveFocus();
  });
});
