import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import DashboardPage from "../pages/DashboardPage";
import { ToastProvider } from "../components/ui";
import { QueryWrapper } from "./utils/queryClient";
import { ApiError } from "../api/api";

const api = vi.hoisted(() => ({
  me: vi.fn(),
  updateMyDashboardLayout: vi.fn(),
  getMyInstances: vi.fn(),
  getTodos: vi.fn(),
  toggleTodo: vi.fn(),
  getLists: vi.fn(),
  getNotes: vi.fn(),
  getEvents: vi.fn(),
}));
const auth = vi.hoisted(() => ({ permissions: null, layout: null, takeFreshProfile: undefined }));

vi.mock("../api/api", async (importOriginal) => ({
  ...(await importOriginal()),
  default: api,
}));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: 7, firstName: "Anna", instanceId: 1, dashboardLayout: auth.layout },
    takeFreshProfile: auth.takeFreshProfile,
    hasPermission: (p) => auth.permissions === null || auth.permissions.includes(p),
  }),
}));
// The real calendar is heavy (react-big-calendar) and covered elsewhere.
vi.mock("../components/events/EventCalendar", () => ({
  default: () => <p>calendar grid</p>,
}));

function renderPage() {
  return render(
    <MemoryRouter>
      <ToastProvider>
        <DashboardPage />
      </ToastProvider>
    </MemoryRouter>,
    { wrapper: QueryWrapper },
  );
}

function tileHeadings() {
  return screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
}

