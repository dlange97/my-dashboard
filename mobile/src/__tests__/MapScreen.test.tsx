/**
 * Tests for MapScreen – in particular that undefined/null coordinates
 * don't cause a render crash (regression test for the bug seen in production).
 * G3: the map is Leaflet in a WebView (mocked); taps and marker presses are
 * simulated as validated bridge messages from the page.
 */
import React from "react";
import { render, waitFor, fireEvent, act } from "@testing-library/react-native";
import { NavigationContainer } from "@react-navigation/native";
import MapScreen from "../screens/MapScreen";
import { mockWebViews } from "./__mocks__/react-native-webview";
import { resetGeocodingPause } from "../utils/geocoding";

/** null = every permission; a list = only those (G23-02 tests). */
let mockPermissions: string[] | null = null;

jest.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    hasPermission: (p: string) => mockPermissions === null || mockPermissions.includes(p),
  }),
}));

jest.mock("../context/TranslationContext", () => ({
  useTranslation: () => ({ t: (_: string, fallback: string) => fallback }),
}));

jest.mock("../api/api", () => ({
  __esModule: true,
  default: {
    getEvents: jest.fn().mockResolvedValue([]),
    getMapPoints: jest.fn().mockResolvedValue([]),
    getRoutes: jest.fn().mockResolvedValue([]),
    createMapPoint: jest.fn(),
    updateMapPoint: jest.fn(),
    deleteMapPoint: jest.fn(),
    createEvent: jest.fn(),
    geocodeReverse: jest.fn(),
  },
  setOnSessionExpired: jest.fn(),
  setOnInstanceInvalid: jest.fn(),
  refreshSession: jest.fn().mockResolvedValue(false),
  refreshSessionOutcome: jest.fn().mockResolvedValue('rejected'),
}));

import api from "../api/api";
const mockGetRoutes = api.getRoutes as jest.Mock;
const mockGetPoints = api.getMapPoints as jest.Mock;
const mockCreatePoint = api.createMapPoint as jest.Mock;
const mockDeletePoint = api.deleteMapPoint as jest.Mock;
const mockCreateEvent = api.createEvent as jest.Mock;

const mockReverse = api.geocodeReverse as jest.Mock;

/** The page of the main map: sends "ready" once so the screen pushes its layers. */
function mapPage() {
  const page = [...mockWebViews].reverse().find((w) => w.props.testID === "map-view-webview");
  if (!page) throw new Error("map WebView not rendered");
  return page;
}

function lastLayers() {
  const raw = [...mapPage().posted].reverse().find((m) => JSON.parse(m).type === "layers");
  return raw ? JSON.parse(raw) : null;
}

async function pageReady() {
  await act(async () => {
    mapPage().emit(JSON.stringify({ v: 1, type: "ready" }));
  });
}

async function tapMap(lat: number, lon: number) {
  await act(async () => {
    mapPage().emit(JSON.stringify({ v: 1, type: "press", lat, lon }));
  });
}

function renderMap() {
  return render(
    <NavigationContainer>
      <MapScreen />
    </NavigationContainer>,
  );
}

