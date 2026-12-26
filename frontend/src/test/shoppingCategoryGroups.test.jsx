import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ShoppingPage from "../pages/ShoppingPage";
import { ToastProvider } from "../components/ui";
import { ApiError } from "../api/api";
import { QueryWrapper } from "./utils/queryClient";
import { axeComponent } from "./utils/axe";
import { mockViewport } from "./mocks/matchMedia";

const ME = "user-me";
const XSS = "<img src=x onerror=alert(1)>";
const product = (id, name, category) => ({ id, name, qty: 1, weight: "szt", category, bought: false });
const list = (overrides = {}) => ({
  id: 10,
  name: "Weekly groceries",
  status: "active",
  ownerId: ME,
  sharedWithUserIds: [],
  dueDate: null,
  categoryOrder: null,
  products: [product(1, "Bread", "bakery"), product(2, "Milk", "dairy"), product(3, "Apples", "fruits")],
  ...overrides,
});

const { apiMock, authMock } = vi.hoisted(() => ({
  apiMock: {
    getLists: vi.fn(),
    updateList: vi.fn(),
    updateListCategoryOrder: vi.fn(),
    suggestCategory: vi.fn(),
    setProductBought: vi.fn(),
  },
  authMock: { permissions: ["shopping.view", "shopping.manage"] },
}));

vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: ME, instanceId: 1 }, hasPermission: (p) => authMock.permissions.includes(p) }),
}));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

function renderList() {
  return render(
    <QueryWrapper>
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

const headings = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  authMock.permissions = ["shopping.view", "shopping.manage"];
  mockViewport(1280);
  apiMock.getLists.mockResolvedValue([list()]);
  apiMock.updateListCategoryOrder.mockImplementation(async (_id, categoryOrder) => list({ categoryOrder }));
});
afterEach(() => {
  delete window.matchMedia;
});

