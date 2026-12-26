/**
 * W6 (SEC-02): sections that edit global resources need `platform.manage`;
 * the permission decides, never the role name.
 */
import React from "react";
import { render, screen, waitFor } from "@testing-library/react-native";
import SettingsScreen from "../screens/SettingsScreen";

jest.setTimeout(60000);

const auth = { permissions: [] as string[], roles: ["ROLE_ADMIN"] };

jest.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "me", roles: auth.roles, permissions: auth.permissions },
    hasPermission: (p: string) => auth.permissions.includes(p),
  }),
}));
jest.mock("../context/TranslationContext", () => ({
  useTranslation: () => ({ t: (_: string, fallback: string) => fallback }),
}));
jest.mock("../api/api", () => ({
  __esModule: true,
  default: {
    getAccessSettings: jest.fn(),
    getJwtSessionSettings: jest.fn(),
    getNotificationTemplate: jest.fn(),
    getAdminTranslations: jest.fn(),
    deleteRole: jest.fn(),
  },
}));

import api from "../api/api";
const mocks = api as unknown as Record<string, jest.Mock>;

beforeEach(() => {
  jest.clearAllMocks();
  mocks.getAccessSettings.mockResolvedValue({
    permissions: ["todos.view"],
    roleDefinitions: [
      { id: 7, name: "Custom", slug: "ROLE_CUSTOM", permissions: ["todos.view"], isSystem: false, assignedUsersCount: 0 },
    ],
  });
  mocks.getJwtSessionSettings.mockResolvedValue({ items: [] });
  mocks.getNotificationTemplate.mockResolvedValue(null);
  mocks.getAdminTranslations.mockResolvedValue({ items: [] });
});

describe("SettingsScreen (W6)", () => {
  it("without platform.manage: roles are read-only, session and translations hidden (even for ROLE_ADMIN)", async () => {
    auth.permissions = ["settings.view", "settings.manage"];
    auth.roles = ["ROLE_ADMIN"];
    render(<SettingsScreen />);
    await screen.findByText(/requires the platform permission \(platform\.manage\)/);
    await screen.findByText("ROLE_CUSTOM");
    expect(screen.queryByText("Remove")).toBeNull();
    expect(screen.queryByText("🪪 JWT Session")).toBeNull();
    expect(screen.queryByText("🌐 Translations")).toBeNull();
    expect(screen.getByText("🔔 Notifications")).toBeTruthy();
  });

  it("with platform.manage: roles are editable and global sections are shown", async () => {
    auth.permissions = ["settings.view", "platform.manage"];
    auth.roles = ["ROLE_USER"];
    render(<SettingsScreen />);
    await screen.findByText("ROLE_CUSTOM");
    await waitFor(() => expect(screen.getByText("Remove")).toBeTruthy());
    expect(screen.queryByText(/requires the platform permission/)).toBeNull();
    expect(screen.getByText("🪪 JWT Session")).toBeTruthy();
    expect(screen.getByText("🌐 Translations")).toBeTruthy();
  });
});
