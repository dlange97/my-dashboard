import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import TrackingPage from "../pages/tracking/TrackingPage";
import AiKeyOrder from "../components/settings/AiKeyOrder";
import { ToastProvider } from "../components/ui";
import { filtersFromForm, emptyForm, safeHref } from "../utils/tracking";
import { mockViewport } from "./mocks/matchMedia";
import { axeComponent } from "./utils/axe";
import { createTestQueryClient } from "./utils/queryClient";

const auth = vi.hoisted(() => ({ permissions: [] }));
const apiMock = vi.hoisted(() => ({
  getTrackingMeta: vi.fn(),
  getTrackingSettings: vi.fn(),
  saveTrackingSettings: vi.fn(),
  saveAiIntegration: vi.fn(),
  getTrackingTopics: vi.fn(),
  getTrackingTopic: vi.fn(),
  createTrackingTopic: vi.fn(),
  updateTrackingTopic: vi.fn(),
  deleteTrackingTopic: vi.fn(),
  runTrackingTopic: vi.fn(),
  getTrackingResults: vi.fn(),
  updateTrackingResult: vi.fn(),
  markTrackingSeen: vi.fn(),
}));

vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u1", instanceId: "inst-a" }, hasPermission: (p) => auth.permissions.includes(p) }),
}));

const provider = (id, label, extra = {}) => ({ provider: id, label, paid: false, configured: true, enabled: true, state: "ready", reason: null, retryAt: null, ...extra });
const BUDGET = { limitUsd: 10, spentUsd: 0.5, reservedUsd: 0, month: "2026-12" };
const META = { enabled: true, providers: [provider("gemini", "Gemini"), provider("tavily", "Tavily")], budget: BUDGET, maxTopics: 10 };
const RUN = { id: "r1", topicId: "t1", status: "succeeded", errorCode: null, provider: "gemini", attempts: [], foundCount: 1, newCount: 1, rejectedCount: 0, costUsd: 0, searchSuggestionsHtml: null, createdAt: "2026-12-28T08:00:00+00:00", finishedAt: "2026-12-28T08:00:10+00:00" };
const TOPIC = { id: "t1", type: "real_estate", name: "Flat in Wroclaw", filters: { city: "Wroclaw", deal: "sale" }, schedule: "weekly", pausedReason: null, nextRunAt: "2027-01-04T08:00:00+00:00", lastRunAt: "2026-12-28T08:00:10+00:00", version: 1, newCount: 1, lastRun: RUN };
const ITEM = { id: "x1", url: "https://fake.example/offer", domain: "fake.example", title: "<img src=x onerror=alert(1)> flat", kind: "offer", price: 500000, currency: "PLN", areaM2: 50, rooms: 2, location: "Krzyki", publishedAt: null, provider: "gemini", state: "active", isNew: true, firstSeenAt: "2026-12-28T08:00:10+00:00" };
const RESULTS = { items: [ITEM], listPages: [], counts: { new: 1, all: 1, saved: 0, hidden: 0 }, total: 1, page: 1, perPage: 30 };

function renderAt(path, ui = <TrackingPage />) {
  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            {["/tracking", "/tracking/new", "/tracking/:topicId", "/tracking/:topicId/edit"].map((p) => (
              <Route key={p} path={p} element={ui} />
            ))}
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockViewport(1280);
  auth.permissions = ["tracking.view", "tracking.manage"];
  apiMock.getTrackingMeta.mockResolvedValue(META);
  apiMock.getTrackingTopics.mockResolvedValue({ items: [TOPIC] });
  apiMock.getTrackingTopic.mockResolvedValue(TOPIC);
  apiMock.getTrackingResults.mockResolvedValue(RESULTS);
  apiMock.markTrackingSeen.mockResolvedValue(null);
});

describe("tracking helpers", () => {
  it("links only https addresses", () => {
    expect(safeHref("https://a.pl/x")).toBe("https://a.pl/x");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("http://a.pl")).toBeNull();
  });

  it("builds property filters with numbers and word lists", () => {
    const form = { ...emptyForm("real_estate"), city: " Wroclaw ", priceMax: "700 000", areaMin: "45,5", excludeWords: "auction, share" };
    expect(filtersFromForm("real_estate", form)).toMatchObject({ city: "Wroclaw", priceMax: 700000, areaMin: 45.5, priceMin: null, excludeWords: ["auction", "share"] });
  });
});

