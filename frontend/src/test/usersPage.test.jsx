import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import UsersPage from "../pages/UsersPage";
import { ToastProvider } from "../components/ui";
import { QueryWrapper } from "./utils/queryClient";
import { mockViewport } from "./mocks/matchMedia";

const auth = vi.hoisted(() => ({ permissions: [], actorPermissions: undefined }));
const apiMock = vi.hoisted(() => ({
  getUsers: vi.fn(),
  getUserById: vi.fn(),
  createUser: vi.fn(),
  updateUser: vi.fn(),
  deleteUser: vi.fn(),
  getAccessSettings: vi.fn(),
  resendInvite: vi.fn(),
  getAccessRequestCount: vi.fn(),
}));

vi.mock("../api/api", () => ({ default: apiMock }));
vi.mock("../context/TranslationContext", () => import("./mocks/i18n"));
vi.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "me", instanceId: "i1", permissions: auth.actorPermissions },
    hasPermission: (permission) => auth.permissions.includes(permission),
  }),
}));

const USERS = [
  { id: "me", firstName: "Anna", lastName: "Kowalska", email: "anna@example.com", roles: ["ROLE_ADMIN"], status: "active" },
  { id: "u2", firstName: "Jan", lastName: "Kowalski", email: "jan@example.com", roles: ["ROLE_FAMILY"], status: "active" },
];
let serverUsers;

function renderAt(path = "/users") {
  return render(
    <QueryWrapper>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/users/:userId?" element={<UsersPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryWrapper>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockViewport(1440);
  auth.permissions = ["users.view", "users.create", "users.assign_roles"];
  auth.actorPermissions = undefined;
  serverUsers = [...USERS];
  apiMock.getUsers.mockImplementation(async () => ({ items: serverUsers, pagination: { page: 1, perPage: 20, total: serverUsers.length, totalPages: 1 } }));
  apiMock.getAccessRequestCount.mockResolvedValue({ pending: 0 });
  apiMock.getUserById.mockImplementation(async (id) => ({ ...serverUsers.find((u) => u.id === id), permissions: ["todos.view"] }));
  apiMock.getAccessSettings.mockResolvedValue({
    roles: ["ROLE_ADMIN", "ROLE_USER", "ROLE_FAMILY"],
    roleDefinitions: [
      { id: 1, name: "Administrator", slug: "ROLE_ADMIN" },
      { id: 2, name: "User", slug: "ROLE_USER" },
      { id: 3, name: "Family", slug: "ROLE_FAMILY" },
    ],
  });
});

