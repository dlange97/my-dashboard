/**
 * Shopping list categories on the detail screen: sections by categoryOrder,
 * allowlist rendering (SR-14, M1/M2), moving categories, hints while adding a
 * product (debounce, manual choice wins, 403/429/network do not block, M3).
 */
import React from "react";
import { AccessibilityInfo, Alert } from "react-native";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import ShoppingDetailScreen from "../screens/ShoppingDetailScreen";
import { ApiError } from "../api/errors";
import { resetSuggestPause } from "../utils/suggestPause";

jest.setTimeout(60000);

let mockPermissions: string[] = [];

jest.mock("@react-navigation/native", () => ({
  ...jest.requireActual("@react-navigation/native"),
  useRoute: () => ({ params: { listId: 3, listName: "Groceries" } }),
}));

jest.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u1" },
    hasPermission: (p: string) => mockPermissions.includes(p),
  }),
}));

let mockLocale: string | undefined;
jest.mock("../context/TranslationContext", () => ({
  useTranslation: () => ({ t: (_: string, fallback: string) => fallback, locale: mockLocale }),
}));

jest.mock("../api/api", () => ({
  __esModule: true,
  default: {
    getLists: jest.fn(),
    setProductBought: jest.fn(),
    addProduct: jest.fn(),
    removeProduct: jest.fn(),
    updateProduct: jest.fn(),
    suggestCategory: jest.fn(),
    updateListCategoryOrder: jest.fn(),
  },
  setOnSessionExpired: jest.fn(),
  setOnInstanceInvalid: jest.fn(),
  refreshSession: jest.fn().mockResolvedValue(false),
  refreshSessionOutcome: jest.fn().mockResolvedValue("rejected"),
}));

import api from "../api/api";

const mocked = api as unknown as Record<string, jest.Mock>;
const MANAGE = ["shopping.view", "shopping.manage"];
const XSS = "<img src=x onerror=alert(1)>";

const product = (id: number, name: string, category: string | null) => ({
  id, name, qty: 1, weight: null, category, bought: false, position: id,
});

function makeList(overrides: Record<string, unknown> = {}) {
  return {
    id: 3,
    name: "Groceries",
    status: "active",
    ownerId: "owner",
    createdAt: "",
    categoryOrder: null,
    products: [
      product(1, "Milk", "dairy"),
      product(2, "Cheese", "dairy"),
      product(3, "Ham", "meat"),
      product(4, "Soap", null),
    ],
    ...overrides,
  };
}

function load(list = makeList()) {
  mocked.getLists.mockResolvedValue([JSON.parse(JSON.stringify(list))]);
}

/** Section headers in screen order, e.g. ["Dairy (2)", "Meat (1)", "Other (1)"]. */
function headers() {
  return screen.queryAllByRole("header").map((h) => h.props.children.join(""));
}

async function openDetail(permissions = MANAGE) {
  mockPermissions = permissions;
  await render(<ShoppingDetailScreen />);
  await screen.findByRole("checkbox", { name: "Milk" }, { timeout: 5000 });
}

beforeEach(() => {
  jest.clearAllMocks();
  resetSuggestPause();
  mockLocale = undefined;
  load();
});

describe("sections by category", () => {
  it("groups products under category headers with counts, other last", async () => {
    await openDetail();
    expect(headers()).toEqual(["Dairy (2)", "Meat (1)", "Other (1)"]);
    const dairy = screen.getByTestId("category-section-dairy");
    expect(within(dairy).getByText("Dairy (2)")).toBeTruthy();
  });

  it("follows categoryOrder and puts missing categories after it", async () => {
    load(makeList({ categoryOrder: ["meat", "dairy"] }));
    await openDetail();
    expect(headers()).toEqual(["Meat (1)", "Dairy (2)", "Other (1)"]);
  });

  it("uses Polish labels for a Polish locale", async () => {
    mockLocale = "pl";
    await openDetail();
    expect(headers()).toEqual(["Nabiał (2)", "Mięso (1)", "Inne (1)"]);
  });

  it("M1/M2: renders an unknown or hostile category as Other and the name as plain text (SR-14)", async () => {
    load(
      makeList({
        products: [
          product(1, XSS, XSS),
          product(2, "Proto", "__proto__"),
          product(3, "Legacy", "Nabiał"),
          product(4, "Milk", "dairy"),
        ],
      }),
    );
    await openDetail();
    expect(headers()).toEqual(["Dairy (1)", "Other (3)"]);
    // the name is shown as text, the raw category value is never shown anywhere
    expect(screen.getByText(new RegExp(XSS.replace(/[()]/g, "\\$&")))).toBeTruthy();
    expect(screen.queryByText("__proto__")).toBeNull();
    expect(screen.queryByText("Nabiał")).toBeNull();
    // only allowlisted keys reach testIDs
    expect(screen.queryByTestId(/category-section-(?!dairy$|other$)/)).toBeNull();
    expect(screen.getByTestId("category-section-other")).toBeTruthy();
  });

  it("treats a hostile categoryOrder as the default order", async () => {
    load(makeList({ categoryOrder: ["__proto__", XSS, "meat", "meat"] }));
    await openDetail();
    expect(headers()).toEqual(["Meat (1)", "Dairy (2)", "Other (1)"]);
  });

  it("shows the empty state without sections", async () => {
    load(makeList({ products: [] }));
    mockPermissions = MANAGE;
    await render(<ShoppingDetailScreen />);
    expect(await screen.findByText("No products yet", {}, { timeout: 5000 })).toBeTruthy();
  });
});

