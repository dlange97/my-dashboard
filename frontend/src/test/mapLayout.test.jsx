import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from "@testing-library/react";
import { QueryWrapper } from "./utils/queryClient";

// useMapData reads routes and points through TanStack Query (L0).
const render = (ui, options) => rtlRender(ui, { wrapper: QueryWrapper, ...options });
import { FullMap } from "../components/events/MapView";
import { axeComponent } from "./utils/axe";
import { mockViewport } from "./mocks/matchMedia";

/**
 * F8: full-page map layout — collapsible panel / bottom sheet, Leaflet
 * resize, legend, placement-mode exit, deep link to an event, axe in both
 * themes. Leaflet is mocked (jsdom has no layout).
 */
let mapClickHandler = null;

const { apiMock, mapMock } = vi.hoisted(() => ({
  mapMock: {
    flyTo: vi.fn(),
    setView: vi.fn(),
    getZoom: () => 6,
    once: vi.fn(),
    off: vi.fn(),
    invalidateSize: vi.fn(),
    getContainer: vi.fn(() => null),
  },
  apiMock: {
    getRoutes: vi.fn(),
    getMapPoints: vi.fn(),
  },
}));

vi.mock("react-leaflet", () => {
  const Wrap = ({ children }) => <div>{children}</div>;
  const LayersControl = ({ children }) => <div>{children}</div>;
  LayersControl.BaseLayer = ({ children }) => <div>{children}</div>;
  return {
    MapContainer: ({ children }) => <div data-testid="leaflet">{children}</div>,
    TileLayer: () => null,
    Marker: Wrap,
    Popup: Wrap,
    LayersControl,
    GeoJSON: () => null,
    useMap: () => mapMock,
    useMapEvents: (handlers) => {
      mapClickHandler = handlers.click;
      return {};
    },
  };
});
vi.mock("../components/events/RouteDrawing", () => ({ default: () => <div data-testid="route-drawing" /> }));
vi.mock("../api/api", () => ({ default: apiMock }));

const inYear = (delta) => {
  const d = new Date();
  d.setFullYear(d.getFullYear() + delta);
  return d.toISOString();
};
const EVENTS = [
  { id: 1, title: "Picnic", startAt: inYear(1), location: { display_name: "Park", lat: 52.1, lon: 21.1 }, ownerId: "me" },
  { id: 2, title: "Old fair", startAt: inYear(-1), endAt: inYear(-1), location: { display_name: "Rynek", lat: 50.06, lon: 19.94 }, ownerId: "me" },
];

function renderMap(props = {}) {
  return render(
    <FullMap
      events={EVENTS}
      title="Map"
      actions={<button type="button">Add event</button>}
      canManageRoutes
      canManageEvents
      currentUserId="me"
      onCreateEventAtLocation={vi.fn()}
      onEditEvent={vi.fn()}
      onDeleteEvent={vi.fn()}
      onShareEvent={vi.fn()}
      {...props}
    />,
  );
}

const panelToggle = () => screen.getByRole("button", { name: /collapse panel|expand panel/i });

