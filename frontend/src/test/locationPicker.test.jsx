import React, { useState } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import LocationPicker from "../components/events/LocationPicker";
import EventForm from "../components/events/EventForm";
import { ApiError } from "../api/api";
import { GEOCODE_MAX_PER_MINUTE } from "../hooks/useGeocodeSuggestions";
import { axeComponent } from "./utils/axe";

const { apiMock, authMock } = vi.hoisted(() => ({
  apiMock: { geocodeSearch: vi.fn() },
  authMock: { permissions: ["events.manage"] },
}));

vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ hasPermission: (p) => authMock.permissions.includes(p) }),
}));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));

const result = (items, extra = {}) => ({
  items,
  attribution: "Dane © OpenStreetMap contributors, ODbL",
  attributionUrl: "https://www.openstreetmap.org/copyright",
  ...extra,
});
const WARSAW = { lat: 52.2297, lon: 21.0122, displayName: "Warszawa, mazowieckie", type: "city" };
const WARKA = { lat: 51.7833, lon: 21.1833, displayName: "Warka, mazowieckie", type: "town" };

function Harness({ initial = null, onChange = () => {} }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <label htmlFor="loc">Location</label>
      <LocationPicker
        id="loc"
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
      />
    </>
  );
}

const input = () => screen.getByLabelText("Location");
const type = (text) => fireEvent.change(input(), { target: { value: text } });
const wait = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Explicit search: type and press Enter (typing alone never sends anything). */
const search = (text) => {
  type(text);
  fireEvent.keyDown(input(), { key: "Enter" });
};

