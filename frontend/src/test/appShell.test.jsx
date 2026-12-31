import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router";
import App from "../App";
import { ThemeProvider } from "../theme/ThemeContext";
import { ToastProvider } from "../components/ui/Toast";
import { InboxProvider } from "../context/InboxContext";
import { QueryWrapper } from "./utils/queryClient";
import { hasPermission as checkPermission, hasAnyPermission as checkAny } from "../auth/permissions";
import { mockViewport } from "./mocks/matchMedia";
import { axe } from "./utils/axe";

const auth = vi.hoisted(() => ({ user: null, selectInstance: null, logout: null }));
const apiMock = vi.hoisted(() => ({
  getMyInstances: vi.fn(),
  getInboxNotifications: vi.fn(),
  updateMyLanguage: vi.fn(),
  me: vi.fn(),
}));

vi.mock("../api/api", () => ({
  default: apiMock,
  onConnectivityChange: () => () => {},
  onSessionExpired: () => () => {},
}));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));
vi.mock("../context/AuthContext", () => ({
  SESSION_NOTICE_EXPIRED: "expired",
  useAuth: () => ({
    user: auth.user,
    isReady: true,
    isAuthenticated: Boolean(auth.user),
    needsInstanceSelection: false,
    hasPermission: (p) => checkPermission(auth.user, p),
    hasAnyPermission: (list) => checkAny(auth.user, list),
    selectInstance: auth.selectInstance,
    logout: auth.logout,
  }),
}));

vi.mock("../pages/DashboardPage", () => ({ default: () => <h1>Dashboard page</h1> }));
vi.mock("../pages/TodoPage", () => ({ default: () => <h1>Tasks page</h1> }));
vi.mock("../pages/ShoppingPage", () => ({ default: () => <h1>Shopping page</h1> }));
vi.mock("../pages/UsersPage", () => ({ default: () => <h1>Users page</h1> }));
vi.mock("../pages/MapPage", () => ({ default: () => <h1>Map page</h1> }));

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

function renderApp(path, user) {
  auth.user = user;
  return render(
    <QueryWrapper>
    <ThemeProvider>
      {/* the same setting as BrowserRouter in main.jsx */}
      <MemoryRouter initialEntries={[path]} useTransitions={false}>
        <ToastProvider>
          <InboxProvider>
            <App />
            <LocationProbe />
          </InboxProvider>
        </ToastProvider>
      </MemoryRouter>
    </ThemeProvider>
    </QueryWrapper>,
  );
}

const baseUser = { id: "u1", email: "anna@example.com", firstName: "Anna", lastName: "Kowalska", instanceId: "i1" };

