import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import SettingsPage from "../pages/SettingsPage";
import AiIntegrationsSettings, { resetAiCooldowns } from "../components/settings/AiIntegrationsSettings";
import { ToastProvider } from "../components/ui";
import { ApiError } from "../api/api";
import { queryKeys } from "../api/queryClient";
import { mockViewport } from "./mocks/matchMedia";
import { axeComponent } from "./utils/axe";
import { createTestQueryClient } from "./utils/queryClient";
import { serializeConsoleCalls, spyOnConsole } from "./utils/consoleCapture";

// Fictitious key (never a real one).
const KEY = "sk-test-FICTITIOUS-0123456789ABCD";

const auth = vi.hoisted(() => ({ permissions: [], instanceId: "inst-a", refreshProfile: vi.fn() }));
const apiMock = vi.hoisted(() => ({
  getAiIntegrations: vi.fn(),
  saveAiIntegration: vi.fn(),
  deleteAiIntegration: vi.fn(),
  getAiIntegrationAudit: vi.fn(),
  getTrackingSettings: vi.fn(),
  saveTrackingSettings: vi.fn(),
  getAccessSettings: vi.fn(),
  getNotificationTemplates: vi.fn(),
}));

vi.mock("../api/api", async (importOriginal) => ({ ...(await importOriginal()), default: apiMock }));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u1", roles: ["ROLE_USER"], instanceId: auth.instanceId },
    hasPermission: (permission) => auth.permissions.includes(permission),
    refreshProfile: auth.refreshProfile,
  }),
}));

const view = (provider, extra = {}) => ({
  provider,
  label: provider,
  configured: false,
  enabled: false,
  keyLast4: null,
  model: null,
  updatedAt: null,
  ...extra,
});
const LIST = () => ({
  encryptionAvailable: true,
  items: [
    view("gemini"),
    view("openai", { configured: true, enabled: true, keyLast4: "WXYZ", model: "gpt-4o", updatedAt: "2026-12-20T10:00:00+00:00" }),
    view("anthropic"),
  ],
});
const AUDIT = {
  items: [{ id: "1", occurredAt: "2026-12-20T10:00:00+00:00", actorUserId: "user-uuid-1", action: "key_replaced", provider: "openai", requestId: "r1" }],
  pagination: { page: 1, perPage: 20, total: 1, totalPages: 1 },
};

let client;
function wrap(ui) {
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>
  );
}
const renderSection = () => render(wrap(<AiIntegrationsSettings />));
const card = (name) => screen.getByRole("article", { name });
const apiError = (status, extra = {}) => new ApiError({ status, message: "server text", ...extra });

const originalFetch = global.fetch;
let logSpies;
beforeEach(() => {
  vi.clearAllMocks();
  resetAiCooldowns();
  localStorage.setItem("dashboard_instance_id", "inst-a");
  mockViewport(1280);
  client = createTestQueryClient();
  auth.permissions = ["settings.view", "integrations.manage"];
  auth.instanceId = "inst-a";
  apiMock.getAiIntegrations.mockImplementation(async () => LIST());
  apiMock.getAiIntegrationAudit.mockResolvedValue(AUDIT);
  apiMock.getTrackingSettings.mockResolvedValue({ providers: [], budget: { limitUsd: 10, spentUsd: 0, reservedUsd: 0, month: "2026-12" }, maxLimitUsd: 50 });
  apiMock.getAccessSettings.mockResolvedValue({ permissions: [], roleDefinitions: [] });
  apiMock.getNotificationTemplates.mockResolvedValue({ items: [] });
  logSpies = spyOnConsole();
});
afterEach(() => {
  const logged = serializeConsoleCalls(logSpies);
  expect(logged).not.toContain(KEY);
  logSpies.forEach((spy) => spy.mockRestore());
  global.fetch = originalFetch;
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
});

async function fillAndSubmit(user, name, key = KEY) {
  const c = within(card(name));
  const field = c.getByLabelText(/api key/i);
  if (key) await user.type(field, key);
  await user.click(c.getByRole("button", { name: /save/i }));
  return { c, field };
}

