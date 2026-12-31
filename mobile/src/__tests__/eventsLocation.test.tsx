/**
 * G3: event location on mobile. Suggestions come from the proxy and change
 * the coordinates only when picked (GEO-P13), names render as text, the
 * disabled proxy falls back to manual entry, and "open in maps" carries the
 * coordinates only (K25).
 */
import React from "react";
import { Linking } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import EventsScreen from "../screens/EventsScreen";
import { ApiError } from "../api/errors";

jest.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1" }, hasPermission: () => true }),
}));
jest.mock("../context/TranslationContext", () => ({
  useTranslation: () => ({ t: (_: string, fallback: string) => fallback, locale: "pl" }),
}));
jest.mock("../hooks/useDeleteWithUndo", () => ({
  useDeleteWithUndo: () => jest.fn(),
  fillTemplate: (s: string) => s,
}));
jest.mock("../api/api", () => ({
  __esModule: true,
  default: {
    getEvents: jest.fn(),
    createEvent: jest.fn(),
    updateEvent: jest.fn(),
    geocodeSearch: jest.fn(),
    geocodeReverse: jest.fn(),
    getShareableUsers: jest.fn().mockResolvedValue([]),
  },
}));

import api from "../api/api";

const search = api.geocodeSearch as jest.Mock;
const reverse = api.geocodeReverse as jest.Mock;
const createEvent = api.createEvent as jest.Mock;

const EVENT = {
  id: "5",
  title: "Spotkanie <x>",
  description: "",
  startAt: "2026-12-30T10:00:00",
  endAt: null,
  ownerId: "u1",
  location: { lat: 52.2296756, lon: 21.0122287, display_name: "Pałac Kultury" },
};

