import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import EventPreviewModal from "../components/events/EventPreviewModal";
import MapModal from "../components/events/MapModal";

/** F8: the event preview and the location dialog link to the full-page map. */
const auth = vi.hoisted(() => ({ permissions: new Set() }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ hasPermission: (p) => auth.permissions.has(p) }),
}));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));
vi.mock("../components/events/EventLocationMap", () => ({ default: () => <div data-testid="mini-map" /> }));

const EVENT = { id: 5, title: "Picnic", startAt: "2030-06-10T10:00:00", location: { display_name: "Park", lat: 52.1, lon: 21.1 } };

function Probe() {
  const location = useLocation();
  return <output data-testid="location">{location.pathname + location.search}</output>;
}

function renderAt(ui) {
  return render(
    <MemoryRouter initialEntries={["/events"]}>
      <Routes>
        <Route path="/events" element={ui} />
        <Route path="/map" element={<h1>Full map</h1>} />
      </Routes>
      <Probe />
    </MemoryRouter>,
  );
}

describe("Open full map (F8)", () => {
  beforeEach(() => {
    auth.permissions = new Set(["events.view", "map.view"]);
  });

  it("links the preview to /map focused on the event, keeping the mini map", async () => {
    renderAt(<EventPreviewModal event={EVENT} locale="en" onClose={vi.fn()} onShowMap={vi.fn()} />);
    expect(await screen.findByTestId("mini-map")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Open full map" });
    expect(link).toHaveAttribute("href", "/map?event=5");
    expect(screen.queryByRole("button", { name: "Show on map" })).toBeNull();
    fireEvent.click(link);
    expect(await screen.findByRole("heading", { name: "Full map" })).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/map?event=5");
  });

  it("falls back to the location dialog without map.view", () => {
    auth.permissions = new Set(["events.view"]);
    const onShowMap = vi.fn();
    renderAt(<EventPreviewModal event={EVENT} locale="en" onClose={vi.fn()} onShowMap={onShowMap} />);
    expect(screen.queryByRole("link", { name: "Open full map" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show on map" }));
    expect(onShowMap).toHaveBeenCalledWith(EVENT);
  });

  it("offers no map link for an event without coordinates", () => {
    renderAt(<EventPreviewModal event={{ ...EVENT, location: null }} locale="en" onClose={vi.fn()} onShowMap={vi.fn()} />);
    expect(screen.queryByRole("link", { name: "Open full map" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Show on map" })).toBeNull();
  });

  it("links the location dialog to the full map with map.view only", () => {
    const { unmount } = renderAt(<MapModal location={EVENT.location} title={EVENT.title} eventId={EVENT.id} onClose={vi.fn()} />);
    expect(screen.getByRole("link", { name: "Open full map" })).toHaveAttribute("href", "/map?event=5");
    unmount();
    auth.permissions = new Set(["events.view"]);
    renderAt(<MapModal location={EVENT.location} title={EVENT.title} eventId={EVENT.id} onClose={vi.fn()} />);
    expect(screen.queryByRole("link", { name: "Open full map" })).toBeNull();
  });
});