describe("LocationPicker (G2: suggestions through the proxy)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    apiMock.geocodeSearch.mockReset();
    apiMock.geocodeSearch.mockResolvedValue(result([WARSAW, WARKA]));
    authMock.permissions = ["events.manage"];
  });

  afterEach(() => {
    vi.useRealTimers();
    document.documentElement.dataset.theme = "";
  });

  it("never searches while typing; Enter and the button send one request each", async () => {
    render(<Harness />);
    for (const text of ["W", "Wa", "War", "Wars"]) {
      type(text);
      await wait(1000);
    }
    expect(apiMock.geocodeSearch).not.toHaveBeenCalled();
    fireEvent.keyDown(input(), { key: "Enter" });
    await wait(0);
    expect(apiMock.geocodeSearch).toHaveBeenCalledTimes(1);
    expect(apiMock.geocodeSearch).toHaveBeenCalledWith({ q: "Wars", lang: "en" }, expect.any(AbortSignal));
    expect(screen.getByRole("option", { name: "Warszawa, mazowieckie" })).toBeInTheDocument();
    expect(input()).toHaveAttribute("aria-expanded", "true");
    type("Warka");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Search address" }));
    await wait(0);
    expect(apiMock.geocodeSearch).toHaveBeenCalledTimes(2);
  });

  it("does not search below 3 characters or 2 letters/digits", async () => {
    render(<Harness />);
    for (const text of ["Wa", "a--", "   "]) search(text);
    await wait(500);
    expect(apiMock.geocodeSearch).not.toHaveBeenCalled();
  });

  it("cuts the query to 100 characters without control characters", async () => {
    render(<Harness />);
    search(`ul.\tTestowa\u202E ${"x".repeat(200)}`);
    await wait(0);
    const { q } = apiMock.geocodeSearch.mock.calls[0][0];
    expect(Array.from(q)).toHaveLength(100);
    expect(q.startsWith("ul. Testowa x")).toBe(true);
    expect(q).not.toMatch(/[\n\u202E]/);
  });

  it("answers a repeated text from the cache", async () => {
    render(<Harness />);
    search("Wars");
    await wait(0);
    search("Warsz");
    await wait(0);
    search("Wars");
    await wait(0);
    expect(apiMock.geocodeSearch).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("option", { name: "Warszawa, mazowieckie" })).toBeInTheDocument();
  });

  it("aborts the request in flight and ignores its late answer", async () => {
    const pending = [];
    apiMock.geocodeSearch.mockImplementation(
      ({ q }, signal) => new Promise((resolve) => pending.push({ q, signal, resolve })),
    );
    render(<Harness />);
    search("War");
    type("Warka");
    expect(pending[0].signal.aborted).toBe(true);
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(pending).toHaveLength(2);
    // answers in reverse order: the newer one first, the stale one last
    await act(async () => pending[1].resolve(result([WARKA])));
    await act(async () => pending[0].resolve(result([WARSAW])));
    expect(screen.getByRole("option", { name: "Warka, mazowieckie" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Warszawa, mazowieckie" })).toBeNull();
  });

  it(`sends at most ${GEOCODE_MAX_PER_MINUTE} requests a minute`, async () => {
    render(<Harness />);
    for (let i = 0; i < GEOCODE_MAX_PER_MINUTE + 1; i += 1) {
      search(`Miasto ${i}`);
      await wait(0);
    }
    expect(apiMock.geocodeSearch).toHaveBeenCalledTimes(GEOCODE_MAX_PER_MINUTE);
    expect(screen.getByRole("status")).toHaveTextContent(/Too many searches/);
    // the field keeps working as plain text
    expect(input()).toHaveValue(`Miasto ${GEOCODE_MAX_PER_MINUTE}`);
    await wait(60_000);
    search("Gdańsk");
    await wait(0);
    expect(apiMock.geocodeSearch).toHaveBeenCalledTimes(GEOCODE_MAX_PER_MINUTE + 1);
  });

  it("429: pauses for Retry-After and never retries on its own", async () => {
    apiMock.geocodeSearch.mockRejectedValueOnce(
      new ApiError({ status: 429, code: "rate_limited", message: "Too many", retryAfter: 20 }),
    );
    render(<Harness />);
    search("Wars");
    await wait(0);
    expect(screen.getByRole("status")).toHaveTextContent("Too many searches. Suggestions are paused for 20 s");
    search("Warsz");
    await wait(10_000);
    expect(apiMock.geocodeSearch).toHaveBeenCalledTimes(1);
    await wait(15_000);
    expect(apiMock.geocodeSearch).toHaveBeenCalledTimes(1); // no automatic retry after the pause
    expect(screen.getByRole("status")).toHaveTextContent("");
    search("Warsza");
    await wait(0);
    expect(apiMock.geocodeSearch).toHaveBeenCalledTimes(2);
  });

  it("503 geocoding_unavailable: short notice, pause for Retry-After", async () => {
    apiMock.geocodeSearch.mockRejectedValueOnce(
      new ApiError({ status: 503, code: "geocoding_unavailable", message: "Unavailable", retryAfter: 5 }),
    );
    render(<Harness />);
    search("Wars");
    await wait(0);
    expect(screen.getByRole("status")).toHaveTextContent(/unavailable for 5 s\. You can type the location yourself/);
    search("Warsz");
    await wait(1000);
    expect(apiMock.geocodeSearch).toHaveBeenCalledTimes(1);
    await wait(5000);
    search("Warsza");
    await wait(0);
    expect(apiMock.geocodeSearch).toHaveBeenCalledTimes(2);
  });

  it("503 geocoding_disabled: manual input for good, typed text is the location name", async () => {
    apiMock.geocodeSearch.mockRejectedValue(
      new ApiError({ status: 503, code: "geocoding_disabled", message: "Disabled" }),
    );
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    search("Wars");
    await wait(0);
    expect(screen.getByRole("status")).toHaveTextContent("Address suggestions are off. Type the location yourself.");
    search("Warszawa, ul. Długa 5");
    await wait(120_000);
    search("Kraków, Rynek");
    await wait(0);
    expect(apiMock.geocodeSearch).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith({ display_name: "Kraków, Rynek", lat: null, lon: null });
  });

  it("without events.manage: plain text field, no suggestions, no requests", async () => {
    authMock.permissions = ["events.view"];
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    expect(screen.queryByRole("combobox")).toBeNull();
    search("Warszawa");
    await wait(1000);
    expect(apiMock.geocodeSearch).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onChange).toHaveBeenLastCalledWith({ display_name: "Warszawa", lat: null, lon: null });
  });

  it("renders displayName and attribution as text only (XSS)", async () => {
    const payload = '<img src=x onerror="window.__xss=1">Kraków';
    apiMock.geocodeSearch.mockResolvedValue(
      result([{ ...WARSAW, displayName: payload }], {
        attribution: '<b onmouseover="x()">OSM</b>',
        attributionUrl: "javascript:alert(1)",
      }),
    );
    const { container } = render(<Harness />);
    search("Krak");
    await wait(0);
    expect(screen.getByRole("option")).toHaveTextContent(payload);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(window.__xss).toBeUndefined();
    const link = screen.getByRole("link", { name: '<b onmouseover="x()">OSM</b>' });
    expect(link).toHaveAttribute("href", "https://www.openstreetmap.org/copyright");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("drops items with invalid coordinates", async () => {
    apiMock.geocodeSearch.mockResolvedValue(
      result([{ ...WARSAW, lat: "NaN" }, { ...WARKA, lon: 500 }, { ...WARKA, displayName: ["x"] }, WARKA]),
    );
    render(<Harness />);
    search("Wark");
    await wait(0);
    expect(screen.getAllByRole("option")).toHaveLength(1);
  });

  it("shows the ODbL attribution with a link next to the list", async () => {
    render(<Harness />);
    search("Wars");
    await wait(0);
    expect(screen.getByRole("link", { name: "Dane © OpenStreetMap contributors, ODbL" })).toHaveAttribute(
      "href",
      "https://www.openstreetmap.org/copyright",
    );
  });

  it("keyboard: ↓/↑ move, Enter picks with coordinates, Esc closes without leaving the dialog", async () => {
    const onChange = vi.fn();
    const onOuterKey = vi.fn();
    render(
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions
      <div onKeyDown={onOuterKey}>
        <Harness onChange={onChange} />
      </div>,
    );
    search("War");
    await wait(0);
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "ArrowUp" });
    const first = screen.getByRole("option", { name: "Warszawa, mazowieckie" });
    expect(first).toHaveAttribute("aria-selected", "true");
    expect(input()).toHaveAttribute("aria-activedescendant", first.id);
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith({ display_name: "Warszawa, mazowieckie", lat: 52.2297, lon: 21.0122 });
    expect(input()).toHaveValue("Warszawa, mazowieckie");
    expect(input()).toHaveAttribute("aria-expanded", "false");

    search("Wark");
    await wait(0);
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(onOuterKey.mock.calls.some(([e]) => e.key === "Escape")).toBe(false);
  });

  it("typing after a pick keeps the coordinates (GEO-P13); clearing removes the location", async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} initial={{ display_name: "Współrzędne: 50.06000, 19.94000", lat: 50.06, lon: 19.94 }} />);
    type("Dom\tbabci\u0007\u202E ");
    expect(onChange).toHaveBeenLastCalledWith({ display_name: "Dom babci", lat: 50.06, lon: 19.94 });
    type("");
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("renaming a located place says the map point stays and offers to remove it (G23-06)", async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} initial={{ display_name: "Rynek, Kraków", lat: 50.06, lon: 19.94 }} />);
    expect(screen.queryByText(/The map point stays/)).toBeNull();
    type("Dom babci");
    expect(screen.getByText("The map point stays where it was (50.06000, 19.94000). Remove it if the new name is a different place.")).toBeInTheDocument();
    // back to the original name: nothing to warn about
    type("Rynek, Kraków");
    expect(screen.queryByText(/The map point stays/)).toBeNull();
    type("Gdańsk");
    fireEvent.click(screen.getByRole("button", { name: "Remove map point" }));
    expect(onChange).toHaveBeenLastCalledWith({ display_name: "Gdańsk", lat: null, lon: null });
    expect(screen.queryByText(/The map point stays/)).toBeNull();
    expect(input()).toHaveFocus();
    expect(input()).toHaveValue("Gdańsk");
  });

  it("no note for a picked suggestion or a place without coordinates", async () => {
    render(<Harness />);
    search("Wars");
    await wait(0);
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(screen.queryByText(/The map point stays/)).toBeNull();
    type("");
    type("Dom");
    expect(screen.queryByText(/The map point stays/)).toBeNull();
  });

  it.each(["light", "dark"])("has no axe violations with the map point note (%s theme)", async (theme) => {
    document.documentElement.dataset.theme = theme;
    const { container } = render(<Harness initial={{ display_name: "Rynek", lat: 50.06, lon: 19.94 }} />);
    type("Dom");
    vi.useRealTimers();
    expect(await axeComponent(container)).toHaveNoViolations();
  }, 20_000);

  it("limits the typed name to 255 characters", async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    expect(input()).toHaveAttribute("maxLength", "255");
    type("a".repeat(400));
    expect(onChange.mock.lastCall[0].display_name).toHaveLength(255);
  });

  it.each(["light", "dark"])("has no axe violations with open suggestions (%s theme)", async (theme) => {
    document.documentElement.dataset.theme = theme;
    const { container } = render(<Harness />);
    search("Wars");
    await wait(0);
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    vi.useRealTimers();
    expect(await axeComponent(container)).toHaveNoViolations();
  }, 20_000);

  it.each(["light", "dark"])("has no axe violations in manual mode (%s theme)", async (theme) => {
    document.documentElement.dataset.theme = theme;
    apiMock.geocodeSearch.mockRejectedValue(new ApiError({ status: 503, code: "geocoding_disabled", message: "off" }));
    const { container } = render(<Harness />);
    search("Wars");
    await wait(0);
    vi.useRealTimers();
    expect(await axeComponent(container)).toHaveNoViolations();
  }, 20_000);
});

