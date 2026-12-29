import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render as rtlRender,
  screen,
  fireEvent,
  waitFor,
  act,
} from "@testing-library/react";
import { FullMap } from "../components/events/MapView";
import { resetReverseGeocodePause as resetReversePause } from "../utils/reverseGeocodePause";
import { ApiError } from "../api/api";
import { QueryWrapper, createTestQueryClient } from "./utils/queryClient";
import { invalidateForChange } from "../live/invalidate";

// useMapData reads routes and points through TanStack Query (L0).
const render = (ui, options) => rtlRender(ui, { wrapper: QueryWrapper, ...options });

let mapClickHandler = null;

const { apiMock, mapMock } = vi.hoisted(() => ({
  mapMock: {
    flyTo: vi.fn(),
    setView: vi.fn(),
    getZoom: () => 6,
    once: vi.fn(),
    off: vi.fn(),
    invalidateSize: vi.fn(),
    getContainer: () => null,
  },
  apiMock: {
    getRoutes: vi.fn(),
    getMapPoints: vi.fn(),
    createMapPoint: vi.fn(),
    updateMapPoint: vi.fn(),
    deleteMapPoint: vi.fn(),
    createRoute: vi.fn(),
    updateRoute: vi.fn(),
    deleteRoute: vi.fn(),
    geocodeReverse: vi.fn(),
  },
}));

// Helpers to build events with deterministic status
const futureDate = () => {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  return d.toISOString();
};
const pastDate = () => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - 1);
  return d.toISOString();
};
const nowDate = () => new Date().toISOString();

function makeEvent(id, overrides = {}) {
  return {
    id,
    title: `Event ${id}`,
    startAt: futureDate(),
    endAt: null,
    location: {
      display_name: `Miejsce ${id}`,
      lat: 52 + id * 0.1,
      lon: 21 + id * 0.1,
    },
    ownerId: "u1",
    ...overrides,
  };
}

vi.mock("react-leaflet", () => {
  const SimpleWrap = ({ children }) => <div>{children}</div>;
  const LayersControl = ({ children }) => <div>{children}</div>;
  LayersControl.BaseLayer = ({ children, name }) => (
    <div data-testid="base-layer" data-name={name}>
      {children}
    </div>
  );

  return {
    MapContainer: SimpleWrap,
    TileLayer: () => <div data-testid="tile-layer" />,
    Marker: SimpleWrap,
    Popup: SimpleWrap,
    LayersControl,
    GeoJSON: ({ data }) => <div data-testid="geojson" data-type={data?.type} />,
    useMap: () => mapMock,
    useMapEvents: (handlers) => {
      mapClickHandler = handlers.click;
      return {};
    },
  };
});

vi.mock("../components/events/RouteDrawing", () => ({
  default: () => <div data-testid="route-drawing" />,
}));

vi.mock("../components/ui", () => ({
  ConfirmModal: ({ title, onConfirm, onCancel }) => (
    <div data-testid="confirm-modal">
      <span>{title}</span>
      <button type="button" onClick={onConfirm}>
        Confirm
      </button>
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
    </div>
  ),
}));

vi.mock("../api/api", async (importOriginal) => ({
  ...(await importOriginal()),
  default: apiMock,
}));

