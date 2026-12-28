// A task with an attached shopping list / checklist, opened in place. Checklists run on the real sync stack with the
// FakeServer of sync-core; the REST calls of tasks and shopping lists are stubbed.
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { FakeServer } from "../../../packages/sync-core/src/test/fakes";
import api, { ApiError } from "../api/api";
import { ChecklistsProvider } from "../checklists/ChecklistsContext";
import { createChecklistSync } from "../offline/webSync";
import { offlineData } from "../offline/offlineData";
import TodoList from "../components/todolist/TodoList";
import { ToastProvider } from "../components/ui";
import { markSignedIn } from "./utils/offlineTrust";
import { QueryWrapper } from "./utils/queryClient";
import { axe } from "./utils/axe";

vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

const auth = vi.hoisted(() => ({ permissions: [] }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", instanceId: "inst-1", firstName: "Anna" }, hasPermission: (p) => auth.permissions.includes(p) }),
}));

const ALL = ["todos.view", "todos.manage", "shopping.view", "shopping.manage", "checklists.view", "checklists.manage"];
let server;
let todo;
let lists;

const task = (extra = {}) => ({
  id: 1,
  text: "Party",
  done: false,
  ownerId: "u1",
  sharedWithUserIds: [],
  shoppingListId: null,
  hasShoppingList: false,
  checklistRunId: null,
  hasChecklistRun: false,
  ...extra,
});
const groceries = (extra = {}) => ({
  id: 5,
  name: "Groceries",
  status: "active",
  ownerId: "u1",
  sharedWithUserIds: [],
  products: [{ id: 50, name: "Cake", qty: 1, weight: "szt", bought: false }],
  ...extra,
});

function renderTasks() {
  const factory = (options) => createChecklistSync({ ...options, transport: server });
  return render(
    <QueryWrapper>
      <ToastProvider>
        <MemoryRouter>
          <ChecklistsProvider factory={factory}>
            <TodoList />
          </ChecklistsProvider>
        </MemoryRouter>
      </ToastProvider>
    </QueryWrapper>,
  );
}

const open = async (user) => user.click(await screen.findByRole("button", { name: /^Party/ }));
const sent = (type) => server.pushes.flatMap((p) => p.request.ops).filter((op) => op.type === type);

beforeEach(() => {
  vi.restoreAllMocks();
  auth.permissions = ALL;
  localStorage.clear();
  sessionStorage.clear();
  markSignedIn("u1");
  server = new FakeServer();
  todo = task();
  lists = [groceries()];
  vi.spyOn(api, "getTodos").mockImplementation(async () => [{ ...todo }]);
  vi.spyOn(api, "getLists").mockImplementation(async () => lists.map((list) => ({ ...list })));
  vi.spyOn(api, "toggleTodo").mockResolvedValue({});
  vi.spyOn(api, "attachTodoShoppingList").mockImplementation(async (_, id) => (todo = { ...todo, shoppingListId: id, hasShoppingList: true }));
  vi.spyOn(api, "detachTodoShoppingList").mockImplementation(async () => (todo = { ...todo, shoppingListId: null, hasShoppingList: false }));
  vi.spyOn(api, "attachTodoChecklistRun").mockImplementation(async (_, id) => {
    // the real server builds the items of a run itself and puts them in the feed; the fake keeps only the run
    server.serverEdit("inst-1", id, { templateId: "t1", title: "Party", status: "in_progress", startedByUserId: "u1", deletedAt: null }, "run", "t1");
    server.serverEdit("inst-1", "ri1", { runId: id, text: "Balloons", required: true, position: "a", state: "unchecked", adHoc: false }, "run_item", "t1");
    return (todo = { ...todo, checklistRunId: id, hasChecklistRun: true });
  });
});

afterEach(async () => {
  await offlineData().onLogout().catch(() => {});
});

