import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import ShoppingPage from "../pages/ShoppingPage";
import { ToastProvider } from "../components/ui";
import { ApiError } from "../api/api";
import { QueryWrapper } from "./utils/queryClient";
import { mockViewport } from "./mocks/matchMedia";

const ME = "user-me";
const LISTS = [
  {
    id: 10,
    name: "Weekly groceries",
    status: "active",
    ownerId: ME,
    sharedWithUserIds: [],
    dueDate: null,
    products: [
      { id: 100, name: "Bread", qty: 1, weight: "szt", category: "bakery", bought: false },
      { id: 101, name: "Milk", qty: 2, weight: "l", category: "dairy", bought: true },
    ],
  },
  { id: 11, name: "Party supplies", status: "active", ownerId: "user-other", sharedWithUserIds: [ME], dueDate: null, products: [] },
  { id: 12, name: "Old list", status: "archived", ownerId: ME, sharedWithUserIds: [], dueDate: null, products: [] },
];
const USERS = [{ id: "user-alice", firstName: "Alice", lastName: "Smith", email: "alice@example.com" }];

const { apiMock, authMock } = vi.hoisted(() => ({
  apiMock: {
    getLists: vi.fn(),
    createList: vi.fn(),
    updateList: vi.fn(),
    updateProduct: vi.fn(),
    updateListStatus: vi.fn(),
    deleteList: vi.fn(),
    shareList: vi.fn(),
    addProduct: vi.fn(),
    removeProduct: vi.fn(),
    setProductBought: vi.fn(),
    getShareableUsers: vi.fn(),
  },
  authMock: { permissions: ["shopping.view", "shopping.manage"] },
}));

vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: ME, instanceId: 1 },
    hasPermission: (p) => authMock.permissions.includes(p),
  }),
}));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

function LocationProbe() {
  const { pathname, search, hash } = useLocation();
  return <output data-testid="location">{pathname + search + hash}</output>;
}

function renderAt(path) {
  return render(
    <QueryWrapper>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/shopping/:listId?" element={<ShoppingPage />} />
          </Routes>
          <LocationProbe />
        </MemoryRouter>
      </ToastProvider>
    </QueryWrapper>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  authMock.permissions = ["shopping.view", "shopping.manage"];
  mockViewport(1280);
  apiMock.getLists.mockResolvedValue(structuredClone(LISTS));
  apiMock.getShareableUsers.mockResolvedValue(USERS);
});
afterEach(() => {
  delete window.matchMedia;
});