describe("Full-page map layout (F8)", () => {
  beforeEach(() => {
    mapClickHandler = null;
    Object.values(mapMock).forEach((fn) => typeof fn === "function" && fn.mockClear?.());
    mapMock.getContainer.mockReturnValue(null);
    apiMock.getRoutes.mockResolvedValue([]);
    apiMock.getMapPoints.mockResolvedValue([]);
  });
  afterEach(() => {
    cleanup();
    delete window.matchMedia;
    document.documentElement.removeAttribute("data-theme");
    vi.unstubAllGlobals();
  });

  it("keeps the page title and the panel toggle visible and collapses the panel body", async () => {
    renderMap();
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    const heading = screen.getByRole("heading", { level: 1, name: "Map" });
    const toggle = panelToggle();
    expect(toggle).toHaveAccessibleName("Collapse panel");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const body = document.getElementById(toggle.getAttribute("aria-controls"));
    expect(body).toBeVisible();
    expect(within(body).getByRole("button", { name: "Add event" })).toBeInTheDocument();
    expect(within(body).getByRole("searchbox", { name: "Search by name or place" })).toBeInTheDocument();
    expect(within(body).getByRole("heading", { name: "On the map (1)" })).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAccessibleName("Expand panel");
    expect(body).not.toBeVisible();
    expect(screen.getByText("1 on the map")).toBeInTheDocument();
    expect(heading).toBeInTheDocument();
    // tools and legend stay available while the panel is collapsed
    expect(screen.getByRole("group", { name: "Map tools" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Legend" })).toBeInTheDocument();
  });

  it("re-measures Leaflet after the panel is collapsed and expanded", async () => {
    renderMap();
    await waitFor(() => expect(mapMock.invalidateSize).toHaveBeenCalled());
    mapMock.invalidateSize.mockClear();
    fireEvent.click(panelToggle());
    await waitFor(() => expect(mapMock.invalidateSize).toHaveBeenCalledTimes(1));
    fireEvent.click(panelToggle());
    await waitFor(() => expect(mapMock.invalidateSize).toHaveBeenCalledTimes(2));
  });

  it("re-measures Leaflet when its container is resized", async () => {
    let onResize = null;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb) {
          onResize = cb;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    vi.stubGlobal("requestAnimationFrame", (cb) => {
      cb();
      return 1;
    });
    const container = document.createElement("div");
    mapMock.getContainer.mockReturnValue(container);
    const { unmount } = renderMap();
    expect(observe).toHaveBeenCalledWith(container);
    mapMock.invalidateSize.mockClear();
    act(() => onResize([]));
    expect(mapMock.invalidateSize).toHaveBeenCalledTimes(1);
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });

  it("starts as a collapsed bottom sheet on narrow screens and gets out of the way after picking an event", async () => {
    mockViewport(375);
    renderMap();
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    const toggle = panelToggle();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("1 on the map")).toBeInTheDocument();
    // the legend starts collapsed too
    expect(screen.getByRole("button", { name: "Legend" })).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: /Picnic/ }));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("toggles the legend with a disclosure button", async () => {
    renderMap();
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    const legend = screen.getByRole("button", { name: "Legend" });
    expect(legend).toHaveAttribute("aria-expanded", "true");
    const items = document.getElementById(legend.getAttribute("aria-controls"));
    expect(within(items).getByText("Punkt własny")).toBeVisible();
    fireEvent.click(legend);
    expect(legend).toHaveAttribute("aria-expanded", "false");
    expect(items).not.toBeVisible();
  });

  it("leaves a placement mode with Esc or the banner's cancel button", async () => {
    renderMap();
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    const point = screen.getByRole("button", { name: "Dodaj punkt" });
    fireEvent.click(point);
    expect(point).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/Kliknij mapę, aby dodać punkt/)).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(point).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText(/Kliknij mapę, aby dodać punkt/)).toBeNull();

    const event = screen.getByRole("button", { name: "Dodaj event" });
    fireEvent.click(event);
    expect(event).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Cancel (Esc)" }));
    expect(event).toHaveAttribute("aria-pressed", "false");
    // no mode: clicks on the map do nothing
    act(() => mapClickHandler({ latlng: { lat: 50, lng: 19 } }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the point form as a modal dialog from the map", async () => {
    renderMap();
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Dodaj punkt" }));
    act(() => mapClickHandler({ latlng: { lat: 50.1, lng: 19.2 } }));
    const dialog = screen.getByRole("dialog", { name: "Nowy punkt" });
    expect(within(dialog).getByText("Współrzędne: 50.10000, 19.20000")).toBeInTheDocument();
    expect(within(dialog).getByPlaceholderText("Np. Punkt zbiórki")).toHaveFocus();
  });

  it("focuses the event from the deep link, also when its status is filtered out by default", async () => {
    renderMap({ focusEventId: "2" });
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    expect(screen.getByRole("checkbox", { name: /Minione/ })).toBeChecked();
    expect(screen.getByRole("button", { name: /Old fair/ })).toHaveAttribute("aria-current", "true");
  });

  it("ignores a deep link to an unknown event", async () => {
    renderMap({ focusEventId: "999" });
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    expect(screen.getByRole("checkbox", { name: /Minione/ })).not.toBeChecked();
    expect(screen.getByRole("button", { name: /Picnic/ })).not.toHaveAttribute("aria-current");
  });

  it.each([
    ["light", 1280],
    ["dark", 1280],
    ["light", 375],
    ["dark", 375],
  ])("has no axe violations (%s theme, %ipx)", async (theme, width) => {
    mockViewport(width);
    document.documentElement.setAttribute("data-theme", theme);
    const { container } = render(
      <main>
        <FullMap
          events={EVENTS}
          title="Map"
          actions={<button type="button">Add event</button>}
          canManageRoutes
          canManageEvents
          currentUserId="me"
        />
      </main>,
    );
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    expect(await axeComponent(container)).toHaveNoViolations();
    fireEvent.click(panelToggle());
    expect(await axeComponent(container)).toHaveNoViolations();
  }, 20_000);
});
