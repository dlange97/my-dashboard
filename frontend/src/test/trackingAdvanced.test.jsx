import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import TrackingPage from "../pages/tracking/TrackingPage";
import { ToastProvider } from "../components/ui";
import { mockViewport } from "./mocks/matchMedia";
import { axeComponent } from "./utils/axe";
import { createTestQueryClient } from "./utils/queryClient";

const auth = vi.hoisted(() => ({ permissions: [] }));
const apiMock = vi.hoisted(() => {
  const names = ["getTrackingMeta", "getTrackingTopics", "getTrackingTopic", "createTrackingTopic", "updateTrackingTopic", "deleteTrackingTopic", "runTrackingTopic",
    "getTrackingResults", "getTrackingRuns", "getTrackingPrices", "updateTrackingResult", "annotateTrackingResult", "markTrackingSeen", "createTodo", "createEvent"];
  return Object.fromEntries(names.map((name) => [name, vi.fn()]));
});
vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", instanceId: "inst-a" }, hasPermission: (p) => auth.permissions.includes(p) }),
}));

const ALL = ["tracking.view", "tracking.manage", "tracking.annotate", "integrations.manage", "events.manage", "todos.manage"];
const provider = (id, label, extra = {}) => ({ provider: id, label, paid: false, billable: false, configured: true, enabled: true, state: "ready", reason: null, retryAt: null, quota: null, ...extra });
const META = {
  enabled: true, maxTopics: 10,
  providers: [provider("gemini", "Gemini", { quota: { period: "day", used: 12, limit: 100 } }), provider("tavily", "Tavily")],
  budget: { limitUsd: 10, spentUsd: 0.5, reservedUsd: 0, month: "2026-12" },
  today: { mine: 1, mineLimit: 10, household: 2, householdLimit: 20, resetsAt: "2026-12-30T00:00:00+00:00" },
};
const RUN = { id: "r1", topicId: "t1", status: "succeeded", errorCode: null, provider: "gemini", attempts: [], foundCount: 3, newCount: 1, rejectedCount: 0, costUsd: 0, searchSuggestionsHtml: null, createdAt: "2026-12-28T08:00:00+00:00", finishedAt: "2026-12-28T08:00:10+00:00" };
const TOPIC = { id: "t1", type: "real_estate", name: "Flat in Wroclaw", filters: { city: "Wroclaw", deal: "sale", priceMax: 650000 }, schedule: "weekly", pausedReason: null, nextRunAt: null, lastRunAt: RUN.finishedAt, version: 1, newCount: 3, priceChangeCount: 0, lastRun: RUN };
const result = (id, extra = {}) => ({
  id, url: `https://www.olx.pl/${id}`, domain: "www.olx.pl", title: `Offer ${id}`, kind: "listing", price: 600000, currency: "PLN", areaM2: 50, rooms: 2, location: "Krzyki",
  publishedAt: null, provider: "tavily", state: "active", isNew: true, firstSeenAt: "2026-12-28T08:00:10+00:00", lastSeenAt: null, status: null, note: null,
  annotationVersion: 0, previousPrice: null, priceChangedAt: null, priceTrackable: true, ...extra,
});
const list = (items, extra = {}) => ({ items, listPages: [], counts: { new: items.length, all: items.length, saved: items.length, hidden: 0 }, total: items.length, page: 1, perPage: 100, ...extra });

function Address() {
  const location = useLocation();
  return <output data-testid="address">{location.pathname + location.search}</output>;
}
function open(path = "/tracking/t1") {
  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <Address />
          <Link to="/elsewhere">leave</Link>
          <Routes>
            {["/tracking", "/tracking/new", "/tracking/:topicId", "/tracking/:topicId/edit"].map((p) => <Route key={p} path={p} element={<TrackingPage />} />)}
            <Route path="*" element={<p>other screen</p>} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}
const heading = (name) => screen.findByRole("heading", { name });
const menuItem = async (user, title, name) => {
  await user.click(await screen.findByRole("button", { name: `More actions: ${title}` }));
  await user.click(await screen.findByRole("menuitem", { name }));
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mockViewport(1280);
  auth.permissions = ALL;
  apiMock.getTrackingMeta.mockResolvedValue(META);
  apiMock.getTrackingTopics.mockResolvedValue({ items: [TOPIC] });
  apiMock.getTrackingTopic.mockResolvedValue(TOPIC);
  apiMock.getTrackingResults.mockResolvedValue(list([result("a"), result("b", { price: 700000 }), result("c", { price: null })]));
  apiMock.markTrackingSeen.mockResolvedValue(null);
  apiMock.updateTrackingResult.mockResolvedValue({});
});