describe("moving categories", () => {
  it("moves a category down, saves the full order and announces the position", async () => {
    mocked.updateListCategoryOrder.mockResolvedValue(makeList());
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
    await openDetail();

    await fireEvent.press(screen.getByRole("button", { name: "Move category Dairy down" }));

    await waitFor(() => expect(headers()).toEqual(["Meat (1)", "Dairy (2)", "Other (1)"]));
    expect(mocked.updateListCategoryOrder).toHaveBeenCalledTimes(1);
    const [listId, order] = mocked.updateListCategoryOrder.mock.calls[0];
    expect(listId).toBe(3);
    expect(order).toHaveLength(12);
    expect(order.slice(0, 2)).toEqual(["meat", "dairy"]);
    expect(announce).toHaveBeenCalledWith("Category Dairy moved to position 2 of 3");
    announce.mockRestore();
  });

  it("moves a category up", async () => {
    mocked.updateListCategoryOrder.mockResolvedValue(makeList());
    await openDetail();
    await fireEvent.press(screen.getByRole("button", { name: "Move category Other up" }));
    await waitFor(() => expect(headers()).toEqual(["Dairy (2)", "Other (1)", "Meat (1)"]));
    expect(mocked.updateListCategoryOrder.mock.calls[0][1].indexOf("other")).toBeLessThan(
      mocked.updateListCategoryOrder.mock.calls[0][1].indexOf("meat"),
    );
  });

  it("disables up for the first and down for the last category", async () => {
    await openDetail();
    expect(screen.getByRole("button", { name: "Move category Dairy up" }).props.accessibilityState).toMatchObject({ disabled: true });
    expect(screen.getByRole("button", { name: "Move category Other down" }).props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(screen.getByRole("button", { name: "Move category Dairy up" }));
    expect(mocked.updateListCategoryOrder).not.toHaveBeenCalled();
  });

  it("announces in Polish for a Polish locale", async () => {
    mockLocale = "pl";
    mocked.updateListCategoryOrder.mockResolvedValue(makeList());
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
    await openDetail();
    await fireEvent.press(screen.getByRole("button", { name: "Przesuń kategorię Nabiał w dół" }));
    await waitFor(() => expect(announce).toHaveBeenCalledWith("Kategoria Nabiał przesunięta na pozycję 2 z 3"));
    announce.mockRestore();
  });

  it("rolls the order back and shows a message when saving fails", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    mocked.updateListCategoryOrder.mockRejectedValue(new ApiError({ status: 403, message: "forbidden" }));
    await openDetail();

    await fireEvent.press(screen.getByRole("button", { name: "Move category Dairy down" }));

    await waitFor(() => expect(alert).toHaveBeenCalledWith("Error", "You do not have permission to perform this action."));
    expect(headers()).toEqual(["Dairy (2)", "Meat (1)", "Other (1)"]);
    alert.mockRestore();
  });

  it("shows the order but no move buttons and no editing without shopping.manage", async () => {
    load(makeList({ categoryOrder: ["meat", "dairy"] }));
    await openDetail(["shopping.view"]);
    expect(headers()).toEqual(["Meat (1)", "Dairy (2)", "Other (1)"]);
    expect(screen.queryByRole("button", { name: /Move category/ })).toBeNull();
    expect(screen.queryByTestId("product-category-1")).toBeNull();
    expect(mocked.updateListCategoryOrder).not.toHaveBeenCalled();
  });
});