async function tick(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

async function openNewForm() {
  await render(<EventsScreen />);
  await tick(0);
  await fireEvent.press(screen.getByText("＋ Add Event"));
  await tick(0);
}

describe("event location (mobile)", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    (api.getEvents as jest.Mock).mockResolvedValue([EVENT]);
    reverse.mockResolvedValue({ item: null });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it("opens the maps app with coordinates only, without the title", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await render(<EventsScreen />);
    await tick(0);
    await fireEvent.press(screen.getByText("Spotkanie <x>"));
    await fireEvent.press(screen.getByTestId("event-open-in-maps"));
    expect(open).toHaveBeenCalledTimes(1);
    const url = open.mock.calls[0][0];
    expect(url).toMatch(/^(geo:|maps:)[-0-9.,?=a-z]+$/);
    expect(url).not.toMatch(/Spotkanie|Pa/);
    expect(url).toContain("52.229676,21.012229");
    open.mockRestore();
  });

  it("searches only on submit and changes coordinates only when one is picked", async () => {
    search.mockResolvedValue({
      items: [{ lat: 54.35, lon: 18.65, displayName: "<img src=x onerror=alert(1)> Gdańsk", type: "city" }],
      attribution: "Dane © OpenStreetMap contributors, ODbL",
      attributionUrl: "https://www.openstreetmap.org/copyright",
    });
    await openNewForm();
    await fireEvent.changeText(screen.getByTestId("location-search-input"), "Gdańsk");
    await tick(2000);
    expect(search).not.toHaveBeenCalled();
    await fireEvent(screen.getByTestId("location-search-input"), "submitEditing");
    await tick(0);
    expect(search).toHaveBeenCalledWith({ q: "Gdańsk", lang: "pl" }, expect.any(AbortSignal));

    // The suggestion is plain text; the coordinates are still empty.
    expect(screen.getByText("<img src=x onerror=alert(1)> Gdańsk")).toBeTruthy();
    expect(screen.getByText("Dane © OpenStreetMap contributors, ODbL")).toBeTruthy();
    expect(screen.getByPlaceholderText("52.2297").props.value).toBe("");
    expect(screen.getByPlaceholderText("21.0122").props.value).toBe("");

    await fireEvent.press(screen.getByLabelText("<img src=x onerror=alert(1)> Gdańsk"));
    expect(screen.getByPlaceholderText("52.2297").props.value).toBe("54.35");
    expect(screen.getByPlaceholderText("21.0122").props.value).toBe("18.65");
    expect(screen.getByTestId("location-search-input").props.value).toBe("<img src=x onerror=alert(1)> Gdańsk");
    // Picking does not start another search for the picked name.
    await tick(1000);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it("falls back to manual entry when geocoding is disabled (503 geocoding_disabled)", async () => {
    search.mockRejectedValue(new ApiError({ status: 503, code: "geocoding_disabled", message: "off" }));
    createEvent.mockResolvedValue({ ...EVENT, id: "6" });
    await openNewForm();
    await fireEvent.changeText(screen.getByPlaceholderText("Event title"), "Piknik");
    await fireEvent.changeText(screen.getAllByPlaceholderText("YYYY-MM-DD")[0], "2026-12-31");
    await fireEvent.changeText(screen.getByTestId("location-search-input"), "Park Skaryszewski");
    await fireEvent.press(screen.getByTestId("location-search-button"));
    await tick(0);
    expect(screen.getByText(/Address suggestions are turned off/)).toBeTruthy();
    await fireEvent.changeText(screen.getByPlaceholderText("52.2297"), "52.2441");
    await fireEvent.changeText(screen.getByPlaceholderText("21.0122"), "21.0567");
    await fireEvent.changeText(screen.getByTestId("location-search-input"), "Park Skaryszewski, wejście");
    await tick(1000);
    expect(search).toHaveBeenCalledTimes(1); // no more requests once disabled
    await act(async () => {
      await fireEvent.press(screen.getByText("Add Event"));
    });
    expect(createEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        location: { lat: 52.2441, lon: 21.0567, display_name: "Park Skaryszewski, wejście" },
      }),
    );
  });

  it("saves a cleaned display_name: no control characters, at most 255 code points (G23-03)", async () => {
    search.mockRejectedValue(new ApiError({ status: 503, code: "geocoding_disabled", message: "off" }));
    createEvent.mockResolvedValue({ ...EVENT, id: "7" });
    await openNewForm();
    await fireEvent.changeText(screen.getByPlaceholderText("Event title"), "Piknik");
    await fireEvent.changeText(screen.getAllByPlaceholderText("YYYY-MM-DD")[0], "2026-12-31");
    await fireEvent.changeText(screen.getByPlaceholderText("52.2297"), "52.2441");
    await fireEvent.changeText(screen.getByPlaceholderText("21.0122"), "21.0567");
    await fireEvent.changeText(screen.getByTestId("location-search-input"), "Park\u0000\nSkaryszewski\u202e " + "x".repeat(300));
    await act(async () => {
      await fireEvent.press(screen.getByText("Add Event"));
    });
    const saved = createEvent.mock.calls[0][0].location.display_name as string;
    expect(saved.startsWith("Park Skaryszewski xxx")).toBe(true);
    expect(Array.from(saved)).toHaveLength(255);
    // eslint-disable-next-line no-control-regex
    expect(/[\u0000-\u001f\u202e]/.test(saved)).toBe(false);
  });

  it("does not search when an existing event is opened for editing", async () => {
    await render(<EventsScreen />);
    await tick(0);
    await fireEvent.press(screen.getByText("✏️"));
    await tick(2000);
    expect(screen.getByTestId("location-search-input").props.value).toBe("Pałac Kultury");
    expect(search).not.toHaveBeenCalled();
  });
});

describe("event location without coordinates (mobile)", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    (api.getEvents as jest.Mock).mockResolvedValue([]);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it("keeps the typed place name and sends the start with a zone", async () => {
    createEvent.mockResolvedValue({ ...EVENT, id: "8" });
    await openNewForm();
    await fireEvent.changeText(screen.getByPlaceholderText("Event title"), "Piknik");
    await fireEvent.changeText(screen.getAllByPlaceholderText("YYYY-MM-DD")[0], "2026-12-31");
    await fireEvent.changeText(screen.getByTestId("location-search-input"), "U babci");
    await act(async () => {
      await fireEvent.press(screen.getByText("Add Event"));
    });
    expect(createEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        location: { lat: null, lon: null, display_name: "U babci" },
        startAt: new Date(2026, 11, 31).toISOString(),
      }),
    );
    expect(search).not.toHaveBeenCalled();
  });
});