describe("overview", () => {
  const off = { ...META, enabled: false };

  it("tells an administrator how to switch tracking on and checks again without a reload", async () => {
    apiMock.getTrackingMeta.mockResolvedValueOnce(off);
    const user = userEvent.setup();
    const { container } = open("/tracking");
    expect(await screen.findByText(/TRACKING_ENABLED=1/, { selector: "div:not(details *) > p" })).toBeInTheDocument();
    expect(screen.getByText(/^docker compose up -d /)).toBeInTheDocument();
    expect(await axeComponent(container)).toHaveNoViolations();
    await user.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(screen.queryByText("Set up tracking")).not.toBeInTheDocument());
  });

  it("shows others a plain message without commands and file names (SR-ZA07)", async () => {
    auth.permissions = ["tracking.view", "tracking.annotate"];
    apiMock.getTrackingMeta.mockResolvedValue(off);
    const { container } = open("/tracking");
    expect(await screen.findByText(/an administrator can switch it on/i)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/docker|\.env|TRACKING_ENABLED/);
  });

  it("previews new results of at most 5 topics without marking them as seen", async () => {
    apiMock.getTrackingTopics.mockResolvedValue({ items: Array.from({ length: 7 }, (_, i) => ({ ...TOPIC, id: `t${i}`, name: `Topic ${i}` })) });
    const user = userEvent.setup();
    open("/tracking");
    await waitFor(() => expect(screen.getAllByText(/Offer a/)).toHaveLength(5));
    expect(apiMock.getTrackingResults).toHaveBeenCalledTimes(5);
    expect(apiMock.getTrackingResults.mock.calls[0][1]).toEqual({ view: "new", perPage: 3 });
    expect(screen.getByText("today 12 of 100 calls")).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "leave" }));
    expect(apiMock.markTrackingSeen).not.toHaveBeenCalled();
  });

  it("does not tell others why a key is not ready", async () => {
    auth.permissions = ["tracking.view"];
    apiMock.getTrackingMeta.mockResolvedValue({ ...META, providers: [provider("gemini", "Gemini", { state: "blocked" })] });
    open("/tracking");
    expect(await screen.findByText(/all keys have reached their limits or are unavailable/i)).toBeInTheDocument();
    expect(screen.getByText("Not ready")).toBeInTheDocument();
    expect(screen.queryByText("Paused after an error")).not.toBeInTheDocument();
  });

  it("names the earliest moment at which a key may work again", async () => {
    const at = (day) => `2027-03-${day}T08:00:00+00:00`;
    apiMock.getTrackingMeta.mockResolvedValue({ ...META, providers: [provider("gemini", "Gemini", { state: "quota_used", retryAt: at("20") }), provider("tavily", "Tavily", { state: "quota_used", retryAt: at("05") })] });
    open("/tracking");
    expect(await screen.findByText(/next chance:.*(5|05)/i)).not.toHaveTextContent("20,");
  });
});