describe("category groups: order and rendering (SR-14)", () => {
  it("uses the default order when categoryOrder is null", async () => {
    renderList();
    await screen.findByRole("heading", { level: 2, name: "Weekly groceries" });
    expect(headings()).toEqual(["Dairy", "Fruit", "Bakery"]);
  });

  it("follows categoryOrder and appends categories it does not list in the default order", async () => {
    apiMock.getLists.mockResolvedValue([list({ categoryOrder: ["bakery"] })]);
    renderList();
    await screen.findByRole("heading", { level: 2, name: "Weekly groceries" });
    expect(headings()).toEqual(["Bakery", "Dairy", "Fruit"]);
  });

  it("keeps Other last by default, even for null, empty and unknown categories", async () => {
    apiMock.getLists.mockResolvedValue([
      list({ products: [product(1, "Pen", null), product(2, "Milk", "dairy"), product(3, "Rope", "rope")] }),
    ]);
    renderList();
    await screen.findByRole("heading", { level: 2, name: "Weekly groceries" });
    expect(headings()).toEqual(["Dairy", "Other"]);
    expect(screen.getByRole("region", { name: "Other" })).toHaveTextContent("Pen");
    expect(screen.getByRole("region", { name: "Other" })).toHaveTextContent("Rope");
  });

  it("W1: hostile category values and names render as plain text in the Other group", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    apiMock.getLists.mockResolvedValue([
      list({
        categoryOrder: [XSS, "__proto__", "dairy"],
        products: [
          product(1, XSS, XSS),
          product(2, "Proto", "__proto__"),
          product(3, "Constructor", "constructor"),
          product(4, "Script", '"><script>alert(1)</script>'),
          product(5, "Milk", "dairy"),
        ],
      }),
    ]);
    const { container } = renderList();
    await screen.findByRole("heading", { level: 2, name: "Weekly groceries" });

    expect(headings()).toEqual(["Dairy", "Other"]);
    expect(screen.getByRole("checkbox", { name: XSS })).toBeInTheDocument(); // the name is text
    expect(container.querySelector("img, script")).toBeNull();
    const ids = [...container.querySelectorAll(".product-group__title")].map((el) => el.id);
    ids.forEach((id) => expect(id).toMatch(/^product-group-[a-z]+$/));
    expect(new Set(ids).size).toBe(ids.length);
    container.querySelectorAll("[class]").forEach((el) => expect(el.getAttribute("class")).not.toMatch(/[<>"=]|proto|onerror/));
    expect(Object.prototype).not.toHaveProperty("polluted");
    expect(alertSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it("W5: has no axe violations (with and without controls)", async () => {
    const { container } = renderList();
    await screen.findByRole("heading", { level: 2, name: "Weekly groceries" });
    expect(await axeComponent(container)).toHaveNoViolations();
  });

  it("W5: has no axe violations for a read-only user", async () => {
    authMock.permissions = ["shopping.view"];
    const { container } = renderList();
    await screen.findByRole("heading", { level: 2, name: "Weekly groceries" });
    expect(await axeComponent(container)).toHaveNoViolations();
  });
});

describe("moving categories", () => {
  it("W3: moves a category down with the keyboard, announces it and keeps focus on its header", async () => {
    const user = userEvent.setup();
    renderList();
    const down = await screen.findByRole("button", { name: "Move category Dairy down" });
    down.focus();
    await user.keyboard("{Enter}");

    expect(apiMock.updateListCategoryOrder).toHaveBeenCalledWith(10, ["fruits", "dairy", "bakery"]);
    expect(apiMock.updateList).not.toHaveBeenCalled(); // never a PUT of the whole list
    expect(headings()).toEqual(["Fruit", "Dairy", "Bakery"]);
    expect(screen.getByText("Category Dairy moved to position 2 of 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move category Dairy down" })).toHaveFocus();
  });

  it("moves up with Space and moves focus to the other button when the edge is reached", async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByRole("heading", { level: 2, name: "Weekly groceries" });
    await user.click(screen.getByRole("button", { name: "Move category Bakery up" }));
    await user.click(screen.getByRole("button", { name: "Move category Bakery up" }));

    expect(apiMock.updateListCategoryOrder).toHaveBeenLastCalledWith(10, ["bakery", "dairy", "fruits"]);
    expect(headings()).toEqual(["Bakery", "Dairy", "Fruit"]);
    expect(screen.getByText("Category Bakery moved to position 1 of 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move category Bakery up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move category Bakery down" })).toHaveFocus();
  });

  it("disables moving beyond the ends", async () => {
    renderList();
    expect(await screen.findByRole("button", { name: "Move category Dairy up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move category Bakery down" })).toBeDisabled();
  });

  it("sends only the visible categories, in order", async () => {
    apiMock.getLists.mockResolvedValue([list({ categoryOrder: ["meat", "bakery", "dairy"] })]); // meat has no products
    const user = userEvent.setup();
    renderList();
    await user.click(await screen.findByRole("button", { name: "Move category Dairy up" }));
    expect(apiMock.updateListCategoryOrder).toHaveBeenCalledWith(10, ["dairy", "bakery", "fruits"]);
  });

  it("saves a drag and drop of the handle onto another group", async () => {
    renderList();
    await screen.findByRole("heading", { level: 2, name: "Weekly groceries" });
    const handles = screen.getAllByTitle("Drag to change the category order");
    const sections = screen.getAllByRole("region");
    const dataTransfer = { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: "", dropEffect: "" };

    fireEvent.dragStart(handles[0], { dataTransfer }); // Dairy
    fireEvent.dragOver(sections[2], { dataTransfer }); // onto Bakery
    fireEvent.drop(sections[2], { dataTransfer });

    await waitFor(() => expect(apiMock.updateListCategoryOrder).toHaveBeenCalledWith(10, ["fruits", "bakery", "dairy"]));
    expect(screen.getByText("Category Dairy moved to position 3 of 3")).toBeInTheDocument();
  });

  it("ignores drops that did not start from a handle", async () => {
    renderList();
    await screen.findByRole("heading", { level: 2, name: "Weekly groceries" });
    const section = screen.getAllByRole("region")[1];
    fireEvent.drop(section, { dataTransfer: { getData: () => "dairy" } });
    expect(apiMock.updateListCategoryOrder).not.toHaveBeenCalled();
  });

  it("rolls the order back and shows a toast when saving fails", async () => {
    apiMock.updateListCategoryOrder.mockRejectedValue(new ApiError({ status: 500, message: "boom" }));
    const user = userEvent.setup();
    renderList();
    await user.click(await screen.findByRole("button", { name: "Move category Dairy down" }));
    expect(await screen.findByText("Couldn't save the category order.")).toBeInTheDocument();
    expect(headings()).toEqual(["Dairy", "Fruit", "Bakery"]);
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("applies the optimistic order before the server answers", async () => {
    let finish;
    apiMock.updateListCategoryOrder.mockReturnValue(new Promise((r) => (finish = r)));
    const user = userEvent.setup();
    renderList();
    await user.click(await screen.findByRole("button", { name: "Move category Bakery up" }));
    expect(headings()).toEqual(["Dairy", "Bakery", "Fruit"]);
    finish(list({ categoryOrder: ["dairy", "bakery", "fruits"] }));
    await waitFor(() => expect(headings()).toEqual(["Dairy", "Bakery", "Fruit"]));
  });

  it("F-2: serializes order saves; a late answer never overwrites a newer order", async () => {
    const answers = [];
    apiMock.updateListCategoryOrder.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const user = userEvent.setup();
    renderList();
    await user.click(await screen.findByRole("button", { name: "Move category Bakery up" }));
    await user.click(screen.getByRole("button", { name: "Move category Dairy down" }));
    expect(headings()).toEqual(["Bakery", "Dairy", "Fruit"]);
    // Only one PATCH in flight; the second move waits.
    expect(apiMock.updateListCategoryOrder).toHaveBeenCalledTimes(1);
    expect(apiMock.updateListCategoryOrder).toHaveBeenLastCalledWith(10, ["dairy", "bakery", "fruits"]);

    answers[0](list({ categoryOrder: ["dairy", "bakery", "fruits"] }));
    await waitFor(() => expect(apiMock.updateListCategoryOrder).toHaveBeenCalledTimes(2));
    expect(apiMock.updateListCategoryOrder).toHaveBeenLastCalledWith(10, ["bakery", "dairy", "fruits"]);
    expect(headings()).toEqual(["Bakery", "Dairy", "Fruit"]); // the older answer did not flash back

    answers[1](list({ categoryOrder: ["bakery", "dairy", "fruits"] }));
    await waitFor(() => expect(headings()).toEqual(["Bakery", "Dairy", "Fruit"]));
    expect(apiMock.updateListCategoryOrder).toHaveBeenCalledTimes(2);
  });

  it("F-2: moves made while saving collapse into the newest one", async () => {
    const answers = [];
    apiMock.updateListCategoryOrder.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const user = userEvent.setup();
    renderList();
    await user.click(await screen.findByRole("button", { name: "Move category Bakery up" }));
    await user.click(screen.getByRole("button", { name: "Move category Bakery up" }));
    await user.click(screen.getByRole("button", { name: "Move category Dairy down" }));
    expect(apiMock.updateListCategoryOrder).toHaveBeenCalledTimes(1);

    answers[0](list({ categoryOrder: ["dairy", "bakery", "fruits"] }));
    await waitFor(() => expect(apiMock.updateListCategoryOrder).toHaveBeenCalledTimes(2));
    expect(apiMock.updateListCategoryOrder).toHaveBeenLastCalledWith(10, ["bakery", "fruits", "dairy"]);
    answers[1](list({ categoryOrder: ["bakery", "fruits", "dairy"] }));
    await waitFor(() => expect(headings()).toEqual(["Bakery", "Fruit", "Dairy"]));
  });

  it("F-2: a failure rolls back to the last confirmed order, not to the one before the first move", async () => {
    const answers = [];
    apiMock.updateListCategoryOrder.mockImplementation(
      () => new Promise((resolve, reject) => answers.push({ resolve, reject })),
    );
    const user = userEvent.setup();
    renderList();
    await user.click(await screen.findByRole("button", { name: "Move category Bakery up" }));
    await user.click(screen.getByRole("button", { name: "Move category Dairy down" }));

    answers[0].resolve(list({ categoryOrder: ["dairy", "bakery", "fruits"] })); // confirmed
    await waitFor(() => expect(apiMock.updateListCategoryOrder).toHaveBeenCalledTimes(2));
    answers[1].reject(new ApiError({ status: 500, message: "boom" }));

    expect(await screen.findByText("Couldn't save the category order.")).toBeInTheDocument();
    expect(headings()).toEqual(["Dairy", "Bakery", "Fruit"]);
  });

  it("F-2: a failed first save drops the waiting move and returns to the confirmed order", async () => {
    const answers = [];
    apiMock.updateListCategoryOrder.mockImplementation(
      () => new Promise((resolve, reject) => answers.push({ resolve, reject })),
    );
    const user = userEvent.setup();
    renderList();
    await user.click(await screen.findByRole("button", { name: "Move category Bakery up" }));
    await user.click(screen.getByRole("button", { name: "Move category Dairy down" }));
    answers[0].reject(new ApiError({ status: 500, message: "boom" }));
    expect(await screen.findByText("Couldn't save the category order.")).toBeInTheDocument();
    expect(headings()).toEqual(["Dairy", "Fruit", "Bakery"]);
    expect(apiMock.updateListCategoryOrder).toHaveBeenCalledTimes(1);
  });

  it("shows the order but no handles or buttons without shopping.manage", async () => {
    authMock.permissions = ["shopping.view"];
    apiMock.getLists.mockResolvedValue([list({ categoryOrder: ["bakery"] })]);
    renderList();
    await screen.findByRole("heading", { level: 2, name: "Weekly groceries" });
    expect(headings()).toEqual(["Bakery", "Dairy", "Fruit"]);
    expect(screen.queryByRole("button", { name: /Move category/ })).not.toBeInTheDocument();
    expect(screen.queryByTitle("Drag to change the category order")).not.toBeInTheDocument();
    const region = screen.getByRole("region", { name: "Bakery" });
    expect(within(region).getByRole("checkbox", { name: "Bread" })).toBeInTheDocument();
  });

  it("offers no move controls for a single group", async () => {
    apiMock.getLists.mockResolvedValue([list({ products: [product(1, "Milk", "dairy")] })]);
    renderList();
    await screen.findByRole("heading", { level: 3, name: "Dairy" });
    expect(screen.queryByRole("button", { name: /Move category/ })).not.toBeInTheDocument();
  });
});