describe("changing the category of a product", () => {
  it("saves the new key through PATCH and moves the product to its section", async () => {
    mocked.updateProduct.mockResolvedValue({});
    await openDetail();
    await fireEvent.press(screen.getByTestId("product-category-4"));
    await fireEvent.press(await screen.findByRole("radio", { name: "Hygiene" }));
    await waitFor(() => expect(headers()).toEqual(["Dairy (2)", "Meat (1)", "Hygiene (1)"]));
    expect(mocked.updateProduct).toHaveBeenCalledWith(3, 4, { category: "hygiene" });
  });

  it("sends null (not an empty string) for Other", async () => {
    mocked.updateProduct.mockResolvedValue({});
    await openDetail();
    await fireEvent.press(screen.getByTestId("product-category-3"));
    await fireEvent.press(await screen.findByRole("radio", { name: "Other" }));
    await waitFor(() => expect(mocked.updateProduct).toHaveBeenCalledWith(3, 3, { category: null }));
  });

  it("rolls back when the update fails", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    mocked.updateProduct.mockRejectedValue(new ApiError({ status: 422, message: "bad category" }));
    await openDetail();
    await fireEvent.press(screen.getByTestId("product-category-4"));
    await fireEvent.press(await screen.findByRole("radio", { name: "Hygiene" }));
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Error", "bad category"));
    expect(headers()).toEqual(["Dairy (2)", "Meat (1)", "Other (1)"]);
    alert.mockRestore();
  });

  it("F-3: a second change of the same product waits; the failed first one rolls back cleanly", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    let fail: (e: unknown) => void = () => {};
    mocked.updateProduct.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    await openDetail();
    await fireEvent.press(screen.getByTestId("product-category-4"));
    await fireEvent.press(await screen.findByRole("radio", { name: "Hygiene" }));
    await waitFor(() => expect(headers()).toEqual(["Dairy (2)", "Meat (1)", "Hygiene (1)"]));

    // Second, quick change of the same product while the first PATCH is in flight.
    await fireEvent.press(screen.getByTestId("product-category-4"));
    await fireEvent.press(await screen.findByRole("radio", { name: "Meat" }));
    expect(mocked.updateProduct).toHaveBeenCalledTimes(1);

    await act(async () => {
      fail(new ApiError({ status: 422, message: "bad category" }));
    });
    await waitFor(() => expect(alert).toHaveBeenCalledWith("Error", "bad category"));
    expect(headers()).toEqual(["Dairy (2)", "Meat (1)", "Other (1)"]);

    // The product is free again: the next change goes through.
    mocked.updateProduct.mockResolvedValue({});
    await fireEvent.press(screen.getByTestId("product-category-4"));
    await fireEvent.press(await screen.findByRole("radio", { name: "Meat" }));
    await waitFor(() => expect(headers()).toEqual(["Dairy (2)", "Meat (2)"]));
    expect(mocked.updateProduct).toHaveBeenLastCalledWith(3, 4, { category: "meat" });
    alert.mockRestore();
  });

  it("F-3: a change in flight does not block another product", async () => {
    mocked.updateProduct.mockReturnValueOnce(new Promise(() => {}));
    mocked.updateProduct.mockResolvedValue({});
    await openDetail();
    await fireEvent.press(screen.getByTestId("product-category-4"));
    await fireEvent.press(await screen.findByRole("radio", { name: "Hygiene" }));
    await fireEvent.press(screen.getByTestId("product-category-3"));
    await fireEvent.press(await screen.findByRole("radio", { name: "Dairy" }));
    await waitFor(() => expect(mocked.updateProduct).toHaveBeenCalledTimes(2));
    expect(mocked.updateProduct).toHaveBeenLastCalledWith(3, 3, { category: "dairy" });
  });
});