describe("results of a topic", () => {
  it("filters without losing results of unknown price, keeps the filter in the address but not the text", async () => {
    const user = userEvent.setup();
    open();
    await heading("Offer b");
    await user.click(screen.getByRole("button", { name: "Filters" }));
    await user.type(screen.getByLabelText("Price to (PLN)"), "650000");
    expect(screen.queryByRole("heading", { name: "Offer b" })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Offer c" })).toBeInTheDocument();
    expect(screen.getByTestId("address")).toHaveTextContent("/tracking/t1?priceMax=650000");
    await user.type(screen.getByRole("searchbox"), "secret words");
    expect(screen.getByText("No result matches the filters")).toBeInTheDocument();
    expect(screen.getByTestId("address")).not.toHaveTextContent("secret");
    expect(JSON.stringify(localStorage)).not.toContain("secret");
  });

  it("marks results outside the criteria", async () => {
    open();
    await heading("Offer b");
    expect(screen.getAllByText("outside the criteria")).toHaveLength(1);
  });

  it("counts results as seen on leaving, unless a filter was on", async () => {
    const user = userEvent.setup();
    const first = open();
    await heading("Offer a");
    await user.click(screen.getByRole("link", { name: "leave" }));
    expect(apiMock.markTrackingSeen).toHaveBeenCalledWith("t1", "2026-12-28T08:00:10+00:00", "inst-a");
    first.unmount();
    apiMock.markTrackingSeen.mockClear();
    open("/tracking/t1?priceMax=650000");
    await heading("Offer a");
    await user.click(screen.getByRole("link", { name: "leave" }));
    expect(apiMock.markTrackingSeen).not.toHaveBeenCalled();
  });

  it("sorts the table with the keyboard and keeps the focus on the header", async () => {
    const user = userEvent.setup();
    const { container } = open();
    await heading("Offer a");
    await user.click(screen.getByRole("button", { name: "Table" }));
    expect(localStorage.getItem("tracking_layout")).toBe("table");
    const price = screen.getByRole("button", { name: "Price" });
    price.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("columnheader", { name: /^Price$/ })).toHaveAttribute("aria-sort", "ascending");
    expect(price).toHaveFocus();
    expect(screen.getAllByRole("row").slice(1).map((row) => within(row).getByText(/^Offer .$/, { selector: "strong" }).textContent)).toEqual(["Offer a", "Offer b", "Offer c"]);
    expect(await axeComponent(container)).toHaveNoViolations();
  });

  it("has no table on a phone and opens the filters in a sheet", async () => {
    mockViewport(360);
    localStorage.setItem("tracking_layout", "table");
    const user = userEvent.setup();
    open();
    await heading("Offer a");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Table" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Filters" }));
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Show results (3)" })).toBeInTheDocument();
  });

  it("says that a long list is cut", async () => {
    apiMock.getTrackingResults.mockImplementation(async (_id, { page }) => list([result(`p${page}`)], { total: 420 }));
    open();
    expect(await screen.findByText(/Showing the newest 3 of 420/)).toBeInTheDocument();
    expect(apiMock.getTrackingResults).toHaveBeenCalledTimes(3);
  });

  it("hides with Undo and moves the focus to the next result", async () => {
    const user = userEvent.setup();
    open();
    await heading("Offer a");
    apiMock.getTrackingResults.mockResolvedValue(list([result("b"), result("c")]));
    await menuItem(user, "Offer a", "Hide");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Offer b" })).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(apiMock.updateTrackingResult.mock.calls).toEqual([["a", "hidden", "inst-a"], ["a", "active", "inst-a"]]);
  });

  it("compares 2 to 4 saved results and names the lowest price", async () => {
    apiMock.getTrackingResults.mockResolvedValue(list(["a", "b", "c", "d", "e"].map((id, i) => result(id, { state: "saved", price: i === 2 ? null : 600000 + i * 1000 }))));
    const user = userEvent.setup();
    open("/tracking/t1?view=saved");
    const pick = async (id) => user.click(await screen.findByRole("checkbox", { name: `Compare: Offer ${id}` }));
    await pick("a");
    expect(screen.getByRole("button", { name: "Compare" })).toBeDisabled();
    await pick("b");
    await pick("c");
    await pick("d");
    expect(screen.getByRole("checkbox", { name: "Compare: Offer e" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Compare" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("unknown")).toBeInTheDocument();
    expect(within(within(dialog).getByRole("row", { name: /^Price PLN/ })).getAllByText("lowest")).toHaveLength(1);
    expect(await axeComponent(dialog)).toHaveNoViolations();
  });
});

describe("status, note and price", () => {
  it("shows a note as plain text", async () => {
    apiMock.getTrackingResults.mockResolvedValue(list([result("a", { note: "<b>x</b>\nhttps://evil.example" })]));
    const { container } = open();
    expect(await screen.findByText(/<b>x<\/b>/)).toBeInTheDocument();
    expect(container.querySelector(".tracking-note b, .tracking-note a")).toBeNull();
  });

  it("keeps the text after a conflict and saves it against the new version", async () => {
    const user = userEvent.setup();
    open();
    await heading("Offer a");
    await menuItem(user, "Offer a", "Status and note");
    await user.type(screen.getByLabelText(/^Note/), "my text");
    apiMock.annotateTrackingResult.mockRejectedValueOnce(Object.assign(new Error("409"), { code: "version_conflict" })).mockResolvedValueOnce({});
    apiMock.getTrackingResults.mockResolvedValue(list([result("a", { note: "her text", annotationVersion: 1, state: "saved" })]));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/now saved: no status, note: her text/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Note/)).toHaveValue("my text");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(apiMock.annotateTrackingResult.mock.calls.map((call) => call[1])).toEqual([{ version: 0, note: "my text" }, { version: 1, note: "my text" }]);
  });

  it.each([
    ["a status set by the other person", { note: "my text" }, { status: "contacted" }, { version: 1, note: "my text" }],
    ["a note written by the other person", { status: "viewed" }, { note: "her text" }, { version: 1, status: "viewed" }],
  ])("does not undo %s after a conflict", async (_name, mine, hers, second) => {
    const user = userEvent.setup();
    apiMock.getTrackingResults.mockResolvedValue(list([result("a", { note: "old", status: "to_view" })]));
    open();
    await heading("Offer a");
    await menuItem(user, "Offer a", "Status and note");
    if (mine.note) {
      await user.clear(screen.getByLabelText(/^Note/));
      await user.type(screen.getByLabelText(/^Note/), mine.note);
    } else {
      await user.selectOptions(screen.getByLabelText("Status"), mine.status);
    }
    apiMock.annotateTrackingResult.mockRejectedValueOnce(Object.assign(new Error("409"), { code: "version_conflict" })).mockResolvedValueOnce({});
    apiMock.getTrackingResults.mockResolvedValue(list([result("a", { note: "old", status: "to_view", state: "saved", annotationVersion: 1, ...hers })]));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/now saved:/i);
    expect(screen.getByLabelText("Status")).toHaveValue(mine.status ?? hers.status);
    expect(screen.getByLabelText(/^Note/)).toHaveValue(mine.note ?? hers.note);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(apiMock.annotateTrackingResult).toHaveBeenCalledTimes(2));
    expect(apiMock.annotateTrackingResult.mock.calls[1][1]).toEqual(second);
  });

  it("shows a price change and its history", async () => {
    apiMock.getTrackingResults.mockResolvedValue(list([result("a", { price: 615000, previousPrice: 639000, priceChangedAt: "2026-12-29T08:00:00+00:00" })]));
    apiMock.getTrackingPrices.mockResolvedValue({ items: [{ price: 615000, currency: "PLN", seenAt: "2026-12-29T08:00:00+00:00" }, { price: 639000, currency: "PLN", seenAt: "2026-12-28T08:00:00+00:00" }] });
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: /24,000 cheaper/ }));
    expect(await within(screen.getByRole("dialog")).findAllByRole("listitem")).toHaveLength(2);
  });

  it("is honest that a Gemini result has no price history", async () => {
    apiMock.getTrackingResults.mockResolvedValue(list([result("a", { priceTrackable: false })]));
    const user = userEvent.setup();
    open();
    await heading("Offer a");
    await menuItem(user, "Offer a", "Price history");
    expect(screen.getByText("Price changes cannot be tracked for this source.")).toBeInTheDocument();
    expect(apiMock.getTrackingPrices).not.toHaveBeenCalled();
  });
});