describe("FullMap", () => {
  beforeEach(() => {
    mapClickHandler = null;
    apiMock.getRoutes.mockReset();
    apiMock.getMapPoints.mockReset();
    apiMock.createMapPoint.mockReset();
    apiMock.updateMapPoint.mockReset();
    apiMock.deleteMapPoint.mockReset();
    apiMock.createRoute.mockReset();
    apiMock.updateRoute.mockReset();
    apiMock.deleteRoute.mockReset();
    apiMock.geocodeReverse.mockReset();
    apiMock.geocodeReverse.mockResolvedValue({ item: null, attribution: "", attributionUrl: "", datasetVersion: "" });
    resetReversePause();

    apiMock.getRoutes.mockResolvedValue([]);
    apiMock.getMapPoints.mockResolvedValue([]);
  });

  it("triggers create and edit event actions from map controls", async () => {
    const onCreateEventAtLocation = vi.fn();
    const onEditEvent = vi.fn();

    render(
      <FullMap
        events={[
          {
            id: 11,
            title: "Konferencja",
            startAt: "2030-01-10T12:00:00+00:00",
            location: { display_name: "Warszawa", lat: 52.23, lon: 21.01 },
          },
        ]}
        canManageRoutes={false}
        canManageEvents={true}
        onCreateEventAtLocation={onCreateEventAtLocation}
        onEditEvent={onEditEvent}
        onDeleteEvent={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(apiMock.getMapPoints).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: /event/i }));
    expect(mapClickHandler).toBeTypeOf("function");

    await act(async () => {
      mapClickHandler({ latlng: { lat: 52.2297, lng: 21.0122 } });
    });

    expect(onCreateEventAtLocation).toHaveBeenCalledWith(
      expect.objectContaining({
        lat: 52.2297,
        lon: 21.0122,
      }),
    );
    expect(onCreateEventAtLocation).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Edytuj" }));
    expect(onEditEvent).toHaveBeenCalledTimes(1);
  });

  it("creates and deletes map point via API", async () => {
    const onDeleteEvent = vi.fn().mockResolvedValue(undefined);

    apiMock.createMapPoint.mockResolvedValue({
      id: 101,
      name: "Nowy punkt",
      description: "Opis",
      lat: 50.0,
      lon: 19.0,
    });

    apiMock.getMapPoints.mockResolvedValueOnce([
      {
        id: 90,
        name: "Stary punkt",
        description: null,
        lat: 50.1,
        lon: 19.2,
      },
    ]);

    render(
      <FullMap
        events={[]}
        canManageRoutes={false}
        canManageEvents={true}
        onCreateEventAtLocation={vi.fn()}
        onEditEvent={vi.fn()}
        onDeleteEvent={onDeleteEvent}
      />,
    );

    await waitFor(() => {
      expect(apiMock.getMapPoints).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole("button", { name: /dodaj punkt/i }));

    expect(mapClickHandler).toBeTypeOf("function");
    await act(async () => {
      mapClickHandler({ latlng: { lat: 50.0, lng: 19.0 } });
    });

    fireEvent.change(screen.getByPlaceholderText("Np. Punkt zbiórki"), {
      target: { value: "Nowy punkt" },
    });
    fireEvent.change(screen.getByPlaceholderText("Dodatkowe informacje"), {
      target: { value: "Opis" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Zapisz" }));

    await waitFor(() => {
      expect(apiMock.createMapPoint).toHaveBeenCalledWith({
        name: "Nowy punkt",
        description: "Opis",
        lat: 50,
        lon: 19,
      });
    });

    fireEvent.click(screen.getAllByRole("button", { name: "Usuń punkt" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(apiMock.deleteMapPoint).toHaveBeenCalledWith(101);
    });
  });

  it("triggers create event from custom point popup action", async () => {
    const onCreateEventAtLocation = vi.fn();

    apiMock.getMapPoints.mockResolvedValueOnce([
      {
        id: 77,
        name: "Punkt testowy",
        description: "Opis",
        lat: 51.1079,
        lon: 17.0385,
      },
    ]);

    render(
      <FullMap
        events={[]}
        canManageRoutes={false}
        canManageEvents={true}
        onCreateEventAtLocation={onCreateEventAtLocation}
        onEditEvent={vi.fn()}
        onDeleteEvent={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(apiMock.getMapPoints).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(await screen.findByRole("button", { name: "Utwórz event tutaj" }));

    expect(onCreateEventAtLocation).toHaveBeenCalledWith(
      expect.objectContaining({
        lat: 51.1079,
        lon: 17.0385,
        display_name: "Punkt testowy",
        suggestedTitle: "Event: Punkt testowy",
      }),
    );
  });

  it("shows correct event counts per status in filter panel", async () => {
    const events = [
      makeEvent(1, { startAt: futureDate() }), // upcoming
      makeEvent(2, { startAt: futureDate() }), // upcoming
      makeEvent(3, { startAt: pastDate(), endAt: pastDate() }), // past
      makeEvent(4, { startAt: nowDate(), endAt: futureDate() }), // today
    ];

    render(
      <FullMap
        events={events}
        canManageRoutes={false}
        canManageEvents={false}
        onCreateEventAtLocation={vi.fn()}
        onEditEvent={vi.fn()}
        onDeleteEvent={vi.fn()}
      />,
    );

    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());

    expect(screen.getByText(/Zbliżające się \(2\)/)).toBeInTheDocument();
    expect(screen.getByText(/Trwające \(1\)/)).toBeInTheDocument();
    expect(screen.getByText(/Minione \(1\)/)).toBeInTheDocument();
  });

  it("filters events by search text", async () => {
    const events = [
      makeEvent(10, {
        title: "Festiwal Jazzowy",
        location: { display_name: "Kraków", lat: 50.06, lon: 19.94 },
      }),
      makeEvent(11, {
        title: "Konferencja IT",
        location: { display_name: "Warszawa", lat: 52.23, lon: 21.01 },
      }),
    ];

    render(
      <FullMap
        events={events}
        canManageRoutes={false}
        canManageEvents={false}
        onCreateEventAtLocation={vi.fn()}
        onEditEvent={vi.fn()}
        onDeleteEvent={vi.fn()}
      />,
    );

    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());

    // Both visible initially — text is split by <strong> tags so use textContent
    const infoEl = () => screen.getByText(/Wyniki:/);
    expect(infoEl().textContent.replace(/\s+/g, " ")).toContain(
      "Wyniki: 2 z 2",
    );

    fireEvent.change(screen.getByPlaceholderText(/Szukaj po nazwie/), {
      target: { value: "jazz" },
    });

    expect(infoEl().textContent.replace(/\s+/g, " ")).toContain(
      "Wyniki: 1 z 2",
    );
  });

  it("filters events by date range", async () => {
    const jan2030 = "2030-01-15T10:00:00.000Z";
    const jun2030 = "2030-06-15T10:00:00.000Z";

    const events = [
      makeEvent(20, {
        startAt: jan2030,
        location: { display_name: "Warszawa", lat: 52.23, lon: 21.01 },
      }),
      makeEvent(21, {
        startAt: jun2030,
        location: { display_name: "Gdańsk", lat: 54.35, lon: 18.65 },
      }),
    ];

    render(
      <FullMap
        events={events}
        canManageRoutes={false}
        canManageEvents={false}
        onCreateEventAtLocation={vi.fn()}
        onEditEvent={vi.fn()}
        onDeleteEvent={vi.fn()}
      />,
    );

    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());

    const infoEl = () => screen.getByText(/Wyniki:/);
    expect(infoEl().textContent.replace(/\s+/g, " ")).toContain(
      "Wyniki: 2 z 2",
    );

    // Restrict to Jan–Mar 2030: only jan event passes
    fireEvent.change(screen.getByLabelText(/Od:/), {
      target: { value: "2030-01-01" },
    });
    fireEvent.change(screen.getByLabelText(/Do:/), {
      target: { value: "2030-03-31" },
    });

    expect(infoEl().textContent.replace(/\s+/g, " ")).toContain(
      "Wyniki: 1 z 2",
    );
  });

  it("clears all filters via Wyczyść button", async () => {
    const events = [
      makeEvent(30, { startAt: pastDate(), endAt: pastDate() }), // past
    ];

    render(
      <FullMap
        events={events}
        canManageRoutes={false}
        canManageEvents={false}
        onCreateEventAtLocation={vi.fn()}
        onEditEvent={vi.fn()}
        onDeleteEvent={vi.fn()}
      />,
    );

    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());

    const infoEl = () => screen.getByText(/Wyniki:/);

    // "past" filter is off by default → event not shown
    expect(infoEl().textContent.replace(/\s+/g, " ")).toContain(
      "Wyniki: 0 z 1",
    );

    fireEvent.click(screen.getByRole("button", { name: "Wyczyść" }));

    // After clear, past is still off (default state) — count unchanged
    expect(infoEl().textContent.replace(/\s+/g, " ")).toContain(
      "Wyniki: 0 z 1",
    );
  });

  it("does not render edit/delete popup buttons when canManageEvents is false", async () => {
    const events = [makeEvent(40, { startAt: futureDate() })];

    render(
      <FullMap
        events={events}
        canManageRoutes={false}
        canManageEvents={false}
        onCreateEventAtLocation={vi.fn()}
        onEditEvent={vi.fn()}
        onDeleteEvent={vi.fn()}
      />,
    );

    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());

    expect(screen.queryByRole("button", { name: "Edytuj" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Usuń" })).toBeNull();
  });

  it("renders route drawing panel when canManageRoutes and toggled", async () => {
    render(
      <FullMap
        events={[]}
        canManageRoutes={true}
        canManageEvents={false}
        onCreateEventAtLocation={vi.fn()}
        onEditEvent={vi.fn()}
        onDeleteEvent={vi.fn()}
      />,
    );

    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());

    expect(screen.queryByTestId("route-drawing")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Trasa/i }));

    expect(screen.getByTestId("route-drawing")).toBeInTheDocument();

    // Toggle off
    fireEvent.click(screen.getByRole("button", { name: /Zamknij/i }));
    expect(screen.queryByTestId("route-drawing")).toBeNull();
  });

  it("updates point name via edit form", async () => {
    apiMock.getMapPoints.mockResolvedValueOnce([
      { id: 55, name: "Stary punkt", description: "", lat: 50.0, lon: 19.0 },
    ]);
    apiMock.updateMapPoint.mockResolvedValue({
      id: 55,
      name: "Nowa nazwa",
      description: "",
      lat: 50.0,
      lon: 19.0,
    });

    render(
      <FullMap
        events={[]}
        canManageRoutes={false}
        canManageEvents={false}
        onCreateEventAtLocation={vi.fn()}
        onEditEvent={vi.fn()}
        onDeleteEvent={vi.fn()}
      />,
    );

    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());

    fireEvent.click(await screen.findByRole("button", { name: "Edytuj punkt" }));

    const nameInput = screen.getByDisplayValue("Stary punkt");
    fireEvent.change(nameInput, { target: { value: "Nowa nazwa" } });
    fireEvent.click(screen.getByRole("button", { name: "Zapisz" }));

    await waitFor(() => {
      expect(apiMock.updateMapPoint).toHaveBeenCalledWith(
        55,
        expect.objectContaining({
          name: "Nowa nazwa",
        }),
      );
    });
  });
});

