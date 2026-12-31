/**
 * K8: ticking products off needs only `shopping.view`
 * (PATCH …/products/{id}/bought); adding and removing needs `shopping.manage`.
 */
import React from "react";
import { Alert } from "react-native";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import ShoppingDetailScreen from "../screens/ShoppingDetailScreen";
import { ApiError } from "../api/errors";

// The first render of a screen pays the cold module-transform cost (slow on
// bind-mounted node_modules in CI containers).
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

jest.mock("../context/TranslationContext", () => ({
  useTranslation: () => ({ t: (_: string, fallback: string) => fallback }),
}));

jest.mock("../api/api", () => ({
  __esModule: true,
  default: {
    getLists: jest.fn(),
    setProductBought: jest.fn(),
    addProduct: jest.fn(),
    removeProduct: jest.fn(),
  },
  setOnSessionExpired: jest.fn(),
  setOnInstanceInvalid: jest.fn(),
  refreshSession: jest.fn().mockResolvedValue(false),
  refreshSessionOutcome: jest.fn().mockResolvedValue('rejected'),
}));

import api from "../api/api";

const list = {
  id: 3,
  name: "Groceries",
  status: "active",
  ownerId: "owner",
  createdAt: "",
  products: [
    { id: 2, name: "Milk", qty: 1, weight: null, category: null, bought: false, position: 0 },
  ],
};

function renderDetail() {
  return render(<ShoppingDetailScreen />);
}

describe("ShoppingDetailScreen (K8)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (api.getLists as jest.Mock).mockResolvedValue([JSON.parse(JSON.stringify(list))]);
  });

  it("lets a viewer (shopping.view only) tick a product off", async () => {
    mockPermissions = ["shopping.view"];
    (api.setProductBought as jest.Mock).mockResolvedValue({ ...list.products[0], bought: true });
    await renderDetail();

    const milk = await screen.findByRole("checkbox", { name: "Milk" }, { timeout: 5000 });
    expect(milk.props.accessibilityState).toMatchObject({ checked: false });

    await fireEvent.press(milk);

    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Milk" }).props.accessibilityState).toMatchObject({
      checked: true,
    }), { timeout: 5000 });
    expect(api.setProductBought).toHaveBeenCalledWith(3, 2, true);
  });

  it("hides add and delete for a viewer", async () => {
    mockPermissions = ["shopping.view"];
    await renderDetail();
    await screen.findByRole("checkbox", { name: "Milk" }, { timeout: 5000 });

    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
  });

  it("shows add and delete with shopping.manage", async () => {
    mockPermissions = ["shopping.view", "shopping.manage"];
    await renderDetail();
    await screen.findByRole("checkbox", { name: "Milk" }, { timeout: 5000 });

    expect(screen.getByRole("button", { name: "Add" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
  });

  it("rolls back and shows the server message when the toggle fails", async () => {
    mockPermissions = ["shopping.view"];
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    (api.setProductBought as jest.Mock).mockRejectedValue(
      new ApiError({ status: 404, message: "Product not found in this list." }),
    );
    await renderDetail();

    const milk = await screen.findByRole("checkbox", { name: "Milk" }, { timeout: 5000 });
    await act(async () => {
      await fireEvent.press(milk);
    });

    await waitFor(() => expect(alert).toHaveBeenCalledWith("Error", "Product not found in this list."), { timeout: 5000 });
    expect(screen.getByRole("checkbox", { name: "Milk" }).props.accessibilityState).toMatchObject({
      checked: false,
    });
    alert.mockRestore();
  });
});