describe("planning", () => {
  const evil = result("a", { title: "<img src=x onerror=alert(1)> www.zly.example [klik](javascript:alert(1))", url: "javascript:alert(1)", note: "CANARY" });

  it("fills the event form with plain text and saves nothing by itself (SR-ZA01, ZA06)", async () => {
    apiMock.getTrackingResults.mockResolvedValue(list([evil]));
    const user = userEvent.setup();
    const { container } = open();
    await heading(/onerror/);
    await menuItem(user, evil.title, "Plan a viewing");
    const dialog = await screen.findByRole("dialog", {}, { timeout: 5000 });
    const values = [...dialog.querySelectorAll("input, textarea")].map((field) => field.value).join("\n");
    expect(values).toContain("Viewing: <img");
    expect(values).not.toMatch(/zly\.example|javascript:|CANARY/);
    expect(container.ownerDocument.querySelector("img[src='x']")).toBeNull();
    expect(apiMock.createEvent).not.toHaveBeenCalled();
    expect(screen.getByTestId("address")).toHaveTextContent(/^\/tracking\/t1$/);
  });

  it("creates a task only after Save", async () => {
    apiMock.createTodo.mockResolvedValue({ id: 5, text: "x" });
    const user = userEvent.setup();
    open();
    await heading("Offer a");
    await menuItem(user, "Offer a", "Add a task");
    expect(await screen.findByLabelText("Task")).toHaveValue("Call: Offer a (www.olx.pl)");
    expect(apiMock.createTodo).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(apiMock.createTodo).toHaveBeenCalledWith({ text: "Call: Offer a (www.olx.pl)", dueDate: null }));
  });
});

