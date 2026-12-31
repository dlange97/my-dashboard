/**
 * K6: DELETE moves an item to the trash; the snackbar "Undo" calls
 * POST …/{id}/restore. The notes trash screen lists `?trash=1` and restores.
 */
import React from "react";
import { Alert } from "react-native";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { NavigationContainer } from "@react-navigation/native";
import TodosScreen from "../screens/TodosScreen";
import NotesTrashScreen from "../screens/NotesTrashScreen";
import { SnackbarProvider } from "../components/ui/Snackbar";
import { ApiError } from "../api/errors";

// The first render of a screen pays the cold module-transform cost (slow on
// bind-mounted node_modules in CI containers).
jest.setTimeout(60000);

let mockPermissions: string[] = [];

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
    getTodos: jest.fn(),
    deleteTodo: jest.fn(),
    restoreItem: jest.fn(),
    getTrash: jest.fn(),
    getShareableUsers: jest.fn().mockResolvedValue([]),
  },
  setOnSessionExpired: jest.fn(),
  setOnInstanceInvalid: jest.fn(),
  refreshSession: jest.fn().mockResolvedValue(false),
  refreshSessionOutcome: jest.fn().mockResolvedValue('rejected'),
}));

import api from "../api/api";

const todo = {
  id: "7",
  text: "Buy milk",
  done: false,
  dueDate: null,
  ownerId: "u1",
  createdAt: "",
};

function renderWithSnackbar(ui: React.ReactElement) {
  return render(
    <SnackbarProvider>
      <NavigationContainer>{ui}</NavigationContainer>
    </SnackbarProvider>,
  );
}

describe("Undo after delete (K6)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPermissions = ["todos.view", "todos.manage"];
    (api.getTodos as jest.Mock).mockResolvedValue([todo]);
    (api.deleteTodo as jest.Mock).mockResolvedValue(null);
  });

  it("moves the task to the trash and restores it with Undo", async () => {
    (api.restoreItem as jest.Mock).mockResolvedValue(todo);
    await renderWithSnackbar(<TodosScreen />);
    await screen.findByText("Buy milk", {}, { timeout: 5000 });

    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Delete" }));
    });

    expect(api.deleteTodo).toHaveBeenCalledWith("7");
    expect(screen.queryByText("Buy milk")).toBeNull();
    expect(screen.getByText("Deleted “Buy milk”.")).toBeTruthy();

    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Undo" }));
    });

    expect(api.restoreItem).toHaveBeenCalledWith("todos", "7");
    expect(await screen.findByText("Buy milk", {}, { timeout: 5000 })).toBeTruthy();
  });

  it("shows an error snackbar when the item is no longer in the trash (404)", async () => {
    (api.restoreItem as jest.Mock).mockRejectedValue(
      new ApiError({ status: 404, message: "HTTP 404: Not Found" }),
    );
    await renderWithSnackbar(<TodosScreen />);
    await screen.findByText("Buy milk", {}, { timeout: 5000 });

    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Delete" }));
    });
    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Undo" }));
    });

    expect(await screen.findByText("Couldn't restore the task.", {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText("Buy milk")).toBeNull();
  });

  it("keeps the task and reports the problem+json detail when DELETE fails", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    (api.deleteTodo as jest.Mock).mockRejectedValue(
      new ApiError({ status: 404, message: "Todo not found." }),
    );
    await renderWithSnackbar(<TodosScreen />);
    await screen.findByText("Buy milk", {}, { timeout: 5000 });

    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Delete" }));
    });

    expect(alert).toHaveBeenCalledWith("Error", "Todo not found.");
    expect(screen.getByText("Buy milk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    alert.mockRestore();
  });
});

describe("NotesTrashScreen (K6)", () => {
  const trashed = {
    id: 4,
    title: "Old idea",
    content: "<p>x</p>",
    ownerId: "u1",
    createdAt: "2026-12-01T10:00:00+00:00",
    deletedAt: "2026-12-15T11:15:13+00:00",
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (api.getTrash as jest.Mock).mockResolvedValue({
      items: [trashed],
      pagination: { page: 1, perPage: 50, total: 1, totalPages: 1 },
    });
  });

  it("lists trashed notes and restores one", async () => {
    mockPermissions = ["notes.view", "notes.manage"];
    (api.restoreItem as jest.Mock).mockResolvedValue({ ...trashed, deletedAt: null });
    await renderWithSnackbar(<NotesTrashScreen />);

    await screen.findByText("Old idea", {}, { timeout: 5000 });
    expect(api.getTrash).toHaveBeenCalledWith("notes");

    await act(async () => {
      await fireEvent.press(screen.getByRole("button", { name: "Restore" }));
    });

    expect(api.restoreItem).toHaveBeenCalledWith("notes", 4);
    await waitFor(() => expect(screen.queryByText("Old idea")).toBeNull(), { timeout: 5000 });
    expect(screen.getByText("Restored “Old idea”.")).toBeTruthy();
  });

  it("is read-only without notes.manage", async () => {
    mockPermissions = ["notes.view"];
    await renderWithSnackbar(<NotesTrashScreen />);
    await screen.findByText("Old idea", {}, { timeout: 5000 });
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
  });

  it("shows the empty state", async () => {
    mockPermissions = ["notes.view", "notes.manage"];
    (api.getTrash as jest.Mock).mockResolvedValue({
      items: [],
      pagination: { page: 1, perPage: 50, total: 0, totalPages: 0 },
    });
    await renderWithSnackbar(<NotesTrashScreen />);
    expect(await screen.findByText("The trash is empty.", {}, { timeout: 5000 })).toBeTruthy();
  });
});
