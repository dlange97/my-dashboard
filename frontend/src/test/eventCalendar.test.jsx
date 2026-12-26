import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import EventCalendar from "../components/events/EventCalendar";
import { ToastProvider } from "../components/ui";
import { QueryWrapper } from "./utils/queryClient";

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    createEvent: vi.fn(),
    updateEvent: vi.fn(),
  },
}));

let appCalendarProps = null;

vi.mock("../api/api", () => ({ default: apiMock }));
vi.mock("../context/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1", instanceId: "i1" }, hasPermission: () => true }) }));

vi.mock("../context/TranslationContext", () => ({
  useTranslation: () => ({
    t: (_key, fallback) => fallback ?? _key,
    locale: "pl",
  }),
}));

vi.mock("../components/calendar/AppCalendar", () => ({
  default: (props) => {
    appCalendarProps = props;
    return (
      <button
        type="button"
        onClick={() =>
          props.onSelectSlot?.({
            start: new Date("2031-02-03T08:00:00"),
            end: new Date("2031-02-03T09:00:00"),
            action: "click",
          })
        }
      >
        tap-empty-slot
      </button>
    );
  },
}));

vi.mock("../components/events/EventForm", () => ({
  default: ({ seedStartAt, onSave, onCancel }) => (
    <div data-testid="event-form">
      <span data-testid="seed-start-at">
        {seedStartAt instanceof Date ? seedStartAt.toISOString() : ""}
      </span>
      <button
        type="button"
        onClick={() =>
          // like the real EventForm, which catches a failed save and stays open
          onSave({
            title: "mobile-test-event",
            description: "",
            startAt: "2031-02-03T08:00:00",
            endAt: null,
            location: null,
          }).catch(() => {})
        }
      >
        submit-event
      </button>
      <button type="button" onClick={onCancel}>
        cancel-event
      </button>
    </div>
  ),
}));

vi.mock("../components/events/EventPreviewModal", () => ({
  default: () => null,
}));

function renderCalendar(props = {}) {
  return render(
    <QueryWrapper>
      <ToastProvider>
        <EventCalendar events={[]} canManageEvents {...props} />
      </ToastProvider>
    </QueryWrapper>,
  );
}

describe("EventCalendar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    appCalendarProps = null;
    apiMock.createEvent.mockResolvedValue({ id: 901, title: "mobile-test-event", startAt: "2031-02-03T08:00:00" });
  });

  it("opens the form seeded with the tapped day and closes it after saving", async () => {
    renderCalendar();
    expect(appCalendarProps).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "tap-empty-slot" }));
    expect(screen.getByTestId("seed-start-at")).toHaveTextContent("2031-02-03");
    fireEvent.click(screen.getByRole("button", { name: "submit-event" }));
    await waitFor(() => expect(apiMock.createEvent).toHaveBeenCalledWith(expect.objectContaining({ title: "mobile-test-event" })));
    await waitFor(() => expect(screen.queryByTestId("event-form")).not.toBeInTheDocument());
  });

  it("keeps the form open when saving fails", async () => {
    apiMock.createEvent.mockRejectedValue(new Error("boom"));
    renderCalendar();
    fireEvent.click(screen.getByRole("button", { name: "tap-empty-slot" }));
    fireEvent.click(screen.getByRole("button", { name: "submit-event" }));
    expect(await screen.findByText("Couldn't save the event.")).toBeInTheDocument();
    expect(screen.getByTestId("event-form")).toBeInTheDocument();
  });

  it("does not open the form without events.manage", () => {
    renderCalendar({ canManageEvents: false });
    fireEvent.click(screen.getByRole("button", { name: "tap-empty-slot" }));
    expect(screen.queryByTestId("event-form")).not.toBeInTheDocument();
  });
});