describe("adding a product with a category hint", () => {
  const SUGGEST = { category: "dairy", source: "dictionary", confidence: "high" };

  async function openForm() {
    await openDetail();
    await fireEvent.press(screen.getByRole("button", { name: "Add" }));
    return screen.getByPlaceholderText("Product name");
  }

  async function typeAndWait(input: ReturnType<typeof screen.getByPlaceholderText>, text: string, ms = 400) {
    await fireEvent.changeText(input, text);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(ms);
    });
  }

  beforeEach(() => {
    mocked.addProduct.mockImplementation(async (_id: number, p: Record<string, unknown>) => ({
      id: 99, qty: 1, weight: null, bought: false, position: 9, ...p,
    }));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("debounces, marks the hint, and saves the suggested key", async () => {
    mocked.suggestCategory.mockResolvedValue(SUGGEST);
    const input = await openForm();
    jest.useFakeTimers();

    await fireEvent.changeText(input, "ml");
    await act(async () => { await jest.advanceTimersByTimeAsync(200); });
    await fireEvent.changeText(input, "mleko");
    await act(async () => { await jest.advanceTimersByTimeAsync(399); });
    expect(mocked.suggestCategory).not.toHaveBeenCalled();
    await act(async () => { await jest.advanceTimersByTimeAsync(1); });

    expect(mocked.suggestCategory).toHaveBeenCalledTimes(1);
    expect(mocked.suggestCategory).toHaveBeenCalledWith("mleko", expect.any(AbortSignal));
    expect(screen.getByTestId("category-suggested").props.children.join("")).toBe("Suggestion: Dairy");
    expect(screen.getByRole("radio", { name: "Dairy" }).props.accessibilityState).toMatchObject({ selected: true });

    await fireEvent.press(screen.getByText("Add"));
    await waitFor(() => expect(mocked.addProduct).toHaveBeenCalledWith(3, { name: "mleko", category: "dairy" }));
  });

  it("shows the marker in Polish", async () => {
    mockLocale = "pl";
    mocked.suggestCategory.mockResolvedValue(SUGGEST);
    mockPermissions = MANAGE;
    await render(<ShoppingDetailScreen />);
    await screen.findByRole("checkbox", { name: "Milk" }, { timeout: 5000 });
    await fireEvent.press(screen.getByRole("button", { name: "Add" }));
    const input = screen.getByPlaceholderText("Product name");
    jest.useFakeTimers();
    await typeAndWait(input, "mleko");
    expect(screen.getByTestId("category-suggested").props.children.join("")).toBe("Podpowiedź: Nabiał");
  });

  it("a manual choice wins over the hint, also over a later one", async () => {
    mocked.suggestCategory.mockResolvedValue(SUGGEST);
    const input = await openForm();
    jest.useFakeTimers();
    await typeAndWait(input, "mleko");
    await fireEvent.press(screen.getByRole("radio", { name: "Meat" }));
    expect(screen.queryByTestId("category-suggested")).toBeNull();

    mocked.suggestCategory.mockResolvedValue({ ...SUGGEST, category: "bakery" });
    await typeAndWait(input, "chleb");
    expect(screen.getByRole("radio", { name: "Meat" }).props.accessibilityState).toMatchObject({ selected: true });

    await fireEvent.press(screen.getByText("Add"));
    await waitFor(() => expect(mocked.addProduct).toHaveBeenCalledWith(3, { name: "chleb", category: "meat" }));
  });

  it("a manual 'Other' is saved as null even when a hint exists", async () => {
    mocked.suggestCategory.mockResolvedValue(SUGGEST);
    const input = await openForm();
    jest.useFakeTimers();
    await typeAndWait(input, "mleko");
    await fireEvent.press(screen.getByRole("radio", { name: "Other" }));
    await fireEvent.press(screen.getByText("Add"));
    await waitFor(() => expect(mocked.addProduct).toHaveBeenCalledWith(3, { name: "mleko", category: null }));
  });

  it("sends null when there is no hint and no choice (never an empty string)", async () => {
    mocked.suggestCategory.mockResolvedValue({ category: null, source: "none", confidence: "low" });
    const input = await openForm();
    jest.useFakeTimers();
    await typeAndWait(input, "qwerty");
    expect(screen.queryByTestId("category-suggested")).toBeNull();
    await fireEvent.press(screen.getByText("Add"));
    await waitFor(() => expect(mocked.addProduct).toHaveBeenCalledWith(3, { name: "qwerty", category: null }));
  });

  it("does not ask for a single character", async () => {
    const input = await openForm();
    jest.useFakeTimers();
    await typeAndWait(input, "m", 2000);
    expect(mocked.suggestCategory).not.toHaveBeenCalled();
  });

  it("M3: a 429 shows a hint message and still allows adding the product", async () => {
    mocked.suggestCategory.mockRejectedValue(new ApiError({ status: 429, message: "slow", retryAfter: 30 }));
    const input = await openForm();
    jest.useFakeTimers();
    await typeAndWait(input, "mleko");
    expect(screen.getByTestId("category-suggest-problem")).toBeTruthy();
    await fireEvent.press(screen.getByText("Add"));
    await waitFor(() => expect(mocked.addProduct).toHaveBeenCalledWith(3, { name: "mleko", category: null }));
  });

  it("M3: a 403 or a network error does not block adding either", async () => {
    mocked.suggestCategory.mockRejectedValue(new ApiError({ status: 0, code: "network_error", message: "offline" }));
    const input = await openForm();
    jest.useFakeTimers();
    await typeAndWait(input, "mleko");
    expect(screen.getByTestId("category-suggest-problem")).toBeTruthy();
    mocked.suggestCategory.mockRejectedValue(new ApiError({ status: 403, message: "no" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Snacks" }));
    await fireEvent.press(screen.getByText("Add"));
    await waitFor(() => expect(mocked.addProduct).toHaveBeenCalledWith(3, { name: "mleko", category: "snacks" }));
  });

  it("makes no suggestion calls and offers no form without shopping.manage", async () => {
    await openDetail(["shopping.view"]);
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    expect(screen.queryByPlaceholderText("Product name")).toBeNull();
    expect(mocked.suggestCategory).not.toHaveBeenCalled();
  });
});