describe("tracking screens", () => {
  it("shows found text as text and protects the source link", async () => {
    const { container } = renderAt("/tracking/t1");
    expect(await screen.findByRole("heading", { name: ITEM.title })).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
    const link = screen.getByRole("link", { name: /source.*fake\.example/i });
    expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow");
    expect(link).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(screen.getByText("unknown site")).toBeInTheDocument();
  });

  it("starts a check", async () => {
    apiMock.runTrackingTopic.mockResolvedValue({ ...RUN, status: "queued" });
    const user = userEvent.setup();
    renderAt("/tracking/t1");
    await user.click(await screen.findByRole("button", { name: "Check now" }));
    expect(apiMock.runTrackingTopic).toHaveBeenCalledWith("t1", "inst-a");
  });

  it("is read-only without tracking.manage", async () => {
    auth.permissions = ["tracking.view"];
    renderAt("/tracking/t1");
    await screen.findByRole("heading", { name: ITEM.title });
    expect(screen.queryByRole("button", { name: /check now|new topic|☆ save|^hide$|delete/i })).not.toBeInTheDocument();
  });

  it("says which keys ran out and until when", async () => {
    apiMock.getTrackingMeta.mockResolvedValue({
      ...META,
      providers: [provider("gemini", "Gemini", { state: "quota_used", retryAt: "2026-12-29T08:00:00+00:00" }), provider("tavily", "Tavily", { state: "blocked" })],
    });
    renderAt("/tracking/t1");
    expect(await screen.findByText(/the limits are used up\. next chance/i)).toBeInTheDocument();
    expect(screen.getByText(/limit used up/i)).toBeInTheDocument();
    expect(screen.getByText(/try again/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check now" })).toBeDisabled();
  });

  it("creates a weekly own topic from a template", async () => {
    apiMock.createTrackingTopic.mockResolvedValue({ ...TOPIC, id: "t2" });
    const user = userEvent.setup();
    renderAt("/tracking/new");
    expect(await screen.findByRole("button", { name: /used cars/i })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Public tenders" }));
    await user.click(screen.getByRole("button", { name: "Save and search" }));
    await waitFor(() => expect(apiMock.createTrackingTopic).toHaveBeenCalled());
    expect(apiMock.createTrackingTopic.mock.calls[0][0]).toMatchObject({ type: "custom", name: "Public tenders", schedule: "weekly" });
  });

  it("asks for the city before sending a property topic", async () => {
    const user = userEvent.setup();
    renderAt("/tracking/new");
    await user.click(await screen.findByRole("button", { name: /real estate/i }));
    await user.click(screen.getByRole("button", { name: "Save and search" }));
    expect(screen.getAllByText("This field is required.")).toHaveLength(2);
    expect(apiMock.createTrackingTopic).not.toHaveBeenCalled();
  });

  it("has no axe violations", async () => {
    const { container } = renderAt("/tracking/t1");
    await screen.findByRole("heading", { name: ITEM.title });
    expect(await axeComponent(container)).toHaveNoViolations();
  });
});

describe("order of the keys", () => {
  const SETTINGS = { providers: [provider("gemini", "Gemini"), provider("tavily", "Tavily"), provider("openai", "ChatGPT", { paid: true, configured: false, enabled: false, state: "no_key" })], budget: BUDGET, maxLimitUsd: 50 };

  beforeEach(() => {
    apiMock.getTrackingSettings.mockResolvedValue(SETTINGS);
    apiMock.saveTrackingSettings.mockResolvedValue(SETTINGS);
    apiMock.saveAiIntegration.mockResolvedValue({});
  });

  it("moves a key with the keyboard and saves the new order", async () => {
    const user = userEvent.setup();
    renderAt("/tracking", <AiKeyOrder instanceId="inst-a" />);
    const up = await screen.findByRole("button", { name: "Move Tavily up" });
    up.focus();
    await user.keyboard("{Enter}");
    expect(apiMock.saveTrackingSettings).toHaveBeenCalledWith({ providerOrder: ["tavily", "gemini", "openai"], monthlyLimitUsd: 10 }, "inst-a");
  });

  it("switches a key off without deleting it", async () => {
    const user = userEvent.setup();
    renderAt("/tracking", <AiKeyOrder instanceId="inst-a" />);
    await user.click(await screen.findByRole("switch", { name: "Use Gemini" }));
    expect(apiMock.saveAiIntegration).toHaveBeenCalledWith("gemini", { enabled: false }, "inst-a");
  });

  it("marks a free account as billed", async () => {
    apiMock.getTrackingSettings.mockResolvedValue({ ...SETTINGS, providers: [provider("tavily", "Tavily", { billable: true })] });
    const user = userEvent.setup();
    renderAt("/tracking", <AiKeyOrder instanceId="inst-a" />);
    await user.click(await screen.findByRole("checkbox", { name: /Tavily: the account has billing on/ }));
    expect(apiMock.saveTrackingSettings).toHaveBeenCalledWith({ providerOrder: ["tavily"], monthlyLimitUsd: 10, billedProviders: ["tavily"] }, "inst-a");
  });

  it("shows the state of every key", async () => {
    renderAt("/tracking", <AiKeyOrder instanceId="inst-a" />);
    const items = await screen.findAllByRole("listitem");
    expect(within(items[2]).getByText("No key")).toBeInTheDocument();
    expect(within(items[2]).getByText("paid")).toBeInTheDocument();
  });
});