describe("AI integrations: section visibility and permissions", () => {
  function renderPage(path = "/settings/ai-integrations") {
    return render(
      wrap(
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/settings/:section?" element={<SettingsPage />} />
          </Routes>
        </MemoryRouter>,
      ),
    );
  }

  it("is listed with settings.view and read-only (lock, notice, no fields, no audit) without integrations.manage", async () => {
    auth.permissions = ["settings.view"];
    renderPage();
    const nav = await screen.findByRole("navigation", { name: "Settings sections" });
    expect(within(nav).getByRole("link", { name: /AI integrations/ })).toBeInTheDocument();
    expect(within(within(nav).getByRole("link", { name: /AI integrations/ })).getByRole("img", { name: "view only" })).toBeInTheDocument();
    expect(await screen.findByText(/requires the integrations\.manage permission/i)).toBeInTheDocument();
    expect(screen.queryByText(/platform permission \(platform\.manage\)/)).not.toBeInTheDocument();
    expect(await screen.findByText("…WXYZ")).toBeInTheDocument();
    expect(screen.getByText("Configured")).toBeInTheDocument();
    expect(document.querySelector("input")).toBeNull();
    expect(screen.queryByRole("button", { name: /save|delete/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Change history")).not.toBeInTheDocument();
    expect(apiMock.getAiIntegrationAudit).not.toHaveBeenCalled();
  });

  it("offers editing and the audit trail with integrations.manage", async () => {
    renderPage();
    expect(await screen.findByText("Change history")).toBeInTheDocument();
    expect(await screen.findByText("user-uuid-1")).toBeInTheDocument();
    expect(screen.getByText("Key replaced")).toBeInTheDocument();
    expect(screen.getAllByLabelText(/api key/i)).toHaveLength(6);
    expect(screen.getByRole("heading", { name: "Gemini (Google)" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "ChatGPT (OpenAI)" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Claude (Anthropic)" })).toBeInTheDocument();
    expect(screen.queryByText(/requires the integrations\.manage permission/i)).not.toBeInTheDocument();
  });

  it("is absent and redirected without settings.view", async () => {
    auth.permissions = [];
    renderPage();
    const nav = await screen.findByRole("navigation", { name: "Settings sections" });
    expect(within(nav).queryByRole("link", { name: /AI integrations/ })).not.toBeInTheDocument();
    expect(apiMock.getAiIntegrations).not.toHaveBeenCalled();
  });

  it("says what the keys are for (no connection test)", async () => {
    renderSection();
    expect(await screen.findByText(/used by Tracking/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /test/i })).not.toBeInTheDocument();
  });
});

describe("AI integrations: the key field", () => {
  it("is a password field that password managers and the browser should ignore", async () => {
    renderSection();
    const field = await within(await screen.findByRole("article", { name: "Gemini (Google)" })).findByLabelText(/api key/i);
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveAttribute("autocomplete", "new-password");
    expect(field).toHaveAttribute("spellcheck", "false");
    expect(field).toHaveAttribute("autocapitalize", "off");
    expect(field).toHaveAttribute("data-1p-ignore", "true");
    expect(field).toHaveAttribute("data-lpignore", "true");
    expect(field).not.toHaveAttribute("name");
    expect(field).not.toHaveAttribute("value");
    expect(field.closest("form")).toHaveAttribute("autocomplete", "off");
    expect(field).toHaveAccessibleDescription(/stored encrypted and can't be read again/i);
  });

  it("validates the key and the model on the client without sending anything", async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByRole("article", { name: "Gemini (Google)" });
    let { c } = await fillAndSubmit(user, "Gemini (Google)", "");
    expect(c.getByText("Enter the API key.")).toBeInTheDocument();
    expect(c.getByLabelText(/api key/i)).toHaveFocus();
    expect(c.getByLabelText(/api key/i)).toHaveAttribute("aria-invalid", "true");

    ({ c } = await fillAndSubmit(user, "Gemini (Google)", "short"));
    expect(c.getByText(/20-512 characters/)).toBeInTheDocument();

    await user.clear(c.getByLabelText(/api key/i));
    await user.type(c.getByLabelText(/api key/i), "has space inside-0123456789");
    await user.click(c.getByRole("button", { name: /save/i }));
    expect(c.getByText(/only visible ASCII/)).toBeInTheDocument();

    await user.clear(c.getByLabelText(/api key/i));
    await user.type(c.getByLabelText(/api key/i), KEY);
    for (const bad of ["a/b", "a..b", ".x", "x".repeat(101)]) {
      await user.clear(c.getByLabelText(/^model/i));
      await user.type(c.getByLabelText(/^model/i), bad);
      await user.click(c.getByRole("button", { name: /save/i }));
      expect(c.getByLabelText(/^model/i)).toHaveAttribute("aria-invalid", "true");
    }
    expect(apiMock.saveAiIntegration).not.toHaveBeenCalled();
  });

  it("sends the key once, then clears the field and keeps the key out of the DOM, caches, storage", async () => {
    const user = userEvent.setup();
    const sent = [];
    apiMock.saveAiIntegration.mockImplementation(async (provider, payload) => {
      sent.push([provider, { ...payload }]);
      return view("gemini", { configured: true, enabled: true, keyLast4: "ABCD", updatedAt: "2026-12-22T10:00:00+00:00" });
    });
    renderSection();
    await screen.findByRole("article", { name: "Gemini (Google)" });
    const { c, field } = await fillAndSubmit(user, "Gemini (Google)");
    await waitFor(() => expect(c.getByText("…ABCD")).toBeInTheDocument());
    expect(sent).toEqual([["gemini", { apiKey: KEY, model: null }]]);
    expect(field).toHaveValue("");
    expect(c.getByRole("status")).toHaveTextContent(/key saved/i);
    expect(c.getByRole("button", { name: /save changes/i })).toHaveFocus();
    expect(document.body.innerHTML).not.toContain(KEY);
    expect(JSON.stringify(client.getQueryCache().getAll().map((q) => q.state.data))).not.toContain(KEY);
    expect(client.getMutationCache().getAll()).toHaveLength(0);
    expect(JSON.stringify({ ...localStorage })).not.toContain(KEY);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(KEY);
    expect(window.location.href).not.toContain(KEY);
  });

  it("omits the key when empty on update and sends the model (null clears it)", async () => {
    const user = userEvent.setup();
    apiMock.saveAiIntegration.mockResolvedValue(view("openai", { configured: true, enabled: true, keyLast4: "WXYZ", model: null }));
    renderSection();
    const c = within(await screen.findByRole("article", { name: "ChatGPT (OpenAI)" }));
    await user.clear(c.getByLabelText(/^model/i));
    await user.click(c.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(apiMock.saveAiIntegration).toHaveBeenCalledWith("openai", { model: null }, "inst-a"));
  });
});

describe("AI integrations: error mapping", () => {
  async function failWith(error, { key = KEY } = {}) {
    const user = userEvent.setup();
    apiMock.saveAiIntegration.mockRejectedValue(error);
    renderSection();
    await screen.findByRole("article", { name: "Gemini (Google)" });
    return { user, ...(await fillAndSubmit(user, "Gemini (Google)", key)) };
  }

  it("network error: field cleared, nothing saved message", async () => {
    const { c, field } = await failWith(apiError(0, { code: "network_error" }));
    expect(await c.findByRole("alert")).toHaveTextContent(/can't reach the server/i);
    expect(field).toHaveValue("");
    expect(document.body.innerHTML).not.toContain(KEY);
  });

  it("403: permission message, key cleared, profile refreshed", async () => {
    const { c, field } = await failWith(apiError(403));
    expect(await c.findByRole("alert")).toHaveTextContent(/don't have permission/i);
    expect(field).toHaveValue("");
    expect(auth.refreshProfile).toHaveBeenCalled();
  });

  it("413 has its own text", async () => {
    const { c } = await failWith(apiError(413));
    expect(await c.findByRole("alert")).toHaveTextContent(/too large/i);
  });


  it("415 message", async () => {
    const { c } = await failWith(apiError(415));
    expect(await c.findByRole("alert")).toHaveTextContent(/format/i);
  });

  it("422 on the key: per-field message, key cleared, focus on the field", async () => {
    const { c, field } = await failWith(apiError(422, { violations: [{ propertyPath: "apiKey", message: "The API key has an invalid format for this provider." }] }));
    expect(await c.findByText("The API key has an invalid format for this provider.", { selector: ".field__error" })).toBeInTheDocument();
    expect(field).toHaveValue("");
    expect(field).toHaveFocus();
    expect(field).toHaveAccessibleDescription(/invalid format/i);
  });

  it("422 on the model only keeps the key so it need not be pasted again", async () => {
    const { c, field } = await failWith(apiError(422, { violations: [{ propertyPath: "model", message: "Invalid model." }] }));
    expect(await c.findByText("Invalid model.", { selector: ".field__error" })).toBeInTheDocument();
    expect(field).toHaveValue(KEY);
    expect(c.getByLabelText(/^model/i)).toHaveFocus();
  });

  it("429: shows the wait time, blocks every action, unblocks afterwards", async () => {
    await failWith(apiError(429, { retryAfter: 1 }));
    expect((await screen.findAllByText(/try again in 1 s/i)).length).toBeGreaterThan(0);
    const buttons = screen.getAllByRole("button", { name: /save key|save changes|delete key/i });
    buttons.forEach((b) => expect(b).toBeDisabled());
    expect(screen.getByRole("switch")).toBeDisabled();
    await waitFor(() => screen.getAllByRole("button", { name: /save key/i }).forEach((b) => expect(b).toBeEnabled()), { timeout: 3500 });
  });

  it("429 with a long wait is shown in minutes", async () => {
    await failWith(apiError(429, { retryAfter: 300 }));
    expect((await screen.findAllByText(/try again in 5 min/i)).length).toBeGreaterThan(0);
  });

  it("503 ai_integrations_unavailable: explains the server encryption and blocks saving, delete still possible", async () => {
    const { c } = await failWith(apiError(503, { code: "ai_integrations_unavailable" }));
    expect((await screen.findAllByText(/encryption isn't configured on the server/i)).length).toBeGreaterThan(0);
    await waitFor(() => expect(c.getByRole("button", { name: /save key/i })).toBeDisabled());
    const openai = within(card("ChatGPT (OpenAI)"));
    expect(openai.getByRole("button", { name: "Save changes" })).toBeDisabled();
    expect(openai.getByRole("button", { name: "Delete key" })).toBeEnabled();
  });

  it("blocks saving up front when the server reports encryptionAvailable=false", async () => {
    apiMock.getAiIntegrations.mockResolvedValue({ ...LIST(), encryptionAvailable: false });
    renderSection();
    expect(await screen.findByText(/encryption isn't configured/i)).toBeInTheDocument();
    expect(within(card("Gemini (Google)")).getByRole("button", { name: /save key/i })).toBeDisabled();
  });

  it("renders server text as text, not HTML", async () => {
    const { c } = await failWith(apiError(422, { violations: [{ propertyPath: "", message: "<img src=x onerror=alert(1)>" }] }));
    expect(await c.findByRole("alert")).toHaveTextContent("<img src=x onerror=alert(1)>");
    expect(document.querySelector("img")).toBeNull();
  });
});

describe("AI integrations: enabled switch and delete", () => {
  it("toggles enabled through PUT {enabled} and announces it", async () => {
    const user = userEvent.setup();
    apiMock.saveAiIntegration.mockResolvedValue(view("openai", { configured: true, enabled: false, keyLast4: "WXYZ", model: "gpt-4o" }));
    renderSection();
    const c = within(await screen.findByRole("article", { name: "ChatGPT (OpenAI)" }));
    const toggle = c.getByRole("switch", { name: "Enabled" });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    await waitFor(() => expect(apiMock.saveAiIntegration).toHaveBeenCalledWith("openai", { enabled: false }, "inst-a"));
    await waitFor(() => expect(c.getByRole("switch", { name: "Enabled" })).not.toBeChecked());
    expect(c.getByRole("status")).toHaveTextContent("Integration disabled.");
  });

  it("deletes only after confirmation, then focuses the card heading", async () => {
    const user = userEvent.setup();
    apiMock.deleteAiIntegration.mockResolvedValue(null);
    renderSection();
    const c = within(await screen.findByRole("article", { name: "ChatGPT (OpenAI)" }));
    await user.click(c.getByRole("button", { name: "Delete key" }));
    let dialog = await screen.findByRole("dialog", { name: "Delete the ChatGPT key?" });
    expect(dialog).toHaveTextContent(/permanently/i);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(apiMock.deleteAiIntegration).not.toHaveBeenCalled();

    await user.click(c.getByRole("button", { name: "Delete key" }));
    dialog = await screen.findByRole("dialog", { name: "Delete the ChatGPT key?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete key" }));
    await waitFor(() => expect(apiMock.deleteAiIntegration).toHaveBeenCalledWith("openai", "inst-a"));
    await waitFor(() => expect(c.getByText("Not configured")).toBeInTheDocument());
    expect(c.getByRole("status")).toHaveTextContent("Key deleted permanently.");
    expect(c.getByRole("heading", { name: "ChatGPT (OpenAI)" })).toHaveFocus();
  });

  it("shows an error when deleting fails", async () => {
    const user = userEvent.setup();
    apiMock.deleteAiIntegration.mockRejectedValue(apiError(403));
    renderSection();
    const c = within(await screen.findByRole("article", { name: "ChatGPT (OpenAI)" }));
    await user.click(c.getByRole("button", { name: "Delete key" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete key" }));
    expect(await c.findByRole("alert")).toHaveTextContent(/don't have permission/i);
    expect(c.getByText("…WXYZ")).toBeInTheDocument();
  });
});

describe("AI integrations: data and accessibility", () => {
  it("keys the cache by instance and drops it with queryClient.clear()", async () => {
    const view1 = renderSection();
    await screen.findByText("…WXYZ");
    expect(client.getQueryData(queryKeys.aiIntegrations("inst-a"))).toBeTruthy();
    expect(client.getQueryData(queryKeys.aiIntegrations("inst-b"))).toBeUndefined();
    view1.unmount();

    client.clear(); // what AuthContext does on logout and instance switch
    expect(client.getQueryData(queryKeys.aiIntegrations("inst-a"))).toBeUndefined();

    auth.instanceId = "inst-b";
    apiMock.getAiIntegrations.mockResolvedValue({ encryptionAvailable: true, items: [view("gemini", { configured: true, keyLast4: "B123" })] });
    renderSection();
    expect(await screen.findByText("…B123")).toBeInTheDocument();
    expect(screen.queryByText("…WXYZ")).not.toBeInTheDocument();
  });

  it.each(["light", "dark"])("has no axe violations in the %s theme (manager, with audit)", async (theme) => {
    document.documentElement.dataset.theme = theme;
    const { container } = renderSection();
    await screen.findByText("user-uuid-1");
    expect(await axeComponent(container)).toHaveNoViolations();
  });

  it.each(["light", "dark"])("has no axe violations in the %s theme (read-only)", async (theme) => {
    document.documentElement.dataset.theme = theme;
    auth.permissions = ["settings.view"];
    const { container } = renderSection();
    await screen.findByText("…WXYZ");
    expect(await axeComponent(container)).toHaveNoViolations();
  });

  it("has no axe violations with errors shown", async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByRole("article", { name: "Gemini (Google)" });
    const { c } = await fillAndSubmit(user, "Gemini (Google)", "");
    expect(c.getByText("Enter the API key.")).toBeInTheDocument();
    expect(await axeComponent(document.body)).toHaveNoViolations();
  });
});

describe("AI integrations F6b: instance drift between tabs (SEC-01a)", () => {
  it("does not send when another tab switched the instance: field cleared, message shown, nothing in caches", async () => {
    const realApi = (await vi.importActual("../api/api")).default;
    global.fetch = vi.fn();
    apiMock.saveAiIntegration.mockImplementation((...args) => realApi.saveAiIntegration(...args));
    const user = userEvent.setup();
    renderSection();
    const c = within(await screen.findByRole("article", { name: "Gemini (Google)" }));
    await user.type(c.getByLabelText(/api key/i), KEY);
    localStorage.setItem("dashboard_instance_id", "inst-b"); // the other tab
    await user.click(c.getByRole("button", { name: /save key/i }));
    expect(await c.findByRole("alert")).toHaveTextContent(/instance was changed in another tab/i);
    expect(global.fetch).not.toHaveBeenCalled();
    expect(c.getByLabelText(/api key/i)).toHaveValue("");
    expectNoKeyAnywhere();
  });

  it("the same holds for delete and the enabled switch", async () => {
    const realApi = (await vi.importActual("../api/api")).default;
    global.fetch = vi.fn();
    apiMock.saveAiIntegration.mockImplementation((...args) => realApi.saveAiIntegration(...args));
    apiMock.deleteAiIntegration.mockImplementation((...args) => realApi.deleteAiIntegration(...args));
    const user = userEvent.setup();
    renderSection();
    const c = within(await screen.findByRole("article", { name: "ChatGPT (OpenAI)" }));
    localStorage.setItem("dashboard_instance_id", "inst-b");
    await user.click(c.getByRole("switch", { name: "Enabled" }));
    expect(await c.findByRole("alert")).toHaveTextContent(/another tab/i);
    await user.click(c.getByRole("button", { name: "Delete key" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete key" }));
    await waitFor(() => expect(c.getAllByRole("alert").length).toBeGreaterThan(0));
    expect(global.fetch).not.toHaveBeenCalled();
    expect(c.getByText("…WXYZ")).toBeInTheDocument();
  });
});

function expectNoKeyAnywhere() {
  expect(document.body.innerHTML).not.toContain(KEY);
  for (const input of document.querySelectorAll("input")) expect(input.value).not.toContain(KEY);
  expect(JSON.stringify(client.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data, q.state.error]))).not.toContain(KEY);
  expect(JSON.stringify(client.getMutationCache().getAll().map((m) => [m.state.variables, m.state.error]))).not.toContain(KEY);
  expect(JSON.stringify({ ...localStorage })).not.toContain(KEY);
  expect(JSON.stringify({ ...sessionStorage })).not.toContain(KEY);
}

describe("AI integrations F6b: no key left after any failure (SEC-04)", () => {
  it.each([
    ["401", () => apiError(401), /session has expired/i],
    ["403", () => apiError(403), /permission/i],
    ["422 on the key", () => apiError(422, { violations: [{ propertyPath: "apiKey", message: "Invalid." }] }), /invalid/i],
    ["429", () => apiError(429, { retryAfter: 30 }), /try again in 30 s/i],
    ["503", () => apiError(503, { code: "ai_integrations_unavailable" }), /encryption/i],
    ["network", () => apiError(0, { code: "network_error" }), /can't reach/i],
    ["non-ApiError", () => new TypeError("boom"), /something went wrong/i],
  ])("%s: empty field, no key in DOM, cache, storage or console", async (_name, make, text) => {
    const user = userEvent.setup();
    apiMock.saveAiIntegration.mockRejectedValue(make());
    renderSection();
    await screen.findByRole("article", { name: "Gemini (Google)" });
    const { c, field } = await fillAndSubmit(user, "Gemini (Google)");
    expect((await c.findAllByText(text)).length).toBeGreaterThan(0);
    expect(field).toHaveValue("");
    expectNoKeyAnywhere();
  });

  it("a non-ApiError does not claim that nothing was saved", async () => {
    const user = userEvent.setup();
    apiMock.saveAiIntegration.mockRejectedValue(new TypeError("boom"));
    renderSection();
    await screen.findByRole("article", { name: "Gemini (Google)" });
    const { c } = await fillAndSubmit(user, "Gemini (Google)");
    expect(await c.findByRole("alert")).not.toHaveTextContent(/nothing was saved/i);
  });

  it("unmounting the section removes the field and leaves no key", async () => {
    const user = userEvent.setup();
    const { unmount } = renderSection();
    const c = within(await screen.findByRole("article", { name: "Gemini (Google)" }));
    await user.type(c.getByLabelText(/api key/i), KEY);
    unmount();
    expect(document.querySelector("input")).toBeNull();
    expectNoKeyAnywhere();
  });
});

describe("AI integrations F6b: robustness (SEC-05, SEC-07)", () => {
  it("an invalid date from the server does not break the section or the audit", async () => {
    apiMock.getAiIntegrations.mockResolvedValue({
      encryptionAvailable: true,
      items: [view("openai", { configured: true, enabled: true, keyLast4: "WXYZ", updatedAt: "not-a-date" })],
    });
    apiMock.getAiIntegrationAudit.mockResolvedValue({
      items: [{ ...AUDIT.items[0], occurredAt: "garbage" }],
      pagination: AUDIT.pagination,
    });
    renderSection();
    expect(await screen.findByText("…WXYZ")).toBeInTheDocument();
    expect(await screen.findByText("user-uuid-1")).toBeInTheDocument();
  });

  it("keeps the 429 block after leaving the section and coming back", async () => {
    const user = userEvent.setup();
    apiMock.saveAiIntegration.mockRejectedValue(apiError(429, { retryAfter: 60 }));
    const first = renderSection();
    await screen.findByRole("article", { name: "Gemini (Google)" });
    await fillAndSubmit(user, "Gemini (Google)");
    await screen.findAllByText(/try again in 60 s/i);
    first.unmount();

    renderSection();
    await screen.findByRole("article", { name: "Gemini (Google)" });
    expect((await screen.findAllByText(/try again in 60 s/i)).length).toBeGreaterThan(0);
    screen.getAllByRole("button", { name: /save key|save changes|delete key/i }).forEach((b) => expect(b).toBeDisabled());
  });
});
