/**
 * K7 in the navigation: the More menu shows Notes for `notes.view` (no longer
 * `dashboard.view`), and the instance switch for users with several instances.
 */
import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { NavigationContainer } from "@react-navigation/native";
import MoreStackNavigator from "../navigation/MoreStackNavigator";

// The first render of a screen pays the cold module-transform cost (slow on
// bind-mounted node_modules in CI containers).
jest.setTimeout(60000);

let mockPermissions: string[] = [];
let mockInstances: string[] = ["inst-1"];
const mockSwitchInstance = jest.fn();

jest.mock("../context/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u1", instanceId: "inst-1", instances: mockInstances },
    hasPermission: (p: string) => mockPermissions.includes(p),
    switchInstance: mockSwitchInstance,
  }),
}));

jest.mock("../context/TranslationContext", () => ({
  useTranslation: () => ({ t: (_: string, fallback: string) => fallback }),
}));

jest.mock("../context/InboxContext", () => ({
  useInbox: () => ({ unreadCount: 0 }),
}));

jest.mock("../api/api", () => ({
  __esModule: true,
  default: {},
  setOnSessionExpired: jest.fn(),
  setOnInstanceInvalid: jest.fn(),
  refreshSession: jest.fn().mockResolvedValue(false),
  refreshSessionOutcome: jest.fn().mockResolvedValue('rejected'),
}));

function renderMenu() {
  return render(
    <NavigationContainer>
      <MoreStackNavigator />
    </NavigationContainer>,
  );
}

describe("More menu permissions (K7)", () => {
  beforeEach(() => {
    mockInstances = ["inst-1"];
    mockSwitchInstance.mockClear();
  });

  it("shows Notes with notes.view even without dashboard.view", async () => {
    mockPermissions = ["notes.view"];
    await renderMenu();
    expect(await screen.findByRole("button", { name: "Notes" }, { timeout: 5000 })).toBeTruthy();
  });

  it("hides Notes with dashboard.view alone", async () => {
    mockPermissions = ["dashboard.view", "events.view"];
    await renderMenu();
    await screen.findByRole("button", { name: "Calendar" }, { timeout: 5000 });
    expect(screen.queryByRole("button", { name: "Notes" })).toBeNull();
  });

  it("offers the instance switch only with several instances", async () => {
    mockPermissions = [];
    await renderMenu();
    await screen.findByRole("button", { name: "Profile" }, { timeout: 5000 });
    expect(screen.queryByRole("button", { name: "Switch instance" })).toBeNull();
  });

  it("opens the instance picker from the menu", async () => {
    mockPermissions = [];
    mockInstances = ["inst-1", "inst-2"];
    await renderMenu();
    await fireEvent.press(await screen.findByRole("button", { name: "Switch instance" }, { timeout: 5000 }));
    expect(mockSwitchInstance).toHaveBeenCalledTimes(1);
  });
});