describe("AppShell layout route", () => {
  beforeEach(() => {
    localStorage.clear();
    mockViewport(1280);
    auth.selectInstance = vi.fn((id) => {
      auth.user = { ...auth.user, instanceId: id };
    });
    auth.logout = vi.fn();
    apiMock.getMyInstances.mockResolvedValue([{ id: "i1", name: "Rodzina", subdomain: "rodzina" }]);
    apiMock.getInboxNotifications.mockResolvedValue({ items: [], unreadCount: 3 });
  });
  afterEach(() => {
    delete window.matchMedia;
  });

  it("sends a user with only todos/shopping to /todos and shows only those modules", async () => {
    renderApp("/", { ...baseUser, permissions: ["todos.view", "shopping.view"] });
    expect(await screen.findByRole("heading", { name: "Tasks page" })).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/todos");

    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    const links = within(nav).getAllByRole("link").map((link) => link.textContent);
    expect(links).toEqual(["Tasks", "Shopping"]);
    expect(within(nav).queryByText("Administration")).toBeNull();
    expect(within(nav).getByRole("link", { name: "Tasks" })).toHaveAttribute("aria-current", "page");
  });

  it("shows a 403 inside the shell with a link to the first allowed module", async () => {
    renderApp("/users", { ...baseUser, permissions: ["todos.view"] });
    expect(await screen.findByRole("heading", { name: "No access" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to: Tasks" })).toHaveAttribute("href", "/todos");
  });

  it("renders the skip link first and the inbox count in the button name", async () => {
    const { container } = renderApp("/todos", { ...baseUser, permissions: ["todos.view"] });
    await screen.findByRole("heading", { name: "Tasks page" });
    const firstFocusable = container.querySelector("a, button");
    expect(firstFocusable).toHaveTextContent("Skip to content");
    expect(firstFocusable).toHaveAttribute("href", "#main");
    expect(await screen.findByRole("button", { name: "Notifications, 3 unread" })).toBeInTheDocument();
  });

  it("keeps the inbox button available on mid-size screens (641–820 px regression)", async () => {
    mockViewport(700);
    renderApp("/todos", { ...baseUser, permissions: ["todos.view"] });
    const button = await screen.findByRole("button", { name: "Notifications, 3 unread" });
    await userEvent.setup().click(button);
    expect(screen.getByRole("dialog", { name: "Notifications" })).toBeInTheDocument();
  });

  it("moves focus to the page heading, updates the title and keeps the shell mounted", async () => {
    const user = userEvent.setup();
    renderApp("/todos", { ...baseUser, permissions: ["todos.view", "shopping.view"] });
    await screen.findByRole("heading", { name: "Tasks page" });
    await waitFor(() => expect(document.title).toBe("Tasks · Rodzina · MyDashboard"));
    const sidebar = screen.getByRole("navigation", { name: "Main navigation" });

    await user.click(screen.getByRole("link", { name: "Shopping" }));
    const heading = await screen.findByRole("heading", { name: "Shopping page" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(document.title).toBe("Shopping · Rodzina · MyDashboard");
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBe(sidebar);
  });

  it("shows no instance switcher for a single instance", async () => {
    renderApp("/todos", { ...baseUser, permissions: ["todos.view"] });
    await screen.findByRole("navigation", { name: "Main navigation" });
    await waitFor(() => expect(apiMock.getMyInstances).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: /Switch instance/ })).toBeNull();
    expect(document.querySelector(".instance-switcher")).toBeNull();
  });

  it("switches instances without signing out", async () => {
    const user = userEvent.setup();
    apiMock.getMyInstances.mockResolvedValue([
      { id: "i1", name: "Rodzina", subdomain: "rodzina" },
      { id: "i2", name: "Praca", subdomain: "praca" },
    ]);
    renderApp("/todos", { ...baseUser, permissions: ["dashboard.view", "todos.view"] });
    const switcher = await screen.findByRole("button", { name: "Switch instance: Rodzina" });
    await user.click(switcher);
    const listbox = screen.getByRole("listbox");
    expect(within(listbox).getByRole("option", { name: /Rodzina/ })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowDown}{Enter}");

    expect(auth.selectInstance).toHaveBeenCalledWith("i2");
    expect(auth.logout).not.toHaveBeenCalled();
    expect(await screen.findByText("Switched to: Praca")).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
  });

  it("operates the account menu with arrow keys", async () => {
    const user = userEvent.setup();
    renderApp("/todos", { ...baseUser, permissions: ["todos.view"] });
    await user.click(await screen.findByRole("button", { name: "Account menu" }));
    const menu = screen.getByRole("menu");
    expect(within(menu).getByRole("menuitemradio", { name: "English" })).toBeInTheDocument();
    await user.keyboard("{End}");
    expect(within(menu).getByRole("menuitem", { name: "Sign out" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(auth.logout).toHaveBeenCalled();
  });

  it("redirects the legacy /calendar link", async () => {
    renderApp("/calendar", { ...baseUser, permissions: ["todos.view"] });
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/events/calendar"));
  });

  it("redirects the old /events/map link to /map keeping the focused event (F8)", async () => {
    renderApp("/events/map?event=5", { ...baseUser, permissions: ["events.view", "map.view"] });
    expect(await screen.findByRole("heading", { name: "Map page" })).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/map\?event=5$/);
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Map" })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: "Events" })).not.toHaveAttribute("aria-current");
  });

  it("shows Map as its own main menu item only with map.view (F8)", async () => {
    renderApp("/todos", { ...baseUser, permissions: ["todos.view", "events.view", "map.view"] });
    await screen.findByRole("heading", { name: "Tasks page" });
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["Tasks", "Events", "Map"]);
    expect(within(nav).getByRole("link", { name: "Map" })).toHaveAttribute("href", "/map");
    expect(within(nav).getByRole("link", { name: "Events" })).toHaveAttribute("href", "/events");
  });

  it("hides Map without map.view and Events without events.view (F8)", async () => {
    renderApp("/todos", { ...baseUser, permissions: ["todos.view", "events.view"] });
    await screen.findByRole("heading", { name: "Tasks page" });
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).queryByRole("link", { name: "Map" })).toBeNull();
    expect(within(nav).getByRole("link", { name: "Events" })).toBeInTheDocument();
  });

  it("opens /map for a user with map.view only and lays it out full-bleed", async () => {
    const { container } = renderApp("/", { ...baseUser, permissions: ["map.view"] });
    expect(await screen.findByRole("heading", { name: "Map page" })).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/map$/);
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual(["Map"]);
    expect(container.querySelector(".app-shell")).toHaveClass("app-shell--full-bleed");
  });

  it("keeps the regular padded layout on other pages", async () => {
    const { container } = renderApp("/todos", { ...baseUser, permissions: ["todos.view"] });
    await screen.findByRole("heading", { name: "Tasks page" });
    expect(container.querySelector(".app-shell")).not.toHaveClass("app-shell--full-bleed");
  });

  it("shows a 403 on /map without map.view", async () => {
    renderApp("/map", { ...baseUser, permissions: ["todos.view"] });
    expect(await screen.findByRole("heading", { name: "No access" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Map page" })).toBeNull();
  });

  it("shows a bare 404 with a sign-in link to signed-out users on unknown paths", () => {
    renderApp("/nope", null);
    expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to sign in" })).toHaveAttribute("href", "/login");
    expect(screen.queryByRole("navigation", { name: "Main navigation" })).toBeNull();
  });

  it.each([
    ["desktop", 1280],
    ["phone", 375],
  ])("has no axe violations on %s (shell with navigation and inbox)", async (_label, width) => {
    mockViewport(width);
    const { container } = renderApp("/todos", { ...baseUser, permissions: ["todos.view", "shopping.view", "users.view"] });
    await screen.findByRole("heading", { name: "Tasks page" });
    expect(await axe(container)).toHaveNoViolations();
  });
});