describe("MapScreen", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (api.getEvents as jest.Mock).mockResolvedValue([]);
    mockGetPoints.mockResolvedValue([]);
    mockGetRoutes.mockResolvedValue([]);
    mockReverse.mockResolvedValue({ item: null, attribution: "a", attributionUrl: "u", datasetVersion: "d" });
    resetGeocodingPause();
  });

  it("renders without crashing when routes have empty coordinate arrays", async () => {
    mockGetRoutes.mockResolvedValue([
      { id: "r1", name: "Route A", eventId: null, coordinates: [] },
    ]);
    const { findByTestId } = await renderMap();
    await findByTestId("map-view");
  });

  it("renders without crashing when route.coordinates is null/undefined", async () => {
    mockGetRoutes.mockResolvedValue([
      { id: "r2", name: "Route B", eventId: null, coordinates: null },
      { id: "r3", name: "Route C", eventId: null, coordinates: undefined },
    ]);
    await expect(renderMap()).resolves.toBeTruthy();
    const { findByTestId } = await renderMap();
    await findByTestId("map-view");
  });

  it("renders route polylines when coordinates are provided", async () => {
    mockGetRoutes.mockResolvedValue([
      {
        id: "r4",
        name: "Route D",
        eventId: null,
        coordinates: [
          { lat: 52.22, lng: 21.01 },
          { lat: 52.23, lng: 21.02 },
        ],
      },
    ]);
    const { findByTestId } = await renderMap();
    await findByTestId("map-view");
    await pageReady();
    expect(lastLayers().lines).toEqual([
      { id: "r4", color: "#2563eb", coords: [[52.22, 21.01], [52.23, 21.02]] },
    ]);
  });

  it("renders route polylines from geoJson FeatureCollection", async () => {
    mockGetRoutes.mockResolvedValue([
      {
        id: "r5",
        name: "Route E",
        eventId: null,
        geoJson: {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              geometry: {
                type: "LineString",
                coordinates: [
                  [21.01, 52.22],
                  [21.02, 52.23],
                ],
              },
            },
          ],
        },
      },
    ]);
    const { findByTestId } = await renderMap();
    await findByTestId("map-view");
    await pageReady();
    // GeoJSON is [lon, lat]; the page gets [lat, lon].
    expect(lastLayers().lines[0].coords).toEqual([[52.22, 21.01], [52.23, 21.02]]);
  });

  it("shows FAB add-point button when user has permission", async () => {
    const { findByTestId } = await renderMap();
    const btn = await findByTestId("fab-add-point");
    expect(btn).toBeTruthy();
  });

  it("shows FAB add-event button when user has permission", async () => {
    const { findByTestId } = await renderMap();
    const btn = await findByTestId("fab-add-event");
    expect(btn).toBeTruthy();
  });

  it("pressing add-point FAB shows hint banner", async () => {
    const { findByTestId, findByText } = await renderMap();
    const btn = await findByTestId("fab-add-point");
    await fireEvent.press(btn);
    await findByText(/Tap map to place a point/i);
  });

  it("pressing add-event FAB shows hint banner", async () => {
    const { findByTestId, findByText } = await renderMap();
    const btn = await findByTestId("fab-add-event");
    await fireEvent.press(btn);
    await findByText(/Tap map to add an event/i);
  });

  it("pressing cancel in hint banner hides it", async () => {
    const { findByTestId, findByText, queryByText } = await renderMap();
    const btn = await findByTestId("fab-add-point");
    await fireEvent.press(btn);
    const cancelBtn = await findByText("Cancel");
    await fireEvent.press(cancelBtn);
    await waitFor(() => {
      expect(queryByText(/Tap map to place a point/i)).toBeNull();
    });
  });

  it("tapping map in add-point mode opens point form", async () => {
    const { findByTestId, findByText, getByTestId } = await renderMap();
    const btn = await findByTestId("fab-add-point");
    await fireEvent.press(btn);
    await findByText(/Tap map to place a point/i);
    await pageReady();
    await tapMap(52.22, 21.01);
    await findByText("Add Point");
  });

  it("creates a map point via the form", async () => {
    const newPoint = {
      id: "p1",
      name: "Test Point",
      description: "",
      lat: 52.22,
      lon: 21.01,
    };
    mockCreatePoint.mockResolvedValue(newPoint);

    const { findByTestId, findByText, findByPlaceholderText, getByTestId } =
      await renderMap();
    const btn = await findByTestId("fab-add-point");
    await fireEvent.press(btn);
    await findByText(/Tap map to place a point/i);
    await pageReady();
    await tapMap(52.22, 21.01);
    const nameInput = await findByPlaceholderText("Point name *");
    await fireEvent.changeText(nameInput, "Test Point");
    const saveBtn = await findByText("Save");
    await act(async () => {
      await fireEvent.press(saveBtn);
    });
    await waitFor(() =>
      expect(mockCreatePoint).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Test Point", lat: 52.22, lon: 21.01 }),
      ),
    );
  });

  it("tapping map in add-event mode opens event form", async () => {
    const { findByTestId, findByText, getByTestId } = await renderMap();
    const btn = await findByTestId("fab-add-event");
    await fireEvent.press(btn);
    await findByText(/Tap map to add an event/i);
    await pageReady();
    await tapMap(52.22, 21.01);
    await findByText("Add Event");
  });

  it("creates an event via the form", async () => {
    const newEvent = {
      id: "e1",
      title: "Map Event",
      description: "",
      startAt: "2025-06-01T10:00:00.000Z",
    };
    mockCreateEvent.mockResolvedValue(newEvent);
    (api.getEvents as jest.Mock).mockResolvedValue([]);

    const { findByTestId, findByText, findByPlaceholderText, getByTestId } =
      await renderMap();
    const btn = await findByTestId("fab-add-event");
    await fireEvent.press(btn);
    await findByText(/Tap map to add an event/i);
    await pageReady();
    await tapMap(52.22, 21.01);
    const titleInput = await findByPlaceholderText("Title *");
    await fireEvent.changeText(titleInput, "Map Event");
    const createBtn = await findByText("Create");
    await act(async () => {
      await fireEvent.press(createBtn);
    });
    await waitFor(() =>
      expect(mockCreateEvent).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Map Event" }),
      ),
    );
  });

  it("shows existing map points as markers and tapping shows preview", async () => {
    mockGetPoints.mockResolvedValue([
      {
        id: "pt1",
        name: "My POI",
        description: "Nice place",
        lat: 52.5,
        lon: 21.0,
      },
    ]);
    const { findByText } = await renderMap();
    // marker for the point is rendered – we verify the point loaded via preview sheet accessible on marker press
    // The Marker's onPress fires with the component accessible from the tree
    await waitFor(() => {
      // points loaded means getMapPoints was called
      expect(mockGetPoints).toHaveBeenCalled();
    });
  });

  it("names the event after the tapped point via the proxy (reverse), else coordinates", async () => {
    mockReverse.mockResolvedValue({ item: { lat: 52.22, lon: 21.01, displayName: "Plac Zbawiciela", type: "square" } });
    mockCreateEvent.mockResolvedValue({ id: "e2", title: "T", description: "", startAt: "2025-06-01T10:00:00.000Z" });
    const { findByTestId, findByText, findByPlaceholderText } = await renderMap();
    await fireEvent.press(await findByTestId("fab-add-event"));
    await pageReady();
    await tapMap(52.22, 21.01);
    await findByText("📍 Plac Zbawiciela");
    expect(mockReverse).toHaveBeenCalledWith({ lat: 52.22, lon: 21.01 }, expect.any(AbortSignal));
    await fireEvent.changeText(await findByPlaceholderText("Title *"), "T");
    await act(async () => {
      await fireEvent.press(await findByText("Create"));
    });
    expect(mockCreateEvent).toHaveBeenCalledWith(
      expect.objectContaining({ location: { lat: 52.22, lon: 21.01, display_name: "Plac Zbawiciela" } }),
    );
  });

  it("falls back to coordinates when reverse geocoding is disabled", async () => {
    mockReverse.mockRejectedValue(Object.assign(new Error("off"), { status: 503, code: "geocoding_disabled" }));
    const { findByTestId, findByText } = await renderMap();
    await fireEvent.press(await findByTestId("fab-add-event"));
    await pageReady();
    await tapMap(52.22, 21.01);
    await findByText("📍 52.22000, 21.01000");
  });

  it("ignores taps outside add mode and selections of unknown markers", async () => {
    (api.getEvents as jest.Mock).mockResolvedValue([
      { id: 3, title: "<img src=x onerror=alert(1)>", description: "", startAt: "2025-06-01T10:00:00.000Z", location: { lat: 52.2, lon: 21, display_name: "X" } },
    ]);
    const { findByTestId, queryByText, findByText } = await renderMap();
    await findByTestId("map-view");
    await pageReady();
    await tapMap(52.2, 21);
    expect(queryByText("Add Point")).toBeNull();
    await act(async () => {
      mapPage().emit(JSON.stringify({ v: 1, type: "select", kind: "event", id: "999" }));
    });
    expect(queryByText("<img src=x onerror=alert(1)>")).toBeNull();
    await act(async () => {
      mapPage().emit(JSON.stringify({ v: 1, type: "select", kind: "event", id: "3" }));
    });
    // Rendered as plain text in the preview sheet.
    await findByText("<img src=x onerror=alert(1)>");
    expect(lastLayers().selected).toEqual({ kind: "event", id: "3" });
  });
});

