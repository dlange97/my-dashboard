import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import TodoList from "../components/todolist/TodoList";
import { ToastProvider } from "../components/ui";
import { QueryWrapper } from "./utils/queryClient";

import { ApiError } from "../api/api";

const ME = "user-me";
const TODOS = [
  { id: 1, text: "Buy milk", done: false, ownerId: ME, sharedWithUserIds: [] },
  { id: 2, text: "Call doctor", done: false, ownerId: "user-other", sharedWithUserIds: [ME] },
  { id: 3, text: "Old chore", done: true, ownerId: ME, sharedWithUserIds: [] },
];
const USERS = [{ id: "user-alice", firstName: "Alice", lastName: "Smith", email: "alice@example.com" }];

const { apiMock, authMock } = vi.hoisted(() => ({
  apiMock: {
    getTodos: vi.fn(),
    createTodo: vi.fn(),
    toggleTodo: vi.fn(),
    updateTodo: vi.fn(),
    deleteTodo: vi.fn(),
    shareTodo: vi.fn(),
    getShareableUsers: vi.fn(),
    getTrash: vi.fn(),
    restoreItem: vi.fn(),
  },
  authMock: { permissions: ["todos.view", "todos.manage"] },
}));

vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: ME, instanceId: 1 },
    hasPermission: (p) => authMock.permissions.includes(p),
  }),
}));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

function renderList() {
  return render(
    <QueryWrapper>
    <ToastProvider>
      <TodoList />
    </ToastProvider>
    </QueryWrapper>,
  );
}

async function openMenu(user, name) {
  await user.click(await screen.findByRole("button", { name: `Actions for “${name}”` }));
}

beforeEach(() => {
  vi.clearAllMocks();
  authMock.permissions = ["todos.view", "todos.manage"];
  apiMock.getTodos.mockResolvedValue(TODOS.map((todo) => ({ ...todo })));
  apiMock.getShareableUsers.mockResolvedValue(USERS);
  apiMock.deleteTodo.mockResolvedValue(null);
});

describe("TodoList", () => {
  it("lists open tasks and switches to the done filter", async () => {
    const user = userEvent.setup();
    renderList();
    expect(await screen.findByRole("checkbox", { name: "Buy milk" })).not.toBeChecked();
    expect(screen.queryByText("Old chore")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Done/ }));
    expect(screen.getByRole("checkbox", { name: "Old chore" })).toBeChecked();
  });

  it("adds a task with Enter and keeps focus in the field", async () => {
    const user = userEvent.setup();
    const created = { id: 9, text: "Water plants", done: false, ownerId: ME };
    apiMock.createTodo.mockResolvedValue(created);
    // after a create the list is refetched from the server
    apiMock.getTodos.mockResolvedValueOnce(TODOS.map((todo) => ({ ...todo }))).mockResolvedValue([...TODOS, created]);
    renderList();
    const input = await screen.findByLabelText("What needs doing?");

    await user.type(input, "Water plants{Enter}");

    expect(await screen.findByRole("checkbox", { name: "Water plants" })).toBeInTheDocument();
    expect(apiMock.createTodo).toHaveBeenCalledWith({ text: "Water plants", dueDate: null });
    expect(input).toHaveValue("");
    expect(input).toHaveFocus();
  });

  it("completes a task and Undo restores it", async () => {
    const user = userEvent.setup();
    apiMock.toggleTodo
      .mockResolvedValueOnce({ ...TODOS[0], done: true })
      .mockResolvedValueOnce({ ...TODOS[0], done: false });
    renderList();

    await user.click(await screen.findByRole("checkbox", { name: "Buy milk" }));
    expect(screen.queryByRole("checkbox", { name: "Buy milk" })).not.toBeInTheDocument();
    expect(screen.getByText("Marked as done.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("checkbox", { name: "Buy milk" })).not.toBeChecked();
    expect(apiMock.toggleTodo).toHaveBeenCalledTimes(2);
  });

  it("deletes to the K6 trash at once and Undo restores through the API", async () => {
    const user = userEvent.setup();
    apiMock.restoreItem.mockResolvedValue({});
    renderList();
    await openMenu(user, "Buy milk");
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));

    await waitFor(() => expect(apiMock.deleteTodo).toHaveBeenCalledWith(1));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(apiMock.restoreItem).toHaveBeenCalledWith("/dashboard/todos", 1);
    expect(await screen.findByRole("checkbox", { name: "Buy milk" })).toBeInTheDocument();
  });

  it("reports when the task cannot be restored", async () => {
    const user = userEvent.setup();
    apiMock.restoreItem.mockRejectedValue(new ApiError({ status: 404, message: "Not found" }));
    renderList();
    await openMenu(user, "Buy milk");
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    await user.click(await screen.findByRole("button", { name: "Undo" }));

    expect(await screen.findByText("Couldn't restore the task.")).toBeInTheDocument();
  });

  it("shows share only for my tasks and shares through the dialog", async () => {
    const user = userEvent.setup();
    apiMock.shareTodo.mockResolvedValue({});
    renderList();
    await openMenu(user, "Call doctor");
    expect(screen.queryByRole("menuitem", { name: "Share task" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");

    await openMenu(user, "Buy milk");
    await user.click(screen.getByRole("menuitem", { name: "Share task" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(await within(dialog).findByText("Alice Smith"));
    await user.click(within(dialog).getByRole("button", { name: /^share$/i }));

    await waitFor(() => expect(apiMock.shareTodo).toHaveBeenCalledWith(1, "user-alice"));
  });

  it("is read-only without todos.manage", async () => {
    authMock.permissions = ["todos.view"];
    renderList();
    expect(await screen.findByRole("checkbox", { name: "Buy milk" })).toBeDisabled();
    expect(screen.queryByLabelText("What needs doing?")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add task" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Actions for/ })).not.toBeInTheDocument();
  });
});
