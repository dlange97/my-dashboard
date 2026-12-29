import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import EventsPage from "../pages/EventsPage";
import { ToastProvider } from "../components/ui";

import { QueryWrapper } from "./utils/queryClient";

const ME = "user-me";
const EVENTS = [
  { id: 1, title: "Team meeting", description: "", startAt: "2030-06-10T10:00:00", endAt: null, location: null, ownerId: ME, sharedWithUserIds: [] },
  { id: 2, title: "Doctor appointment", description: "", startAt: "2030-07-11T14:00:00", endAt: null, location: null, ownerId: "user-other", sharedWithUserIds: [ME] },
];
const USERS = [
  { id: "user-alice", firstName: "Alice", lastName: "Smith", email: "alice@example.com" },
  { id: "user-bob", firstName: "Bob", lastName: "Jones", email: "bob@example.com" },
];

const { apiMock, authMock } = vi.hoisted(() => ({
  apiMock: {
    getEvents: vi.fn(),
    createEvent: vi.fn(),
    updateEvent: vi.fn(),
    deleteEvent: vi.fn(),
    shareEvent: vi.fn(),
    getShareableUsers: vi.fn(),
    getTrash: vi.fn(),
    restoreItem: vi.fn(),
  },
  authMock: { hasPermission: vi.fn(), user: { id: "user-me", instanceId: "instance-1" } },
}));

vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("../context/AuthContext", () => ({ useAuth: () => authMock }));
vi.mock("../components/events/LocationPicker", () => ({
  default: ({ id }) => <input id={id} data-testid="location-picker" />,
}));

let permissions;
let lastSearch = "";
function SearchSpy() {
  lastSearch = useLocation().search;
  return null;
}

function renderPage(path = "/events") {
  return render(
    <QueryWrapper>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route
              path="/events"
              element={
                <>
                  <EventsPage />
                  <SearchSpy />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryWrapper>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  permissions = new Set(["events.view", "events.manage", "map.view"]);
  authMock.hasPermission.mockImplementation((p) => permissions.has(p));
  apiMock.getEvents.mockResolvedValue([...EVENTS]);
  apiMock.getShareableUsers.mockResolvedValue(USERS);
  apiMock.shareEvent.mockResolvedValue({ ...EVENTS[0], sharedWithUserIds: ["user-alice"] });
  apiMock.createEvent.mockResolvedValue({ ...EVENTS[0], id: 99, title: "Picnic" });
  apiMock.deleteEvent.mockResolvedValue(null);
  apiMock.restoreItem.mockResolvedValue({});
});

describe("EventsPage", () => {
  it("shows events grouped by month under the section tabs", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { level: 2, name: /june 2030/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: /july 2030/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Team meeting" })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: /events views/i });
    expect(within(nav).getByRole("link", { name: "List" })).toHaveAttribute("aria-current", "page");
    // F8: the map has its own main menu item, not a tab of Events (even with map.view).
    expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual(["List", "Calendar"]);
  });

  it("hides management actions without events.manage", async () => {
    permissions = new Set(["events.view"]);
    renderPage();
    await screen.findByRole("button", { name: "Team meeting" });
    expect(screen.queryByRole("link", { name: "Map" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add event" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /actions for/i })).not.toBeInTheDocument();
  });

  it("offers Share only for events the user owns", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Actions for Team meeting" }));
    expect(screen.getByRole("menuitem", { name: "Share" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Actions for Doctor appointment" }));
    expect(screen.queryByRole("menuitem", { name: "Share" })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Edit" })).toBeInTheDocument();
  });

  it("shares an event with the chosen user", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Actions for Team meeting" }));
    await user.click(screen.getByRole("menuitem", { name: "Share" }));
    const dialog = await screen.findByRole("dialog", { name: "Share event" });
    await user.click(await within(dialog).findByText("Alice Smith"));
    await user.click(within(dialog).getByRole("button", { name: /^share$/i }));
    await waitFor(() => expect(apiMock.shareEvent).toHaveBeenCalledWith(1, "user-alice"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Share event" })).not.toBeInTheDocument());
    expect(await screen.findByText("Shared with Alice Smith.")).toBeInTheDocument();
  });

  it("filters by search text kept in the URL and offers clearing filters", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("button", { name: "Team meeting" });
    await user.type(screen.getByRole("searchbox", { name: "Search events" }), "doctor");
    expect(screen.queryByRole("button", { name: "Team meeting" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Doctor appointment" })).toBeInTheDocument();
    expect(lastSearch).toContain("q=doctor");

    await user.type(screen.getByRole("searchbox", { name: "Search events" }), "xyz");
    expect(screen.getByText("No results for these filters.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByRole("button", { name: "Team meeting" })).toBeInTheDocument();
  });

  it("deletes an event after confirmation and lets the user undo", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Actions for Team meeting" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete…" }));
    const dialog = await screen.findByRole("dialog", { name: /delete event “team meeting”/i });
    await user.click(within(dialog).getByRole("button", { name: "Delete event" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Team meeting" })).not.toBeInTheDocument());
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("button", { name: "Team meeting" })).toBeInTheDocument();
    expect(apiMock.deleteEvent).toHaveBeenCalledWith(1);
    expect(apiMock.restoreItem).toHaveBeenCalledWith("/events", 1);
  });

  it("adds an event from the header button", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("button", { name: "Team meeting" });
    await user.click(screen.getByRole("button", { name: "Add event" }));
    const dialog = await screen.findByRole("dialog", { name: "New event" });
    await user.type(within(dialog).getByLabelText(/^title/i), "Picnic");
    await user.type(within(dialog).getByLabelText(/^start date/i), "2030-06-20");
    await user.click(within(dialog).getByRole("button", { name: "Add event" }));
    await waitFor(() => expect(apiMock.createEvent).toHaveBeenCalled());
    expect(apiMock.createEvent.mock.calls[0][0]).toMatchObject({ title: "Picnic" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New event" })).not.toBeInTheDocument());
    expect(await screen.findByText("Event saved.")).toBeInTheDocument();
  });

  it("keeps the form open when saving fails", async () => {
    const user = userEvent.setup();
    apiMock.createEvent.mockRejectedValue(new Error("boom"));
    renderPage();
    await screen.findByRole("button", { name: "Team meeting" });
    await user.click(screen.getByRole("button", { name: "Add event" }));
    const dialog = await screen.findByRole("dialog", { name: "New event" });
    await user.type(within(dialog).getByLabelText(/^title/i), "Picnic");
    await user.type(within(dialog).getByLabelText(/^start date/i), "2030-06-20");
    await user.click(within(dialog).getByRole("button", { name: "Add event" }));
    expect(await screen.findByText("Couldn't save the event.")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "New event" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Add event" })).toBeEnabled();
  });
});
