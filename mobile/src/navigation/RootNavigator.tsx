import React from "react";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { useAuth } from "../context/AuthContext";
import { useSessionScope } from "../context/sessionScope";

import LoginScreen from "../screens/LoginScreen";
import CheckoutScreen from "../screens/CheckoutScreen";
import SetPasswordScreen from "../screens/SetPasswordScreen";
import InstancePickerScreen from "../screens/InstancePickerScreen";
import MainTabNavigator from "./MainTabNavigator";

import type { AuthStackParamList, RootStackParamList } from "./types";

const AuthStack = createNativeStackNavigator<AuthStackParamList>();
const RootStack = createNativeStackNavigator<RootStackParamList>();

function AuthNavigator() {
  return (
    <AuthStack.Navigator screenOptions={{ headerShown: false }}>
      <AuthStack.Screen name="Login" component={LoginScreen} />
      <AuthStack.Screen name="Checkout" component={CheckoutScreen} />
      <AuthStack.Screen name="SetPassword" component={SetPasswordScreen} />
    </AuthStack.Navigator>
  );
}

function AppNavigator() {
  const { needsInstanceSelection } = useAuth();

  return (
    <RootStack.Navigator screenOptions={{ headerShown: false }}>
      {needsInstanceSelection ? (
        <RootStack.Screen
          name="InstancePicker"
          component={InstancePickerScreen}
        />
      ) : (
        <RootStack.Screen name="MainTabs" component={MainTabNavigator} />
      )}
    </RootStack.Navigator>
  );
}

export default function RootNavigator() {
  const { isAuthenticated, isReady } = useAuth();
  // L0M-02: another user or instance remounts every screen, so no data, subscription or answer in flight
  // of the previous scope survives (also when /auth/me switches the instance without the picker).
  const scope = useSessionScope();

  // While the auth context is bootstrapping, show nothing (splash screen is still visible)
  if (!isReady) return null;

  return isAuthenticated ? <AppNavigator key={scope} /> : <AuthNavigator />;
}
