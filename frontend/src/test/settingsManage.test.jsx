import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import SettingsPage from "../pages/SettingsPage";
import { ToastProvider } from "../components/ui";
import { apiErrorMessage, FORBIDDEN_MESSAGE } from "../utils/apiErrorMessage";
import { mockViewport } from "./mocks/matchMedia";
import { axeComponent } from "./utils/axe";

const auth = vi.hoisted(() => ({ permissions: [], roles: ["ROLE_USER"], refreshProfile: vi.fn() }));
const apiMock = vi.hoisted(() => ({
  getAccessSettings: vi.fn(),
  getNotificationTemplates: vi.fn(),
  updateRole: vi.fn(),
  createRole: vi.fn(),
  deleteRole: vi.fn(),
  updateNotificationTemplate: vi.fn(),
  getWishTopics: vi.fn(),
}));

vi.mock("../api/api", () => ({ default: apiMock }));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u1", roles: auth.roles },
    hasPermission: (permission) => auth.permissions.includes(permission),
    refreshProfile: auth.refreshProfile,
  }),
}));

const TEMPLATE = {
  key: "request-access",
  channels: {
    inbox: { enabled: true, title: "New request", body: "Someone asked for access." },
    email: { enabled: true, title: "Access request", body: "<p>Hello <strong>admin</strong></p><script>alert(1)</script>" },
    push: { enabled: false, title: "", body: "" },
  },
};
const ROLES = [
  { id: 1, name: "Administrator", slug: "ROLE_ADMIN", permissions: ["todos.view", "todos.manage"], isSystem: true, assignedUsersCount: 1 },
  { id: 2, name: "Family", slug: "ROLE_FAMILY", permissions: ["todos.view"], isSystem: false, assignedUsersCount: 0 },
];

const MUTATING = /^(new role|save|save changes|delete|delete…|role actions|add|dodaj|zapisz|usuń)$/i;

function renderAt(path) {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/settings/:section?" element={<SettingsPage />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockViewport(1280);
  auth.roles = ["ROLE_USER"];
  auth.permissions = ["settings.view"];
  apiMock.getAccessSettings.mockResolvedValue({ permissions: ["todos.view", "todos.manage"], roleDefinitions: ROLES });
  apiMock.getNotificationTemplates.mockResolvedValue({ items: [TEMPLATE] });
  apiMock.getWishTopics.mockResolvedValue({ topics: [], config: null });
});

describe("Settings – read-only mode (settings.view)", () => {
  it.each(["access", "email-templates"])("section %s shows the notice and no mutating buttons", async (section) => {
    renderAt(`/settings/${section}`);
    expect(await screen.findByText(/view only\. changing global settings requires the platform permission/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("status", { name: /loading/i })).not.toBeInTheDocument());
    const panel = screen.getByRole("region", { name: section === "access" ? "Roles and permissions" : "Message templates" });
    await waitFor(() => expect(within(panel).queryAllByRole("combobox").length).toBeGreaterThan(0));
    expect(panel.querySelector("button[type=submit]")).toBeNull();
    within(panel)
      .queryAllByRole("button")
      .forEach((button) => expect(button).not.toHaveAccessibleName(MUTATING));
    expect(within(panel).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(panel).queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows the permission matrix as text (Yes/No) and lets the user switch roles", async () => {
    const user = userEvent.setup();
    renderAt("/settings/access");
    const table = await screen.findByRole("table");
    expect(within(table).getAllByText("Yes")).toHaveLength(2);
    await user.selectOptions(screen.getByLabelText("Role"), "2");
    expect(within(screen.getByRole("table")).getByText("No")).toBeInTheDocument();
  });

  it("previews e-mail templates (sanitized) without an editor", async () => {
    renderAt("/settings/email-templates");
    expect(await screen.findByText("Someone asked for access.")).toBeInTheDocument();
    expect(screen.getByText("admin").tagName).toBe("STRONG");
    expect(document.querySelector(".template-settings script")).toBeNull();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("hides admin-only sections (security log, session) for non-admins and marks sections with a lock", async () => {
    renderAt("/settings/access");
    const nav = await screen.findByRole("navigation", { name: "Settings sections" });
    expect(within(nav).queryByRole("link", { name: /security log/i })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: /session/i })).not.toBeInTheDocument();
    expect(within(nav).getAllByRole("img", { name: "view only" }).length).toBeGreaterThan(0);
  });

  it("has no axe violations in read-only access and templates sections", async () => {
    const { container, unmount } = renderAt("/settings/access");
    await screen.findByRole("table");
    expect(await axeComponent(container)).toHaveNoViolations();
    unmount();
    const second = renderAt("/settings/email-templates");
    await screen.findByText("Someone asked for access.");
    expect(await axeComponent(second.container)).toHaveNoViolations();
  });

  it("redirects the legacy notifications section", async () => {
    renderAt("/settings/notifications");
    expect(await screen.findByRole("heading", { level: 2, name: "Message templates" })).toBeInTheDocument();
  });
});

describe("Settings – manage mode (platform.manage)", () => {
  beforeEach(() => {
    auth.permissions = ["settings.view", "settings.manage", "platform.manage"];
  });

  it("shows the unsaved-changes bar after editing permissions and saves them", async () => {
    const user = userEvent.setup();
    apiMock.updateRole.mockResolvedValue({ ...ROLES[1], permissions: ["todos.view", "todos.manage"] });
    renderAt("/settings/access");
    await user.selectOptions(await screen.findByLabelText("Role"), "2");
    expect(screen.queryByText("You have unsaved changes", { selector: "p" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: /tasks: manage/i }));
    expect(screen.getByText("You have unsaved changes", { selector: "p" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(apiMock.updateRole).toHaveBeenCalledWith(2, expect.objectContaining({ permissions: ["todos.view", "todos.manage"] })),
    );
    expect(await screen.findByText("Settings saved.")).toBeInTheDocument();
    expect(screen.queryByText("You have unsaved changes", { selector: "p" })).not.toBeInTheDocument();
  });

  it("asks before leaving a section with unsaved changes", async () => {
    const user = userEvent.setup();
    renderAt("/settings/access");
    await user.selectOptions(await screen.findByLabelText("Role"), "2");
    await user.click(screen.getByRole("checkbox", { name: /tasks: manage/i }));
    await user.click(screen.getByRole("link", { name: /message templates/i }));
    const dialog = await screen.findByRole("dialog", { name: "Discard unsaved changes?" });
    await user.click(within(dialog).getByRole("button", { name: "Keep editing" }));
    expect(screen.getByRole("heading", { level: 2, name: "Roles and permissions" })).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: /message templates/i }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard changes" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Message templates" })).toBeInTheDocument();
  });

  it("on 403 shows the permission toast and refreshes the profile", async () => {
    const user = userEvent.setup();
    apiMock.updateRole.mockRejectedValue(Object.assign(new Error("Forbidden"), { status: 403 }));
    renderAt("/settings/access");
    await user.selectOptions(await screen.findByLabelText("Role"), "2");
    await user.click(screen.getByRole("checkbox", { name: /tasks: manage/i }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("You don't have permission to make this change.")).toBeInTheDocument();
    expect(auth.refreshProfile).toHaveBeenCalled();
    expect(screen.getByText("You have unsaved changes", { selector: "p" })).toBeInTheDocument();
  });

  it("does not show the read-only notice and offers New role", async () => {
    renderAt("/settings/access");
    expect(await screen.findByRole("button", { name: "New role" })).toBeInTheDocument();
    expect(screen.queryByText(/view only\./i)).not.toBeInTheDocument();
  });
});