describe("UsersPage", () => {
  it("renders a table on wide screens", async () => {
    renderAt();
    const table = await screen.findByRole("table");
    expect(within(table).getByRole("columnheader", { name: "E-mail" })).toBeInTheDocument();
    expect(within(table).getByText("jan@example.com")).toBeInTheDocument();
    expect(within(table).getByText("Family")).toBeInTheDocument();
  });

  it("renders the same data and actions as cards below 768 px", async () => {
    mockViewport(375);
    renderAt();
    expect(await screen.findByRole("list", { name: "Users" })).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByText("jan@example.com")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Actions for Jan Kowalski" })).toBeInTheDocument();
  });

  it("invites a user: toast and an Invited badge in the list", async () => {
    const user = userEvent.setup();
    apiMock.createUser.mockImplementation(async (payload) => {
      const created = { id: "u3", firstName: "", lastName: "", email: payload.email, roles: [payload.role], status: "invited" };
      serverUsers = [...serverUsers, created];
      return { user: created, inviteRequested: true };
    });
    renderAt();
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Invite user" }));
    const dialog = await screen.findByRole("dialog", { name: "Invite user" });
    await user.type(within(dialog).getByLabelText(/^e-mail/i), "ola@example.com");
    await user.click(within(dialog).getByRole("button", { name: "Send invitation" }));
    expect(await screen.findByText("Invitation sent to ola@example.com.")).toBeInTheDocument();
    expect(apiMock.createUser).toHaveBeenCalledWith(expect.objectContaining({ email: "ola@example.com", inviteUser: true }));
    const table = screen.getByRole("table");
    const row = (await within(table).findAllByText("ola@example.com"))[0].closest("tr");
    expect(within(row).getByText("Invited")).toBeInTheDocument();
  });

  it("validates the e-mail before sending", async () => {
    const user = userEvent.setup();
    renderAt();
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Invite user" }));
    const dialog = await screen.findByRole("dialog", { name: "Invite user" });
    await user.click(within(dialog).getByRole("button", { name: "Send invitation" }));
    expect(within(dialog).getByText("Enter a valid e-mail address.")).toBeInTheDocument();
    expect(apiMock.createUser).not.toHaveBeenCalled();
  });

  it("opens the profile at /users/:userId in a side panel", async () => {
    const user = userEvent.setup();
    renderAt();
    await user.click(await screen.findByRole("button", { name: "Jan Kowalski" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Jan Kowalski" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit user" })).toBeInTheDocument();
  });

  it("is view-only without users.assign_roles and users.create", async () => {
    auth.permissions = ["users.view"];
    renderAt("/users/u2");
    expect(await screen.findByRole("heading", { level: 2, name: "Jan Kowalski" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Invite user" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit user" })).not.toBeInTheDocument();
    expect(screen.getByText(/view only/i)).toBeInTheDocument();
  });

  it("filters by role and status on the server and keeps them in the URL", async () => {
    const user = userEvent.setup();
    renderAt("/users?status=invited");
    await screen.findByRole("table");
    expect(apiMock.getUsers).toHaveBeenCalledWith(expect.objectContaining({ status: "invited", role: "" }));
    expect(screen.getByLabelText("Status")).toHaveValue("invited");

    await user.selectOptions(screen.getByLabelText("Role"), "ROLE_FAMILY");
    await waitFor(() =>
      expect(apiMock.getUsers).toHaveBeenLastCalledWith(expect.objectContaining({ role: "ROLE_FAMILY", status: "invited" })),
    );
  });

  it("shows the pending access requests banner only with a management permission", async () => {
    apiMock.getAccessRequestCount.mockResolvedValue({ pending: 2 });
    renderAt();
    expect(await screen.findByText(/2 access requests/)).toBeInTheDocument();
  });

  it("does not ask for the access request count without users.create or users.assign_roles", async () => {
    auth.permissions = ["users.view"];
    renderAt();
    await screen.findByRole("table");
    expect(apiMock.getAccessRequestCount).not.toHaveBeenCalled();
    expect(screen.queryByText(/access request/)).not.toBeInTheDocument();
  });

  describe("resend invitation", () => {
    beforeEach(() => {
      serverUsers = [...USERS, { id: "u3", firstName: "Ola", lastName: "Nowak", email: "ola@example.com", roles: ["ROLE_USER"], status: "invited" }];
    });

    it("resends for an invited user and confirms with a toast", async () => {
      const user = userEvent.setup();
      apiMock.resendInvite.mockResolvedValue({ message: "ok" });
      renderAt();
      await user.click(await screen.findByRole("button", { name: "Actions for Ola Nowak" }));
      await user.click(screen.getByRole("menuitem", { name: "Resend invitation" }));
      await waitFor(() => expect(apiMock.resendInvite).toHaveBeenCalledWith("u3"));
      expect(await screen.findByText("Invitation sent again to ola@example.com.")).toBeInTheDocument();
    });

    it("is offered only for invited users", async () => {
      const user = userEvent.setup();
      renderAt();
      await user.click(await screen.findByRole("button", { name: "Actions for Jan Kowalski" }));
      expect(screen.queryByRole("menuitem", { name: "Resend invitation" })).not.toBeInTheDocument();
    });

    it.each([
      [409, "This invitation can't be resent: the user has already joined or was deactivated."],
      [429, "Invitation limit reached (3 per hour). Try again later."],
    ])("explains a %i response", async (status, message) => {
      const user = userEvent.setup();
      apiMock.resendInvite.mockRejectedValue(Object.assign(new Error("x"), { status }));
      renderAt();
      await user.click(await screen.findByRole("button", { name: "Actions for Ola Nowak" }));
      await user.click(screen.getByRole("menuitem", { name: "Resend invitation" }));
      expect(await screen.findByText(message)).toBeInTheDocument();
    });
  });

  describe("role in the invite form (W6, SEC-01)", () => {
    const openInvite = async (user) => {
      renderAt();
      await screen.findByRole("table");
      await user.click(screen.getByRole("button", { name: "Invite user" }));
      return screen.findByRole("dialog", { name: "Invite user" });
    };

    it("without users.assign_roles offers only ROLE_USER (disabled) and sends it", async () => {
      const user = userEvent.setup();
      auth.permissions = ["users.view", "users.create"];
      apiMock.createUser.mockResolvedValue({ user: { id: "u9", email: "x@example.com", roles: ["ROLE_USER"], status: "invited" } });
      const dialog = await openInvite(user);
      const select = within(dialog).getByLabelText("Role");
      expect(select).toBeDisabled();
      expect(within(select).getAllByRole("option")).toHaveLength(1);
      expect(within(dialog).getByText(/only the user role is available/i)).toBeInTheDocument();
      await user.type(within(dialog).getByLabelText(/^e-mail/i), "x@example.com");
      await user.click(within(dialog).getByRole("button", { name: "Send invitation" }));
      await waitFor(() => expect(apiMock.createUser).toHaveBeenCalledWith(expect.objectContaining({ role: "ROLE_USER" })));
    });

    it("with users.assign_roles lists only roles whose permissions the actor holds", async () => {
      const user = userEvent.setup();
      auth.actorPermissions = ["users.view", "todos.view"];
      apiMock.getAccessSettings.mockResolvedValue({
        roleDefinitions: [
          { id: 1, name: "Administrator", slug: "ROLE_ADMIN", permissions: ["todos.view", "settings.manage"] },
          { id: 2, name: "User", slug: "ROLE_USER", permissions: ["todos.view"] },
          { id: 3, name: "Family", slug: "ROLE_FAMILY", permissions: ["todos.view"] },
        ],
      });
      const dialog = await openInvite(user);
      const select = within(dialog).getByLabelText("Role");
      await waitFor(() => expect(within(select).getAllByRole("option").length).toBeGreaterThan(1));
      expect(select).toBeEnabled();
      expect(within(select).getAllByRole("option").map((o) => o.value)).toEqual(["ROLE_USER", "ROLE_FAMILY"]);
    });

    it("shows a friendly message for the 403 'more permissions than your own'", async () => {
      const user = userEvent.setup();
      apiMock.createUser.mockRejectedValue(
        Object.assign(new Error("Forbidden. You cannot grant a role with more permissions than your own."), { status: 403 }),
      );
      const dialog = await openInvite(user);
      await user.type(within(dialog).getByLabelText(/^e-mail/i), "x@example.com");
      await user.click(within(dialog).getByRole("button", { name: "Send invitation" }));
      expect(await within(dialog).findByText("You can't grant a role with more permissions than your own.")).toBeInTheDocument();
    });
  });

  it("shows 422 violations next to the invite form fields", async () => {
    const user = userEvent.setup();
    apiMock.createUser.mockRejectedValue(
      Object.assign(new Error("Validation failed"), {
        status: 422,
        violations: [{ propertyPath: "email", message: "This e-mail is already used." }],
      }),
    );
    renderAt();
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: "Invite user" }));
    const dialog = await screen.findByRole("dialog", { name: "Invite user" });
    await user.type(within(dialog).getByLabelText(/^e-mail/i), "jan@example.com");
    await user.click(within(dialog).getByRole("button", { name: "Send invitation" }));
    expect(await within(dialog).findByText("This e-mail is already used.")).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^e-mail/i)).toHaveAttribute("aria-invalid", "true");
  });

  it("deactivates a user after confirmation", async () => {
    const user = userEvent.setup();
    apiMock.deleteUser.mockResolvedValue(null);
    renderAt();
    await user.click(await screen.findByRole("button", { name: "Actions for Jan Kowalski" }));
    await user.click(screen.getByRole("menuitem", { name: "Deactivate…" }));
    const dialog = await screen.findByRole("dialog", { name: "Deactivate Jan Kowalski?" });
    await user.click(within(dialog).getByRole("button", { name: "Deactivate" }));
    await waitFor(() => expect(apiMock.deleteUser).toHaveBeenCalledWith("u2"));
    expect(await screen.findByText("Deactivated Jan Kowalski.")).toBeInTheDocument();
  });
});