describe("permissions (SR-ZA10)", () => {
  it("lets a household member annotate but not run or edit", async () => {
    auth.permissions = ["tracking.view", "tracking.annotate"];
    const user = userEvent.setup();
    open();
    await heading("Offer a");
    expect(screen.getAllByRole("button", { name: /☆ Save/ })).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /^(Check now|Criteria|More: topic)$/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "More actions: Offer a" }));
    expect(screen.getAllByRole("menuitem").map((x) => x.textContent)).toEqual(["Status and note", "Price history", "Hide"]);
  });

  it("leaves a viewer only filters and comparison", async () => {
    auth.permissions = ["tracking.view"];
    apiMock.getTrackingResults.mockResolvedValue(list([result("a", { state: "saved" })]));
    open("/tracking/t1?view=saved");
    await heading("Offer a");
    expect(screen.queryByRole("button", { name: /[☆★]|^hide$|check now|criteria/i })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Compare: Offer a" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Filters" })).toBeInTheDocument();
  });

  it("does not show the criteria form to others", async () => {
    auth.permissions = ["tracking.view", "tracking.annotate"];
    open("/tracking/t1/edit");
    await heading("Offer a");
    expect(screen.queryByLabelText(/City/)).not.toBeInTheDocument();
  });
});

describe("checks and criteria", () => {
  it("explains a check that waits too long", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-28T08:01:00Z") });
    try {
      apiMock.getTrackingTopic.mockResolvedValue({ ...TOPIC, lastRun: { ...RUN, status: "queued", finishedAt: null } });
      open();
      expect(await screen.findByText(/Searching the web/)).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(61000));
      expect(screen.getByText(/tracking-worker/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says why a check failed", async () => {
    apiMock.getTrackingTopic.mockResolvedValue({ ...TOPIC, lastRun: { ...RUN, status: "failed", errorCode: "interrupted" } });
    open();
    expect(await screen.findByText("The check was interrupted. Try again.")).toBeInTheDocument();
  });

  it("says why Check now is off when the daily limit is used up", async () => {
    apiMock.getTrackingMeta.mockResolvedValue({ ...META, today: { ...META.today, mine: 10 } });
    open();
    await heading("Offer a");
    const button = screen.getByRole("button", { name: "Check now" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/daily limit/i);
  });

  it("pages the history of checks", async () => {
    const run = (i) => ({ ...RUN, id: `r${i}`, trigger: "manual" });
    apiMock.getTrackingRuns.mockImplementation(async (_id, { page }) => ({ items: page === 1 ? Array.from({ length: 20 }, (_, i) => run(i)) : [run(21)], total: 21, page, perPage: 20 }));
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "Check history" }));
    const dialog = screen.getByRole("dialog");
    expect(await within(dialog).findAllByText("by hand")).toHaveLength(20);
    await user.click(within(dialog).getByRole("button", { name: "Next" }));
    await waitFor(() => expect(within(dialog).getAllByText("by hand")).toHaveLength(1));
  });

  it("keeps the values of the criteria after a conflict", async () => {
    apiMock.updateTrackingTopic.mockRejectedValueOnce(Object.assign(new Error("409"), { code: "version_conflict" })).mockResolvedValueOnce(TOPIC);
    const user = userEvent.setup();
    open("/tracking/t1/edit");
    const city = await screen.findByLabelText(/City/);
    await user.clear(city);
    await user.type(city, "Opole");
    apiMock.getTrackingTopic.mockResolvedValue({ ...TOPIC, version: 7 });
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/someone changed this topic/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/City/)).toHaveValue("Opole");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Criteria saved. The results stayed.")).toBeInTheDocument();
    expect(apiMock.updateTrackingTopic.mock.calls.map((call) => call[1].version)).toEqual([1, 7]);
  });

  it("saves a topic without promising a search while tracking is off", async () => {
    apiMock.getTrackingMeta.mockResolvedValue({ ...META, enabled: false });
    const user = userEvent.setup();
    open("/tracking/new");
    await user.click(await screen.findByRole("button", { name: /real estate/i }));
    expect(await screen.findByRole("button", { name: "Save topic" })).toBeInTheDocument();
  });
});