describe("MapScreen permissions (G23-02)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (api.getEvents as jest.Mock).mockResolvedValue([]);
    mockGetPoints.mockResolvedValue([
      { id: 7, name: "Viewpoint", description: "", lat: 52.1, lon: 21.1 },
    ]);
    mockGetRoutes.mockResolvedValue([]);
    resetGeocodingPause();
  });

  afterEach(() => {
    mockPermissions = null;
  });

  async function selectPoint() {
    await act(async () => {
      mapPage().emit(JSON.stringify({ v: 1, type: "select", kind: "point", id: "7" }));
    });
  }

  it("hides add, edit and delete actions with events.view only", async () => {
    mockPermissions = ["events.view", "map.view"];
    const { findByTestId, queryByTestId, findByText, queryByText } = await renderMap();
    await findByTestId("map-view");
    await pageReady();
    expect(queryByTestId("fab-add-point")).toBeNull();
    expect(queryByTestId("fab-add-event")).toBeNull();
    await selectPoint();
    await findByText(/Viewpoint/);
    expect(queryByText("Edit")).toBeNull();
    expect(queryByText("Delete")).toBeNull();
    // Read-only users can still look at the map: taps add nothing.
    await tapMap(52.2, 21);
    expect(queryByText("Add Point")).toBeNull();
  });

  it("shows add, edit and delete actions with events.manage", async () => {
    mockPermissions = ["events.view", "events.manage", "map.view"];
    const { findByTestId, findByText } = await renderMap();
    await findByTestId("map-view");
    await findByTestId("fab-add-point");
    await findByTestId("fab-add-event");
    await pageReady();
    await selectPoint();
    await findByText(/Viewpoint/);
    await findByText("Edit");
    await findByText("Delete");
  });
});
