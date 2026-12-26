import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import TodoList from "../components/todolist/TodoList";
import { ToastProvider } from "../components/ui";
import { invalidateForChange } from "../live/invalidate";
import { QueryWrapper, createTestQueryClient } from "./utils/queryClient";

/**
 * L0: a background refresh (here: what a future push will trigger) keeps the
 * task list on screen and never resets the edit dialog the user is typing in.
 */
const ME = "user-me";
const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    getTodos: vi.fn(),
    updateTodo: vi.fn(),
    toggleTodo: vi.fn(),
    createTodo: vi.fn(),
    deleteTodo: vi.fn(),
    shareTodo: vi.fn(),
    getShareableUsers: vi.fn(),
  },
}));
vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: ME, instanceId: 1 }, hasPermission: () => true }),
}));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

const todo = (text, extra = {}) => ({ id: 1, text, done: false, dueDate: null, ownerId: ME, sharedWithUserIds: [], ...extra });

function deferred() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function renderList(client) {
  return render(
    <QueryWrapper client={client}>
      <ToastProvider>
        <TodoList />
      </ToastProvider>
    </QueryWrapper>,
  );
}

async function openEdit(user, name) {
  await user.click(await screen.findByRole("button", { name: `Actions for “${name}”` }));
  await user.click(screen.getByRole("menuitem", { name: "Edit" }));
  return screen.findByRole("dialog", { name: "Edit task" });
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.getShareableUsers.mockResolvedValue([]);
});

describe("Tasks: invisible background refresh (L0)", () => {
  it("keeps the list (no skeleton) while refetching and updates the row in place", async () => {
    const client = createTestQueryClient();
    apiMock.getTodos.mockResolvedValueOnce([todo("Buy milk")]);
    const { container } = renderList(client);
    const row = await screen.findByRole("checkbox", { name: "Buy milk" });

    const next = deferred();
    apiMock.getTodos.mockReturnValueOnce(next.promise);
    // what a push "todo 1 changed" will do; the refetch stays pending for now
    let done;
    act(() => {
      done = invalidateForChange(client, { entityType: "todo", id: 1, instanceId: 1 }, 1);
    });

    // refetch in flight: the content stays, no loading UI
    await waitFor(() => expect(apiMock.getTodos).toHaveBeenCalledTimes(2));
    expect(container.querySelector(".skeleton-frame")).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Buy milk" })).toBe(row);

    await act(async () => {
      next.resolve([todo("Buy oat milk")]);
      await done;
    });
    const updated = await screen.findByRole("checkbox", { name: "Buy oat milk" });
    expect(container.querySelector(".skeleton-frame")).toBeNull();
    // same item, same DOM node (stable key, updated in place)
    expect(updated).toBe(row);
  });

  it("does not reset a dirty edit dialog and offers to load the other version", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    apiMock.getTodos.mockResolvedValueOnce([todo("Buy milk")]);
    renderList(client);
    const dialog = await openEdit(user, "Buy milk");

    const input = within(dialog).getByRole("textbox", { name: "What needs doing?" });
    await user.clear(input);
    await user.type(input, "Buy milk and bread");

    apiMock.getTodos.mockResolvedValueOnce([todo("Buy cheese")]);
    await act(() => client.invalidateQueries({ queryKey: ["todos"] }));

    expect(await screen.findByText(/Changed elsewhere/)).toBeInTheDocument();
    expect(input).toHaveValue("Buy milk and bread");
    expect(input).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Load their version" }));
    expect(input).toHaveValue("Buy cheese");
    expect(screen.queryByText(/Changed elsewhere/)).not.toBeInTheDocument();
  });

  it("an untouched edit dialog follows the server version without a notice", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    apiMock.getTodos.mockResolvedValueOnce([todo("Buy milk")]);
    renderList(client);
    const dialog = await openEdit(user, "Buy milk");

    apiMock.getTodos.mockResolvedValueOnce([todo("Buy cheese")]);
    await act(() => client.invalidateQueries({ queryKey: ["todos"] }));

    await waitFor(() => expect(within(dialog).getByRole("textbox", { name: "What needs doing?" })).toHaveValue("Buy cheese"));
    expect(screen.queryByText(/Changed elsewhere/)).not.toBeInTheDocument();
  });

  it("saving our own edit does not show the notice", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    apiMock.getTodos.mockResolvedValue([todo("Buy milk")]);
    apiMock.updateTodo.mockImplementation(async (_id, payload) => {
      apiMock.getTodos.mockResolvedValue([todo(payload.text)]);
      return todo(payload.text);
    });
    renderList(client);
    const dialog = await openEdit(user, "Buy milk");
    const input = within(dialog).getByRole("textbox", { name: "What needs doing?" });
    await user.clear(input);
    await user.type(input, "Buy bread");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit task" })).not.toBeInTheDocument());
    expect(screen.queryByText(/Changed elsewhere/)).not.toBeInTheDocument();
    expect(await screen.findByRole("checkbox", { name: "Buy bread" })).toBeInTheDocument();
  });

  it("a task deleted elsewhere keeps the dialog open with the draft and blocks saving", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    apiMock.getTodos.mockResolvedValueOnce([todo("Buy milk")]);
    renderList(client);
    const dialog = await openEdit(user, "Buy milk");
    const input = within(dialog).getByRole("textbox", { name: "What needs doing?" });
    await user.type(input, "!");

    apiMock.getTodos.mockResolvedValueOnce([]);
    await act(() => client.invalidateQueries({ queryKey: ["todos"] }));

    expect(await screen.findByText(/deleted elsewhere/)).toBeInTheDocument();
    expect(input).toHaveValue("Buy milk!");
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(apiMock.updateTodo).not.toHaveBeenCalled();
  });
});
