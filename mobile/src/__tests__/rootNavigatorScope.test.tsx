// L0M-02: another user or instance remounts the signed-in navigator, so screen data, live subscriptions and
// answers in flight of the previous scope cannot survive (also when /auth/me switches the instance alone).
import React from "react";
import { render, screen } from "@testing-library/react-native";
import { NavigationContainer } from "@react-navigation/native";

let mockAuth = { isAuthenticated: true, isReady: true, needsInstanceSelection: false, user: { id: "u1", instanceId: "inst-1" } };
jest.mock("../context/AuthContext", () => ({ useAuth: () => mockAuth }));
jest.mock("../components/ui/Snackbar", () => ({ useSnackbar: () => ({ hide: jest.fn(), show: jest.fn() }) }));

const mockMounts: string[] = [];
jest.mock("../navigation/MainTabNavigator", () => {
  const { Text: T } = jest.requireActual("react-native");
  return function MockTabs() {
    const ReactActual = jest.requireActual("react") as typeof React;
    ReactActual.useEffect(() => {
      mockMounts.push("mount");
    }, []);
    return <T>tabs</T>;
  };
});
jest.mock("../screens/LoginScreen", () => () => null);
jest.mock("../screens/CheckoutScreen", () => () => null);
jest.mock("../screens/SetPasswordScreen", () => () => null);
jest.mock("../screens/InstancePickerScreen", () => () => null);

import RootNavigator from "../navigation/RootNavigator";

function tree() {
  return (
    <NavigationContainer>
      <RootNavigator />
    </NavigationContainer>
  );
}

it("remounts the app screens when the instance or the user changes, not on a profile refresh", async () => {
  const view = render(tree());
  expect(await screen.findByText("tabs")).toBeTruthy();
  expect(mockMounts).toHaveLength(1);

  mockAuth = { ...mockAuth, user: { ...mockAuth.user } }; // same user and instance (e.g. /auth/me)
  view.rerender(tree());
  expect(mockMounts).toHaveLength(1);

  mockAuth = { ...mockAuth, user: { id: "u1", instanceId: "inst-2" } }; // /auth/me picked another instance
  view.rerender(tree());
  await screen.findByText("tabs");
  expect(mockMounts).toHaveLength(2);

  mockAuth = { ...mockAuth, user: { id: "u2", instanceId: "inst-2" } };
  view.rerender(tree());
  await screen.findByText("tabs");
  expect(mockMounts).toHaveLength(3);
});
