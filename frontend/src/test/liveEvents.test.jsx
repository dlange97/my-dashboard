import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import EventsPage from "../pages/EventsPage";
import { ToastProvider } from "../components/ui";
import { invalidateForChange } from "../live/invalidate";
import { QueryWrapper, createTestQueryClient } from "./utils/queryClient";

/** L0 on events: a refetch keeps the list and the open edit form keeps the user's draft. */
const ME = "user-me";
const event = (extra = {}) => ({
  id: 1,
  title: "Team meeting",
  description: "",
  startAt: "2030-06-10T10:00:00",
  endAt: null,
  location: null,
  ownerId: ME,
  sharedWithUserIds: [],
  ...extra,
});

const { apiMock } = vi.hoisted(() => ({
  apiMock: { getEvents: vi.fn(), updateEvent: vi.fn(), getShareableUsers: vi.fn() },
}));
vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: ME, instanceId: 1 }, hasPermission: () => true }),
}));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));
vi.mock("../components/events/LocationPicker", () => ({ default: () => <input aria-label="Location" /> }));

function renderPage(client) {
  return render(
    <QueryWrapper client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={["/events"]}>
          <Routes>
            <Route path="/events" element={<EventsPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryWrapper>,
  );
}

async function openEdit(user) {
  await user.click(await screen.findByRole("button", { name: "Actions for Team meeting" }));
  await user.click(screen.getByRole("menuitem", { name: "Edit" }));
  return screen.findByRole("dialog", { name: "Edit event" });
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.getShareableUsers.mockResolvedValue([]);
});

describe("Events: invisible background refresh (L0)", () => {
  it("keeps the list (no skeleton) and updates the row in place", async () => {
    const client = createTestQueryClient();
    apiMock.getEvents.mockResolvedValueOnce([event()]);
    const { container } = renderPage(client);
    await screen.findByText("Team meeting");

    apiMock.getEvents.mockResolvedValueOnce([event({ title: "Team sync" })]);
    await act(() => invalidateForChange(client, { entityType: "event", id: 1, instanceId: 1 }, 1));

    expect(await screen.findByText("Team sync")).toBeInTheDocument();
    expect(container.querySelector(".skeleton-frame")).toBeNull();
  });

  it("an open edit form keeps the user's draft and offers the other version", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    apiMock.getEvents.mockResolvedValueOnce([event()]);
    renderPage(client);
    const dialog = await openEdit(user);
    const title = within(dialog).getByRole("textbox", { name: /Title/ });
    await user.type(title, " (room 2)");

    apiMock.getEvents.mockResolvedValueOnce([event({ title: "Team sync", description: "Moved" })]);
    await act(() => client.invalidateQueries({ queryKey: ["events"] }));

    expect(await within(dialog).findByText(/Changed elsewhere/)).toBeInTheDocument();
    expect(title).toHaveValue("Team meeting (room 2)");

    await user.click(within(dialog).getByRole("button", { name: "Load their version" }));
    expect(title).toHaveValue("Team sync");
    expect(within(dialog).getByRole("textbox", { name: /Description/ })).toHaveValue("Moved");
  });

  it("an untouched edit form follows the server version", async () => {
    const user = userEvent.setup();
    const client = createTestQueryClient();
    apiMock.getEvents.mockResolvedValueOnce([event()]);
    renderPage(client);
    const dialog = await openEdit(user);

    apiMock.getEvents.mockResolvedValueOnce([event({ title: "Team sync" })]);
    await act(() => client.invalidateQueries({ queryKey: ["events"] }));

    await waitFor(() => expect(within(dialog).getByRole("textbox", { name: /Title/ })).toHaveValue("Team sync"));
    expect(within(dialog).queryByText(/Changed elsewhere/)).not.toBeInTheDocument();
  });
});