describe("EventForm location on save (GEO-28)", () => {
  beforeEach(() => {
    apiMock.geocodeSearch.mockReset();
    authMock.permissions = ["events.manage"];
  });

  it("sends at most 255 characters without control characters, also for an old event", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const legacy = `Stara nazwa\u202E\n${"ż".repeat(400)}`;
    render(
      <EventForm
        initial={{ id: 1, title: "Spotkanie", startAt: "2030-01-01T10:00:00", location: { display_name: legacy, lat: "50.1", lon: "19.9" } }}
        onSave={onSave}
        onCancel={() => {}}
      />,
    );
    await act(async () => {
      fireEvent.submit(document.getElementById("event-form"));
    });
    const { location } = onSave.mock.calls[0][0];
    expect(Array.from(location.display_name)).toHaveLength(255);
    expect(location.display_name).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    expect(location).toMatchObject({ lat: 50.1, lon: 19.9 });
  });

  it("sends null for an empty location", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <EventForm
        initial={{ id: 1, title: "Spotkanie", startAt: "2030-01-01T10:00:00", location: { display_name: "  ", lat: null, lon: null } }}
        onSave={onSave}
        onCancel={() => {}}
      />,
    );
    await act(async () => {
      fireEvent.submit(document.getElementById("event-form"));
    });
    expect(onSave.mock.calls[0][0].location).toBeNull();
  });
});

describe("EventForm times", () => {
  beforeEach(() => {
    authMock.permissions = ["events.manage"];
  });

  it("shows local time and sends the instant with a zone, without shifting it", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const startAt = "2030-06-10T10:00:00+00:00";
    render(<EventForm initial={{ id: 1, title: "Spotkanie", startAt, location: null }} onSave={onSave} onCancel={() => {}} />);
    const local = new Date(startAt);
    const time = `${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`;
    expect(screen.getByLabelText(/Start time/)).toHaveValue(time);
    await act(async () => {
      fireEvent.submit(document.getElementById("event-form"));
    });
    expect(onSave.mock.calls[0][0].startAt).toBe("2030-06-10T10:00:00.000Z");
  });
});
