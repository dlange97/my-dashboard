/**
 * F3b: user list filters (role/status), "Resend invitation" and the pending
 * access request counter.
 */
import React from "react";
import { Alert } from "react-native";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import UserManagementScreen from "../screens/UserManagementScreen";
import { ApiError } from "../api/errors";

jest.setTimeout(60000);

let mockActorPerms: string[] | undefined;

jest.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "me", permissions: mockActorPerms },
    hasPermission: (p: string) => ["users.create", "users.assign_roles"].includes(p),
  }),
}));
jest.mock("../context/TranslationContext", () => ({
  useTranslation: () => ({ t: (_: string, fallback: string) => fallback }),
}));
jest.mock("../api/api", () => ({
  __esModule: true,
  default: {
    getUsers: jest.fn(),
    getAccessSettings: jest.fn(),
    getAccessRequestCount: jest.fn(),
    resendInvite: jest.fn(),
  },
}));

import api from "../api/api";
const mocks = api as unknown as Record<string, jest.Mock>;

const invited = { id: "u2", email: "new@x.test", firstName: "New", lastName: "One", roles: ["ROLE_USER"], status: "invited" };
const active = { id: "u3", email: "act@x.test", firstName: "Act", lastName: "Ive", roles: ["ROLE_USER"], status: "active" };

beforeEach(() => {
  jest.clearAllMocks();
  mockActorPerms = undefined;
  mocks.getUsers.mockResolvedValue({ items: [invited, active], pagination: { totalPages: 1 } });
  mocks.getAccessSettings.mockResolvedValue({ roles: ["ROLE_USER", "ROLE_ADMIN"] });
  mocks.getAccessRequestCount.mockResolvedValue({ pending: 2 });
});

describe("UserManagementScreen (F3b)", () => {
  it("shows the pending access request counter", async () => {
    render(<UserManagementScreen />);
    await screen.findByText("Pending access requests: 2");
  });

  it("offers resend only for invited users and confirms the result", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    mocks.resendInvite.mockResolvedValue({ message: "ok" });
    render(<UserManagementScreen />);
    await screen.findByText("new@x.test");
    expect(screen.getAllByText("Resend invitation")).toHaveLength(1);

    await act(async () => {
      fireEvent.press(screen.getByText("Resend invitation"));
    });
    expect(mocks.resendInvite).toHaveBeenCalledWith("u2");
    expect(alert).toHaveBeenCalledWith("Invitation sent", expect.stringContaining("new@x.test"));
  });

  it("explains 409 and 429 on resend", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    render(<UserManagementScreen />);
    await screen.findByText("new@x.test");

    mocks.resendInvite.mockRejectedValueOnce(new ApiError({ status: 409, message: "conflict" }));
    await act(async () => {
      fireEvent.press(screen.getByText("Resend invitation"));
    });
    expect(alert).toHaveBeenLastCalledWith("Error", "This user is no longer waiting for an invitation.");

    mocks.resendInvite.mockRejectedValueOnce(new ApiError({ status: 429, message: "x", code: "rate_limited", retryAfter: 1800 }));
    await act(async () => {
      fireEvent.press(screen.getByText("Resend invitation"));
    });
    expect(alert).toHaveBeenLastCalledWith("Error", expect.stringContaining("30 min"));
  });

  it("sends the status and role filters to the API", async () => {
    render(<UserManagementScreen />);
    await screen.findByText("new@x.test");
    await act(async () => {
      fireEvent.press(screen.getByLabelText("Status: Invited"));
    });
    await waitFor(() =>
      expect(mocks.getUsers).toHaveBeenLastCalledWith(expect.objectContaining({ status: "invited" })),
    );
    await act(async () => {
      fireEvent.press(screen.getByLabelText("Role: ROLE_ADMIN"));
    });
    await waitFor(() =>
      expect(mocks.getUsers).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "invited", role: "ROLE_ADMIN" }),
      ),
    );
  });
});

describe("UserManagementScreen roles (W6, SEC-01)", () => {
  it("offers only roles the actor may grant in the create form, but all roles in the list filter", async () => {
    mockActorPerms = ["users.create", "users.assign_roles"];
    mocks.getAccessSettings.mockResolvedValue({
      roleDefinitions: [
        { slug: "ROLE_ADMIN", permissions: ["users.create", "settings.manage"] },
        { slug: "ROLE_USER", permissions: ["users.create"] },
        { slug: "ROLE_FAMILY", permissions: ["users.create"] },
      ],
    });
    render(<UserManagementScreen />);
    await screen.findByText("new@x.test");
    // list filter still knows every role
    await screen.findByLabelText("Role: ROLE_ADMIN");
    await act(async () => {
      fireEvent.press(screen.getByText("+ Add"));
    });
    await screen.findByText("Create New User");
    // ROLE_FAMILY: filter chip + create-form chip; ROLE_ADMIN: filter chip only (not grantable)
    expect(screen.getAllByText("ROLE_FAMILY")).toHaveLength(2);
    expect(screen.getAllByText("ROLE_ADMIN")).toHaveLength(1);
  });
});

describe("UserManagementScreen live refresh (L0)", () => {
  it("a new search keeps the list on screen (no spinner) and a late older answer does not win", async () => {
    render(<UserManagementScreen />);
    await screen.findByText("new@x.test");
    let resolveOld: (v: unknown) => void = () => {};
    let resolveNew: (v: unknown) => void = () => {};
    mocks.getUsers
      .mockImplementationOnce(() => new Promise((r) => (resolveOld = r)))
      .mockImplementationOnce(() => new Promise((r) => (resolveNew = r)));
    const search = screen.getByPlaceholderText("Search by email or name");
    await act(async () => {
      fireEvent.changeText(search, "a");
    });
    await act(async () => {
      fireEvent.changeText(search, "ac");
    });
    // while both searches run, the current rows stay
    expect(screen.getByText("new@x.test")).toBeTruthy();
    await act(async () => {
      resolveNew({ items: [active], pagination: { totalPages: 1 } });
    });
    await act(async () => {
      resolveOld({ items: [invited], pagination: { totalPages: 1 } });
    });
    expect(screen.getByText("act@x.test")).toBeTruthy();
    expect(screen.queryByText("new@x.test")).toBeNull();
  });
});