describe("DashboardPage", () => {
  beforeEach(() => {
    localStorage.clear();
    auth.permissions = null;
    auth.layout = null;
    auth.takeFreshProfile = undefined;
    api.me.mockResolvedValue({ user: { dashboardLayout: null } });
    api.updateMyDashboardLayout.mockResolvedValue({});
    api.getMyInstances.mockResolvedValue([{ id: 1, name: "Family" }]);
    api.getTodos.mockResolvedValue([{ id: 1, text: "Pay rent", done: false }]);
    api.getLists.mockResolvedValue([{ id: 3, name: "Groceries", products: [] }]);
    api.getNotes.mockResolvedValue([]);
    api.getEvents.mockResolvedValue([]);
  });

  afterEach(() => vi.clearAllMocks());

  it("takes the layout from the profile read at page load, and asks the server on the next visit", async () => {
    auth.permissions = ["todos.view", "shopping.view"];
    auth.layout = { order: ["shopping", "todos"], scales: {}, hidden: [] };
    let fresh = true;
    auth.takeFreshProfile = () => {
      const was = fresh;
      fresh = false;
      return was;
    };
    const view = renderPage();
    expect(await screen.findByText("Pay rent")).toBeInTheDocument();
    expect(tileHeadings()).toEqual(["Shopping", "Tasks"]);
    expect(api.me).not.toHaveBeenCalled();
    expect(api.updateMyDashboardLayout).not.toHaveBeenCalled();
    view.unmount();

    api.me.mockResolvedValue({ user: { dashboardLayout: { order: ["todos", "shopping"], scales: {}, hidden: [] } } });
    renderPage();
    await waitFor(() => expect(tileHeadings()).toEqual(["Tasks", "Shopping"]));
    expect(api.me).toHaveBeenCalledTimes(1);
  });

  it("greets the user and shows one tile per allowed module", async () => {
    auth.permissions = ["todos.view", "shopping.view"];
    renderPage();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Anna/);
    expect(await screen.findByText("Pay rent")).toBeInTheDocument();
    expect(tileHeadings()).toEqual(["Tasks", "Shopping"]);
  });

  it("shows an error with retry in a failing tile while the others keep working", async () => {
    const user = userEvent.setup();
    api.getLists.mockRejectedValueOnce(new ApiError({ status: 500, message: "boom" }));
    renderPage();

    const shopping = screen.getByRole("region", { name: "Shopping" });
    expect(await within(shopping).findByText("Couldn't load shopping lists.")).toBeInTheDocument();
    expect(await screen.findByText("Pay rent")).toBeInTheDocument();

    await user.click(within(shopping).getByRole("button", { name: "Try again" }));
    expect(await within(shopping).findByRole("link", { name: "Groceries" })).toBeInTheDocument();
  });

  it("reorders tiles with buttons, announces the position and saves the layout", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Pay rent");

    await user.click(screen.getByRole("button", { name: "Customize layout" }));
    await user.click(screen.getByRole("button", { name: "Move Tasks down" }));

    expect(tileHeadings().slice(0, 2)).toEqual(["Shopping", "Tasks"]);
    expect(screen.getByText("Tasks: position 2 of 6")).toBeInTheDocument();
    await waitFor(() =>
      expect(api.updateMyDashboardLayout).toHaveBeenCalledWith(
        expect.objectContaining({ order: ["shopping", "todos", "checklists", "notes", "events", "calendar"] }),
      ),
    );
  });

  it("reads and saves hidden tiles through the API layout (no localStorage)", async () => {
    const user = userEvent.setup();
    api.me.mockResolvedValue({ user: { dashboardLayout: { order: [], scales: {}, hidden: ["notes"] } } });
    renderPage();
    await screen.findByText("Pay rent");
    await waitFor(() => expect(tileHeadings()).not.toContain("Notes"));

    await user.click(screen.getByRole("button", { name: "Customize layout" }));
    await user.click(screen.getByRole("button", { name: "Hide Tasks" }));
    await waitFor(() =>
      expect(api.updateMyDashboardLayout).toHaveBeenCalledWith(
        expect.objectContaining({ hidden: expect.arrayContaining(["notes", "todos"]) }),
      ),
    );
    expect(Object.keys(localStorage).filter((key) => key.includes("dashboard_hidden"))).toEqual([]);
  });

  it("migrates tiles hidden in localStorage to the server once", async () => {
    localStorage.setItem("mydashboard_dashboard_hidden:7:1", JSON.stringify(["todos"]));
    api.me.mockResolvedValue({ user: { dashboardLayout: { order: [], scales: {} } } });
    renderPage();
    await waitFor(() =>
      expect(api.updateMyDashboardLayout).toHaveBeenCalledWith(expect.objectContaining({ hidden: ["todos"] })),
    );
    await waitFor(() => expect(localStorage.getItem("mydashboard_dashboard_hidden:7:1")).toBeNull());
    expect(tileHeadings()).not.toContain("Tasks");
  });

  it("does not let stale localStorage override hidden tiles already on the server", async () => {
    localStorage.setItem("mydashboard_dashboard_hidden:7:1", JSON.stringify(["todos"]));
    api.me.mockResolvedValue({ user: { dashboardLayout: { order: [], scales: {}, hidden: ["notes"] } } });
    renderPage();
    await screen.findByText("Pay rent");
    await waitFor(() => expect(localStorage.getItem("mydashboard_dashboard_hidden:7:1")).toBeNull());
    expect(tileHeadings()).toContain("Tasks");
    expect(api.updateMyDashboardLayout).not.toHaveBeenCalled();
  });

  it("restores the default layout at once and offers Undo", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Pay rent");

    await user.click(screen.getByRole("button", { name: "Customize layout" }));
    await user.click(screen.getByRole("button", { name: "Hide Tasks" }));
    expect(tileHeadings()).not.toContain("Tasks");

    await user.click(screen.getByRole("button", { name: "Restore default" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(tileHeadings()).toContain("Tasks");

    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(tileHeadings()).not.toContain("Tasks");
    expect(screen.getByRole("button", { name: "Show Tasks" })).toBeInTheDocument();
  });

  it("completes a task from the tile with Undo", async () => {
    const user = userEvent.setup();
    auth.permissions = ["todos.view", "todos.manage"];
    api.toggleTodo
      .mockResolvedValueOnce({ id: 1, text: "Pay rent", done: true })
      .mockResolvedValueOnce({ id: 1, text: "Pay rent", done: false });
    renderPage();

    await user.click(await screen.findByRole("checkbox", { name: "Pay rent" }));
    expect(screen.queryByText("Pay rent", { selector: ".dash-list__text" })).not.toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("checkbox", { name: "Pay rent" })).not.toBeChecked();
    expect(api.toggleTodo).toHaveBeenCalledTimes(2);
  });

  it("shows the no-access empty state when no module is allowed", () => {
    auth.permissions = [];
    renderPage();
    expect(screen.getByRole("heading", { name: "No access to modules" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Customize layout" })).not.toBeInTheDocument();
  });
});
