import { useContext } from "react";
import { SafeAreaInsetsContext, type EdgeInsets } from "react-native-safe-area-context";

const NONE: EdgeInsets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * System bar insets (the app draws edge to edge on Android). Zero without a
 * SafeAreaProvider, unlike useSafeAreaInsets, which throws (tests of one screen).
 */
export function useScreenInsets(): EdgeInsets {
  return useContext(SafeAreaInsetsContext) ?? NONE;
}
