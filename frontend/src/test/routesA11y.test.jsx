import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ToastProvider } from "../components/ui";
import { QueryWrapper } from "./utils/queryClient";
import { axeComponent } from "./utils/axe";
import { mockViewport } from "./mocks/matchMedia";
import DashboardPage from "../pages/DashboardPage";
import TodoPage from "../pages/TodoPage";
import ShoppingPage from "../pages/ShoppingPage";
import EventsPage from "../pages/EventsPage";
import CalendarPage from "../pages/CalendarPage";
import MapPage from "../pages/MapPage";
import SettingsPage from "../pages/SettingsPage";
import UsersPage from "../pages/UsersPage";
import WishSearchPage from "../pages/WishSearchPage";
import NotesPage from "../pages/NotesPage";

/**
 * F2 step 15: axe on every main route, in the light and the dark theme.
 * (Contrast is covered by tokens.test.js — jsdom has no layout. The Leaflet map itself is mocked here.)
 */
const DATA = {
  getTodos: [{ id: 1, text: "Buy milk", done: false, ownerId: "me" }],
  getLists: [{ id: 10, name: "Groceries", status: "active", ownerId: "me", products: [{ id: 1, name: "Bread", qty: 1, weight: "szt", category: "bakery", bought: false }] }],
  getNotes: [{ id: 3, title: "Ideas", content: "<p>Hello</p>", color: null, ownerId: "me", updatedAt: "2030-01-01T10:00:00" }],
  getEvents: [{ id: 5, title: "Picnic", startAt: "2030-06-10T10:00:00", endAt: null, location: null, ownerId: "me" }],
  getMyInstances: [],
  getUsers: { items: [{ id: "me", firstName: "Anna", lastName: "K", email: "anna@example.com", roles: ["ROLE_ADMIN"], status: "active" }], pagination: { page: 1, perPage: 20, total: 1, totalPages: 1 } },
  getAccessSettings: { permissions: ["todos.view", "todos.manage"], roleDefinitions: [{ id: 1, name: "Admin", slug: "ROLE_ADMIN", permissions: ["todos.view"], isSystem: true, assignedUsersCount: 1 }] },
  getNotificationTemplates: { items: [] },
  getWishTopics: { topics: [{ key: "books", label: "Books", icon: "📚", fields: [{ name: "genre", label: "Genre", type: "text" }] }], config: { provider: "mock", maxLimit: 10 } },
  getMyDashboardLayout: { items: [] },
};

vi.mock("../api/api", async (importOriginal) => {
  const actual = await importOriginal();
  const api = new Proxy(
    {},
    {
      get: (target, name) => {
        if (!(name in target)) {
          target[name] = vi.fn(async () => {
            if (name in DATA) return structuredClone(DATA[name]);
            if (name === "getTrash") throw Object.assign(new Error("not found"), { status: 404 });
            return String(name).startsWith("get") ? [] : {};
          });
        }
        return target[name];
      },
    },
  );
  return { ...actual, default: api };
});
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "me", instanceId: "i1", roles: ["ROLE_ADMIN"], firstName: "Anna" },
    isAuthenticated: true,
    hasPermission: () => true,
    hasAnyPermission: () => true,
    refreshProfile: vi.fn(),
  }),
}));
vi.mock("../components/events/MapView", () => ({
  FullMap: ({ events, title, actions }) => (
    <section aria-labelledby="map-page-title">
      <h1 id="map-page-title">{title}</h1>
      {actions}
      <h2>On the map ({events.length})</h2>
    </section>
  ),
}));

const ROUTES = [
  ["/dashboard", "dashboard", <DashboardPage />],
  ["/todos", "todos", <TodoPage />],
  ["/shopping/:listId?", "shopping", <ShoppingPage />],
  ["/events", "events", <EventsPage />],
  ["/events/calendar", "events/calendar", <CalendarPage />],
  ["/map", "map", <MapPage />],
  ["/settings/:section?", "settings/access", <SettingsPage />],
  ["/users/:userId?", "users", <UsersPage />],
  ["/notes/:noteId?", "notes/3", <NotesPage />],
  ["/wish-search", "wish-search", <WishSearchPage />],
];

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("data-theme");
});

describe("axe on main routes", () => {
  const cases = ROUTES.flatMap(([path, url, element]) => ["light", "dark"].map((theme) => [url, theme, path, element]));
  it.each(cases)("/%s (%s) has no violations", async (url, theme, path, element) => {
    mockViewport(1280);
    document.documentElement.setAttribute("data-theme", theme);
    const { container } = render(
      <QueryWrapper>
        <ToastProvider>
          <MemoryRouter initialEntries={[`/${url}`]}>
            <Routes>
              <Route path={path} element={element} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryWrapper>,
    );
    expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument();
    // let queries settle so the populated state is audited, not the skeleton
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await axeComponent(container)).toHaveNoViolations();
    // The first axe run in a worker is cold and can exceed the 5 s default on a loaded machine.
  }, 20_000);
});