describe("Settings – W6 platform permission", () => {
  const links = async () => {
    const nav = await screen.findByRole("navigation", { name: "Settings sections" });
    return within(nav)
      .getAllByRole("link")
      .map((link) => link.textContent.replace("🔒", "").trim());
  };

  it("settings.manage alone (no platform.manage) keeps roles and templates read-only and hides global sections", async () => {
    auth.permissions = ["settings.view", "settings.manage"];
    auth.roles = ["ROLE_ADMIN"]; // the role name must not matter
    renderAt("/settings/access");
    const names = await links();
    expect(names.join("|")).not.toMatch(/Session|Translations|Security log/);
    expect(names.join("|")).toMatch(/Roles and permissions/);
    expect(names.join("|")).toMatch(/Message templates/);
    expect(await screen.findByText(/requires the platform permission/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New role" })).not.toBeInTheDocument();
  });

  it("platform.manage shows session, translations and security log and makes roles editable", async () => {
    auth.permissions = ["settings.view", "platform.manage"];
    renderAt("/settings/access");
    const names = (await links()).join("|");
    expect(names).toMatch(/Session/);
    expect(names).toMatch(/Translations/);
    expect(names).toMatch(/Security log/);
    expect(await screen.findByRole("button", { name: "New role" })).toBeInTheDocument();
    expect(screen.queryByText(/requires the platform permission/i)).not.toBeInTheDocument();
  });

  it("redirects a direct visit of a platform-only section to the settings index without platform.manage", async () => {
    auth.permissions = ["settings.view"];
    renderAt("/settings/security-log");
    expect(await screen.findByRole("heading", { level: 2, name: "Roles and permissions" })).toBeInTheDocument();
  });

  it("shows the platform 403 text for a role save and refreshes the profile", async () => {
    const user = userEvent.setup();
    auth.permissions = ["settings.view", "platform.manage"];
    apiMock.updateRole.mockRejectedValue(
      Object.assign(new Error("Forbidden. Missing permission: platform.manage"), { status: 403 }),
    );
    renderAt("/settings/access");
    await user.selectOptions(await screen.findByLabelText("Role"), "2");
    await user.click(screen.getByRole("checkbox", { name: /tasks: manage/i }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("This action requires the platform permission (platform.manage).")).toBeInTheDocument();
    expect(auth.refreshProfile).toHaveBeenCalled();
  });
});

describe("apiErrorMessage", () => {
  it("maps 403 to a permission message", () => {
    expect(apiErrorMessage({ status: 403, message: "Access denied." }, "x")).toBe(FORBIDDEN_MESSAGE);
  });

  it("uses the error message or the fallback otherwise", () => {
    expect(apiErrorMessage({ status: 422, message: "Bad" }, "x")).toBe("Bad");
    expect(apiErrorMessage(null, "fallback")).toBe("fallback");
  });
});