describe("ShoppingPage", () => {
  it("encodes a legacy ?listId= value instead of injecting path, query or hash (N-2)", async () => {
    renderAt("/shopping?listId=..%2F..%2Fusers%3Fx%3D1%23h");
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/shopping/..%2F..%2Fusers%3Fx%3D1%23h"));
    expect(screen.getByTestId("location").textContent).not.toMatch(/[?#]/);
  });

  it("shows active lists with progress and filters the archive", async () => {
    const user = userEvent.setup();
    renderAt("/shopping");
    const nav = await screen.findByRole("navigation", { name: "Lists" });
    expect(within(nav).getByRole("link", { name: /Weekly groceries/ })).toHaveTextContent("1/2");
    expect(within(nav).queryByText("Old list")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Archive/ }));
    expect(within(nav).getByRole("link", { name: /Old list/ })).toBeInTheDocument();
  });

  it("opens /shopping/:id directly and marks it current in the index", async () => {
    renderAt("/shopping/10");
    expect(await screen.findByRole("heading", { level: 2, name: "Weekly groceries" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Weekly groceries/ })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("heading", { name: "Bakery" })).toBeInTheDocument();
  });

  it("shows not found with a way back for an unknown list", async () => {
    renderAt("/shopping/999");
    expect(await screen.findByRole("heading", { name: "List not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Back to lists/ })).toHaveAttribute("href", "/shopping");
  });

  it("ticks a product off with Space through the K8 endpoint", async () => {
    const user = userEvent.setup();
    apiMock.setProductBought.mockResolvedValue({ ...LISTS[0].products[0], bought: true });
    renderAt("/shopping/10");

    const bread = await screen.findByRole("checkbox", { name: "Bread" });
    bread.focus();
    await user.keyboard(" ");

    expect(screen.getByRole("checkbox", { name: /Bread/ })).toBeChecked();
    await waitFor(() => expect(apiMock.setProductBought).toHaveBeenCalledWith(10, 100, true));
    expect(apiMock.updateList).not.toHaveBeenCalled();
  });

  it("rolls the checkbox back and offers retry when saving fails", async () => {
    const user = userEvent.setup();
    apiMock.setProductBought.mockRejectedValue(new ApiError({ status: 0, message: "offline" }));
    renderAt("/shopping/10");

    await user.click(await screen.findByRole("checkbox", { name: "Bread" }));
    expect(await screen.findByText("Couldn't save changes.")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Bread" })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("lets a viewer without shopping.manage tick products but not edit", async () => {
    const user = userEvent.setup();
    authMock.permissions = ["shopping.view"];
    apiMock.setProductBought.mockResolvedValue({ ...LISTS[0].products[0], bought: true });
    renderAt("/shopping/10");

    await user.click(await screen.findByRole("checkbox", { name: "Bread" }));
    await waitFor(() => expect(apiMock.setProductBought).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "New list" })).not.toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Add product" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete Bread" })).not.toBeInTheDocument();
  });

  it("adds a product and keeps focus in the name field", async () => {
    const user = userEvent.setup();
    apiMock.addProduct.mockResolvedValue({ id: 102, name: "Eggs", qty: 1, weight: "szt", category: null, bought: false });
    renderAt("/shopping/10");

    const name = await screen.findByLabelText("Product name");
    await user.type(name, "Eggs{Enter}");

    expect(await screen.findByRole("checkbox", { name: "Eggs" })).toBeInTheDocument();
    expect(apiMock.addProduct).toHaveBeenCalledWith(10, expect.objectContaining({ name: "Eggs", qty: 1 }));
    expect(name).toHaveValue("");
    expect(name).toHaveFocus();
  });

  it("edits one product with PATCH instead of PUT of the whole list", async () => {
    const user = userEvent.setup();
    apiMock.updateProduct.mockResolvedValue({ ...LISTS[0].products[0], name: "Rye bread", qty: 3 });
    renderAt("/shopping/10");

    await user.click(await screen.findByRole("button", { name: "Edit Bread" }));
    const name = screen.getAllByLabelText("Product name").at(-1); // the inline editor follows the add bar
    await user.clear(name);
    await user.type(name, "Rye bread");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(apiMock.updateProduct).toHaveBeenCalledWith(10, 100, expect.objectContaining({ name: "Rye bread" })),
    );
    expect(apiMock.updateList).not.toHaveBeenCalled();
    expect(await screen.findByRole("checkbox", { name: "Rye bread" })).toBeInTheDocument();
  });

  it("shows the first violation of a 422 when the product update is rejected", async () => {
    const user = userEvent.setup();
    apiMock.updateProduct.mockRejectedValue(
      Object.assign(new Error("Validation failed"), {
        status: 422,
        violations: [{ propertyPath: "qty", message: "Quantity must be positive." }],
      }),
    );
    renderAt("/shopping/10");
    await user.click(await screen.findByRole("button", { name: "Edit Bread" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Couldn't save changes. Quantity must be positive.")).toBeInTheDocument();
  });

  it("removes a product with Undo and sends DELETE only after the toast closes", async () => {
    const user = userEvent.setup();
    apiMock.removeProduct.mockResolvedValue(null);
    renderAt("/shopping/10");

    await user.click(await screen.findByRole("button", { name: "Delete Bread" }));
    expect(screen.queryByRole("checkbox", { name: "Bread" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByRole("checkbox", { name: "Bread" })).toBeInTheDocument();
    expect(apiMock.removeProduct).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Delete Bread" }));
    const toast = screen.getByText("Deleted “Bread”.").closest(".toast");
    await user.click(within(toast).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(apiMock.removeProduct).toHaveBeenCalledWith(10, 100));
  });

  it("archives at once with Undo", async () => {
    const user = userEvent.setup();
    apiMock.updateListStatus
      .mockResolvedValueOnce({ ...LISTS[0], status: "archived" })
      .mockResolvedValueOnce({ ...LISTS[0], status: "active" });
    renderAt("/shopping/10");

    await user.click(await screen.findByRole("button", { name: "Actions for list “Weekly groceries”" }));
    await user.click(screen.getByRole("menuitem", { name: "Archive" }));
    expect(await screen.findByText("Moved to the archive.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(apiMock.updateListStatus).toHaveBeenLastCalledWith(10, "active"));
  });

  it("asks before deleting a list and names it", async () => {
    const user = userEvent.setup();
    apiMock.deleteList.mockResolvedValue(null);
    renderAt("/shopping/10");

    await user.click(await screen.findByRole("button", { name: "Actions for list “Weekly groceries”" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete list…" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete the list “Weekly groceries”?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete list" }));
    await waitFor(() => expect(apiMock.deleteList).toHaveBeenCalledWith(10));
  });

  it("shares only own lists", async () => {
    const user = userEvent.setup();
    apiMock.shareList.mockResolvedValue({ ...LISTS[0], sharedWithUserIds: ["user-alice"] });
    renderAt("/shopping/11");
    await screen.findByRole("heading", { level: 2, name: "Party supplies" });
    expect(screen.queryByRole("button", { name: "Share" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: /Weekly groceries/ }));
    await user.click(await screen.findByRole("button", { name: "Share" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByText("Alice Smith"));
    await user.click(within(dialog).getByRole("button", { name: /^share$/i }));
    await waitFor(() => expect(apiMock.shareList).toHaveBeenCalledWith(10, "user-alice"));
  });

  it("on phones shows the index or the detail, not both", async () => {
    mockViewport(375);
    renderAt("/shopping/10");
    expect(await screen.findByRole("heading", { level: 2, name: "Weekly groceries" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Lists" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Back to lists/ })).toHaveAttribute("href", "/shopping");
  });
});