describe("task attachments", () => {
  it("the title opens the task and does not tick it", async () => {
    const user = userEvent.setup();
    renderTasks();
    await open(user);
    expect(screen.getByRole("button", { name: /^Party/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("checkbox", { name: "Party" })).not.toBeChecked();
    expect(api.toggleTodo).not.toHaveBeenCalled();
    await open(user);
    expect(screen.queryByRole("group", { name: /Attached to/ })).not.toBeInTheDocument();
  });

  it("attaches an existing list, ticks a product and detaches", async () => {
    const bought = vi.spyOn(api, "setProductBought").mockResolvedValue({ id: 50, name: "Cake", qty: 1, weight: "szt", bought: true });
    const user = userEvent.setup();
    const { container } = renderTasks();
    await open(user);
    await user.click(await screen.findByRole("button", { name: /Add a shopping list/ }));
    await user.selectOptions(await screen.findByRole("combobox", { name: "Existing shopping list" }), "5");
    await user.click(screen.getByRole("button", { name: "Attach" }));

    await user.click(await screen.findByRole("checkbox", { name: /Cake/ }));
    expect(bought).toHaveBeenCalledWith(5, 50, true);
    expect(await screen.findByText("1 of 1 bought")).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();

    await user.click(screen.getByRole("button", { name: "Detach the shopping list" }));
    expect(await screen.findByRole("button", { name: /Add a shopping list/ })).toBeInTheDocument();
  });

  it("creates a list named after the task and fills it", async () => {
    lists = [];
    vi.spyOn(api, "createList").mockImplementation(async ({ name }) => {
      const created = groceries({ id: 9, name, products: [] });
      lists = [created];
      return created;
    });
    const add = vi.spyOn(api, "addProduct").mockImplementation(async (_, product) => ({ id: 91, ...product }));
    const user = userEvent.setup();
    renderTasks();
    await open(user);
    await user.click(await screen.findByRole("button", { name: /Add a shopping list/ }));
    expect(screen.getByRole("textbox", { name: "New shopping list" })).toHaveValue("Party");
    await user.click(screen.getByRole("button", { name: "Create and attach" }));

    await user.type(await screen.findByRole("textbox", { name: "Add product" }), "Candles{Enter}");
    expect(add).toHaveBeenCalledWith(9, expect.objectContaining({ name: "Candles", qty: 1 }));
    expect(await screen.findByRole("checkbox", { name: /Candles/ })).toBeInTheDocument();
  });

  it("a list the user cannot see shows nothing of it and cannot be detached by a collaborator", async () => {
    todo = task({ ownerId: "u2", sharedWithUserIds: ["u1"], hasShoppingList: true });
    const user = userEvent.setup();
    renderTasks();
    await open(user);
    expect(await screen.findByText(/you can't see it/)).toBeInTheDocument();
    expect(screen.queryByText("Cake")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Detach/ })).not.toBeInTheDocument();
  });

  const directory = () =>
    vi.spyOn(api, "getShareableUsers").mockResolvedValue({
      items: [
        { id: "u2", firstName: "Ola", lastName: "Nowak" },
        { id: "u3", email: "jan@example.com" },
      ],
    });
  const shareButton = () => screen.findByRole("button", { name: "Share it with them" });
  const confirmShare = async (user) => user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Share" }));

  it("sharing names the recipients and what they get, and sends nothing before the confirmation", async () => {
    todo = task({ sharedWithUserIds: ["u2"], shoppingListId: 5, hasShoppingList: true });
    directory();
    const share = vi.spyOn(api, "shareList").mockImplementation(async () => (lists = [groceries({ sharedWithUserIds: ["u2"] })])[0]);
    const user = userEvent.setup();
    renderTasks();
    await open(user);
    await user.click(await shareButton());
    const dialog = await screen.findByRole("dialog", { name: "Share with these people?" });
    expect(dialog).toHaveTextContent("Ola Nowak will get the whole shopping list “Groceries”");
    expect(dialog).toHaveTextContent("keep access after you detach it");
    expect(share).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(share).not.toHaveBeenCalled();

    await user.click(await shareButton());
    await confirmShare(user);
    await waitFor(() => expect(share).toHaveBeenCalledWith(5, "u2"));
    expect((await screen.findAllByText("Shared with: Ola Nowak.")).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Share it with them" })).not.toBeInTheDocument());
  });

  it("one failed recipient does not stop the others, and the message says who is who", async () => {
    todo = task({ sharedWithUserIds: ["u2", "u3"], shoppingListId: 5, hasShoppingList: true });
    directory();
    const share = vi.spyOn(api, "shareList").mockImplementation(async (_, userId) => {
      if (userId === "u2") throw new ApiError({ status: 422, message: "x" });
      return (lists = [groceries({ sharedWithUserIds: ["u3"] })])[0];
    });
    const user = userEvent.setup();
    renderTasks();
    await open(user);
    await user.click(await shareButton());
    await confirmShare(user);
    expect((await screen.findAllByText("Shared with: jan@example.com. Not shared with: Ola Nowak.")).length).toBeGreaterThan(0);
    expect(share.mock.calls.map((call) => call[1])).toEqual(["u2", "u3"]);
  });

  it("when the names cannot be checked nothing is shared", async () => {
    todo = task({ sharedWithUserIds: ["u2"], shoppingListId: 5, hasShoppingList: true });
    vi.spyOn(api, "getShareableUsers").mockRejectedValue(new ApiError({ status: 503, message: "x" }));
    const share = vi.spyOn(api, "shareList");
    const user = userEvent.setup();
    renderTasks();
    await open(user);
    await user.click(await shareButton());
    expect((await screen.findAllByText(/Nothing was shared/)).length).toBeGreaterThan(0);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(share).not.toHaveBeenCalled();
  });

  it("sharing a checklist says that all its runs are included", async () => {
    todo = task({ sharedWithUserIds: ["u2"], checklistRunId: "r1", hasChecklistRun: true });
    server.serverEdit("inst-1", "t1", { title: "Trip", ownerUserId: "u1", sharedWithUserIds: [], deletedAt: null, version: 1 }, "template", "t1");
    server.serverEdit("inst-1", "r1", { templateId: "t1", title: "Trip: May", status: "in_progress", startedByUserId: "u1", deletedAt: null }, "run", "t1");
    directory();
    const share = vi.spyOn(api, "shareChecklistTemplate").mockResolvedValue({});
    const user = userEvent.setup();
    renderTasks();
    await open(user);
    await user.click(await shareButton());
    expect(await screen.findByRole("dialog")).toHaveTextContent("Ola Nowak will get the whole list “Trip” and all its runs, past and future");
    expect(share).not.toHaveBeenCalled();
    await confirmShare(user);
    await waitFor(() => expect(share).toHaveBeenCalledWith("t1", "u2", "inst-1"));
  });

  it("creates a checklist, starts it, attaches it once the server has it, and ticks an item", async () => {
    const user = userEvent.setup();
    renderTasks();
    await open(user);
    await user.click(await screen.findByRole("button", { name: /Add a checklist/ }));
    await user.type(await screen.findByRole("textbox", { name: "Items, one per line" }), "Balloons{Enter}Music");
    await user.click(screen.getByRole("button", { name: "Create and attach" }));

    await waitFor(() => expect(api.attachTodoChecklistRun).toHaveBeenCalledTimes(1));
    expect(sent("template.create")).toHaveLength(1);
    expect(sent("run.start")[0].entityId).toBe(api.attachTodoChecklistRun.mock.calls[0][1]);
    const panel = await screen.findByRole("group", { name: /Attached to/ });
    await user.click(await within(panel).findByRole("checkbox", { name: "Balloons" }));
    await waitFor(() => expect(within(panel).getByRole("checkbox", { name: "Balloons" })).toBeChecked());
    await waitFor(() => expect(sent("run_item.set_state")).toHaveLength(1), { timeout: 4000 });
  });

  it("without checklists.manage a list cannot be created or started", async () => {
    auth.permissions = ["todos.view", "todos.manage", "checklists.view"];
    const user = userEvent.setup();
    renderTasks();
    await open(user);
    await user.click(await screen.findByRole("button", { name: /Add a checklist/ }));
    expect(screen.getByText("There is no checklist to attach.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /shopping list/ })).not.toBeInTheDocument();
  });

  it("a refused attachment says so and keeps the chooser", async () => {
    api.attachTodoShoppingList.mockRejectedValue(new ApiError({ status: 500, message: "x" }));
    const user = userEvent.setup();
    renderTasks();
    await open(user);
    await user.click(await screen.findByRole("button", { name: /Add a shopping list/ }));
    await user.selectOptions(await screen.findByRole("combobox", { name: "Existing shopping list" }), "5");
    await user.click(screen.getByRole("button", { name: "Attach" }));
    expect((await screen.findAllByText(/Couldn't change what is attached|x/)).length).toBeGreaterThan(0);
    expect(screen.getByRole("combobox", { name: "Existing shopping list" })).toBeInTheDocument();
  });
});