/**
 * F8: behaviour inventory of the full map, written against the pre-F8 layout
 * so the full-page redesign cannot silently drop a feature.
 */
describe("FullMap feature inventory", () => {
  const renderMap = (props = {}) =>
    render(
      <FullMap
        events={[]}
        canManageRoutes={false}
        canManageEvents={false}
        onCreateEventAtLocation={vi.fn()}
        onEditEvent={vi.fn()}
        onDeleteEvent={vi.fn()}
        {...props}
      />,
    );
  const results = () => screen.getByText(/Wyniki:/).textContent.replace(/\s+/g, " ");

  beforeEach(() => {
    mapClickHandler = null;
    Object.values(apiMock).forEach((fn) => fn.mockReset());
    apiMock.getRoutes.mockResolvedValue([]);
    apiMock.getMapPoints.mockResolvedValue([]);
    apiMock.geocodeReverse.mockResolvedValue({ item: null });
    resetReversePause();
  });

  it("offers the three base layers (OSM, satellite, topographic)", async () => {
    renderMap();
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    const names = screen.getAllByTestId("base-layer").map((el) => el.dataset.name);
    expect(names).toEqual(["OpenStreetMap", "Satellite", "Topographic"]);
  });

  it("shows past events after enabling the past status filter", async () => {
    renderMap({ events: [makeEvent(1, { startAt: pastDate(), endAt: pastDate() })] });
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    expect(results()).toContain("Wyniki: 0 z 1");
    fireEvent.click(screen.getByRole("checkbox", { name: /Minione/ }));
    expect(results()).toContain("Wyniki: 1 z 1");
    fireEvent.click(screen.getByRole("checkbox", { name: /Zbliżające się/ }));
    expect(results()).toContain("Wyniki: 1 z 1");
  });

  it("ignores events without valid coordinates", async () => {
    renderMap({ events: [makeEvent(1), makeEvent(2, { location: null }), makeEvent(3, { location: { lat: "x", lon: 2 } })] });
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    expect(results()).toContain("Wyniki: 1 z 1");
  });

  it("marks the event chosen in the 'On the map' list as current", async () => {
    renderMap({ events: [makeEvent(1), makeEvent(2)] });
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    const list = screen.getByRole("heading", { name: /On the map \(2\)/ }).closest("section");
    const item = Array.from(list.querySelectorAll("button")).find((b) => b.textContent.includes("Event 2"));
    fireEvent.click(item);
    expect(item).toHaveAttribute("aria-current", "true");
  });

  it("deletes an event from its popup after confirmation", async () => {
    const onDeleteEvent = vi.fn().mockResolvedValue(undefined);
    const event = makeEvent(5);
    renderMap({ events: [event], canManageEvents: true, onDeleteEvent });
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Usuń" }));
    expect(screen.getByText("Usunąć event?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(onDeleteEvent).toHaveBeenCalledWith(event));
  });

  it("offers sharing only for events owned by the current user", async () => {
    const onShareEvent = vi.fn();
    renderMap({
      events: [makeEvent(1, { ownerId: "me" }), makeEvent(2, { ownerId: "other" })],
      canManageEvents: true,
      currentUserId: "me",
      onShareEvent,
    });
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    const share = screen.getAllByTitle("Udostępnij");
    expect(share).toHaveLength(1);
    fireEvent.click(share[0]);
    expect(onShareEvent).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
  });

  it("disables route drawing and event placement without permissions", async () => {
    renderMap();
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: /Trasa/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Dodaj event" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Dodaj punkt" })).toBeEnabled();
  });

  it("keeps point and event placement modes mutually exclusive", async () => {
    renderMap({ canManageEvents: true });
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Dodaj punkt" }));
    expect(screen.getByText(/Kliknij mapę, aby dodać punkt/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Dodaj event" }));
    expect(screen.queryByText(/Kliknij mapę, aby dodać punkt/)).toBeNull();
    expect(screen.getByText(/Kliknij mapę, aby otworzyć formularz/)).toBeInTheDocument();
  });

  it("ignores map clicks when no placement mode is active", async () => {
    const onCreateEventAtLocation = vi.fn();
    renderMap({ canManageEvents: true, onCreateEventAtLocation });
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    await act(async () => {
      mapClickHandler({ latlng: { lat: 50, lng: 19 } });
    });
    expect(onCreateEventAtLocation).not.toHaveBeenCalled();
    expect(screen.queryByPlaceholderText("Np. Punkt zbiórki")).toBeNull();
  });

  it("refines the new event location with reverse geocoding through the proxy (G2)", async () => {
    const onCreateEventAtLocation = vi.fn();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    apiMock.geocodeReverse.mockResolvedValue({
      item: { lat: 50.06, lon: 19.94, displayName: "Rynek Główny, 31-042, Kraków", type: "square" },
      attribution: "Dane © OpenStreetMap contributors, ODbL",
      attributionUrl: "https://www.openstreetmap.org/copyright",
      datasetVersion: "release-261220",
    });
    try {
      renderMap({ canManageEvents: true, onCreateEventAtLocation });
      await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
      fireEvent.click(screen.getByRole("button", { name: "Dodaj event" }));
      await act(async () => {
        await mapClickHandler({ latlng: { lat: 50.06, lng: 19.94 } });
      });
      await waitFor(() => expect(onCreateEventAtLocation).toHaveBeenCalledTimes(2));
      expect(onCreateEventAtLocation.mock.calls[0][0]).toMatchObject({ suggestedTitle: "Event (50.06000, 19.94000)" });
      expect(onCreateEventAtLocation.mock.calls[1][0]).toMatchObject({
        display_name: "Rynek Główny, 31-042, Kraków",
        lat: 50.06,
        lon: 19.94,
        suggestedTitle: "Event: Rynek Główny",
      });
      expect(apiMock.geocodeReverse).toHaveBeenCalledWith({ lat: 50.06, lon: 19.94, lang: "pl" }, expect.any(AbortSignal));
      // no direct request to any geocoder from the browser
      expect(fetchSpy).not.toHaveBeenCalled();
      // placement mode switches off after one click
      expect(screen.getByRole("button", { name: "Dodaj event" })).not.toHaveClass("active");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it.each([
    ["503 geocoding_disabled", new ApiError({ status: 503, code: "geocoding_disabled", message: "off" })],
    ["503 geocoding_unavailable", new ApiError({ status: 503, code: "geocoding_unavailable", message: "x", retryAfter: 5 })],
    ["429", new ApiError({ status: 429, code: "rate_limited", message: "x", retryAfter: 30 })],
  ])("keeps the coordinates as the location on %s and does not ask again during the pause", async (_label, error) => {
    const onCreateEventAtLocation = vi.fn();
    apiMock.geocodeReverse.mockRejectedValue(error);
    renderMap({ canManageEvents: true, onCreateEventAtLocation });
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    for (const lat of [50.06, 50.07]) {
      fireEvent.click(screen.getByRole("button", { name: "Dodaj event" }));
      await act(async () => {
        await mapClickHandler({ latlng: { lat, lng: 19.94 } });
      });
    }
    expect(onCreateEventAtLocation).toHaveBeenCalledTimes(2);
    expect(onCreateEventAtLocation.mock.calls[0][0]).toMatchObject({ display_name: "Współrzędne: 50.06000, 19.94000" });
    expect(onCreateEventAtLocation.mock.calls[1][0]).toMatchObject({ display_name: "Współrzędne: 50.07000, 19.94000" });
    expect(apiMock.geocodeReverse).toHaveBeenCalledTimes(1);
  });

  it("keeps markup in a reverse result as plain text (XSS)", async () => {
    const onCreateEventAtLocation = vi.fn();
    apiMock.geocodeReverse.mockResolvedValue({
      item: { lat: 50, lon: 19, displayName: "<img src=x onerror=alert(1)>\u202E, Kraków", type: null },
    });
    renderMap({ canManageEvents: true, onCreateEventAtLocation });
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Dodaj event" }));
    await act(async () => {
      await mapClickHandler({ latlng: { lat: 50, lng: 19 } });
    });
    await waitFor(() => expect(onCreateEventAtLocation).toHaveBeenCalledTimes(2));
    expect(onCreateEventAtLocation.mock.calls[1][0].display_name).toBe("<img src=x onerror=alert(1)>, Kraków");
    expect(document.querySelector("img[src='x']")).toBeNull();
  });

  it("draws saved routes and counts routes and points", async () => {
    apiMock.getRoutes.mockResolvedValue([
      { id: 1, name: "Pętla", geoJson: { type: "FeatureCollection", features: [] }, distanceMeters: 1200 },
      { id: 2, name: "Broken", geoJson: [] },
    ]);
    apiMock.getMapPoints.mockResolvedValue([{ id: 9, name: "P", description: "", lat: 50, lon: 19 }]);
    renderMap();
    expect(await screen.findAllByTestId("geojson")).toHaveLength(1);
    await waitFor(() => expect(screen.getByText(/Trasy:/).textContent).toContain("2"));
    expect(screen.getByText(/Punkty:/).textContent).toContain("1");
  });

  it("requires a point name, shows the API error on failure and cancels the form", async () => {
    apiMock.createMapPoint.mockRejectedValue(new Error("Błąd serwera"));
    renderMap();
    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Dodaj punkt" }));
    await act(async () => {
      mapClickHandler({ latlng: { lat: 50, lng: 19 } });
    });
    expect(screen.getByRole("button", { name: "Zapisz" })).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText("Np. Punkt zbiórki"), { target: { value: "X" } });
    fireEvent.click(screen.getByRole("button", { name: "Zapisz" }));
    expect(await screen.findByText("Błąd serwera")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Anuluj" }));
    expect(screen.queryByPlaceholderText("Np. Punkt zbiórki")).toBeNull();
  });

  it("keeps points and routes on the map during a background refetch (L0)", async () => {
    const client = createTestQueryClient();
    const wrapper = ({ children }) => <QueryWrapper client={client}>{children}</QueryWrapper>;
    apiMock.getMapPoints.mockResolvedValueOnce([{ id: 90, name: "Punkt A", description: null, lat: 50.1, lon: 19.2 }]);
    rtlRender(<FullMap events={[]} onCreateEventAtLocation={vi.fn()} onEditEvent={vi.fn()} onDeleteEvent={vi.fn()} />, { wrapper });
    const marker = await screen.findByText(/Punkt A/);

    let resolve;
    apiMock.getMapPoints.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    let done;
    act(() => {
      done = invalidateForChange(client, { entityType: "mapPoint", id: 90 }, null);
    });
    // no active instance in this test: nothing is invalidated
    expect(await done).toBe(0);
    act(() => {
      done = client.invalidateQueries({ queryKey: ["map-points"] });
    });

    await waitFor(() => expect(apiMock.getMapPoints).toHaveBeenCalledTimes(2));
    expect(screen.getByText(/Punkt A/)).toBe(marker);
    expect(screen.queryByText("Ładowanie punktów...")).toBeNull();

    await act(async () => {
      resolve([{ id: 90, name: "Punkt B", description: null, lat: 50.1, lon: 19.2 }]);
      await done;
    });
    expect(await screen.findByText(/Punkt B/)).toBe(marker);
    expect(screen.queryByText("Ładowanie punktów...")).toBeNull();
  });
});
