import React, { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import Constants from "expo-constants";
import { colors, fontSize, spacing } from "../../theme";
import { MAP_HTML } from "./generated/mapHtml";
import {
  MAP_ORIGIN_WHITELIST,
  OSM_ATTRIBUTION,
  OSM_COPYRIGHT_URL,
  layersMessage,
  optionsMessage,
  parseMapMessage,
  shouldStartLoad,
  viewMessage,
  type LatLon,
  type MapLine,
  type MapMarker,
  type MapSelection,
} from "./mapBridge";

const APP_VERSION = String(Constants.expoConfig?.version ?? "1.0.0").replace(/[^0-9A-Za-z.-]/g, "");
/** Identifies the app to the OSM tile servers (tile usage policy, GEO-43). */
export const MAP_USER_AGENT_SUFFIX = `MyDashboard-mobile/${APP_VERSION}`;

const NO_MARKERS: MapMarker[] = [];
const NO_LINES: MapLine[] = [];

export interface LeafletMapProps {
  center: LatLon;
  zoom: number;
  markers?: MapMarker[];
  lines?: MapLine[];
  /** Point chosen by the user (red dot). */
  picked?: LatLon | null;
  selected?: MapSelection | null;
  /** false: a static preview (no pan/zoom, taps ignored). */
  interactive?: boolean;
  /** When given, a tap on the map reports its coordinates. */
  onPress?: (coord: LatLon) => void;
  /** A tap on one of `markers` (only ids that are on the map are reported). */
  onSelect?: (selection: MapSelection) => void;
  /** Lifts the attribution above an overlay covering the bottom of the map. */
  attributionBottom?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  accessibilityLabel?: string;
}

/**
 * OpenStreetMap map rendered by Leaflet inside a locked-down WebView (G3,
 * K21/K24, GEO-42/43). The page is bundled (no CDN), has a hash-based CSP that
 * allows only OSM tiles, and talks to RN only through validated JSON messages.
 * No Google or Apple map SDK is involved.
 */
export default function LeafletMap({
  center,
  zoom,
  markers = NO_MARKERS,
  lines = NO_LINES,
  picked = null,
  selected = null,
  interactive = true,
  onPress,
  onSelect,
  attributionBottom = 0,
  style,
  testID,
  accessibilityLabel,
}: LeafletMapProps) {
  const webRef = useRef<WebView<object>>(null);
  // Bumped on every "ready" from the page (first load and reloads): re-sends the state.
  const [loadCount, setLoadCount] = useState(0);
  const tapToPick = interactive && !!onPress;

  const post = useCallback((message: string) => {
    webRef.current?.postMessage(message);
  }, []);

  useEffect(() => {
    if (loadCount > 0) post(viewMessage(center, zoom));
  }, [loadCount, post, center.lat, center.lon, zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (loadCount > 0) post(optionsMessage(interactive, tapToPick));
  }, [loadCount, post, interactive, tapToPick]);

  useEffect(() => {
    if (loadCount > 0) post(layersMessage({ markers, lines, picked, selected }));
  }, [loadCount, post, markers, lines, picked, selected]);

  const handleMessage = useCallback(
    (event: WebViewMessageEvent) => {
      const msg = parseMapMessage(event?.nativeEvent?.data);
      if (!msg) return;
      if (msg.type === "ready") {
        setLoadCount((n) => n + 1);
        return;
      }
      if (msg.type === "press") {
        if (tapToPick) onPress?.({ lat: msg.lat, lon: msg.lon });
        return;
      }
      if (msg.type === "select" && onSelect) {
        if (markers.some((m) => m.kind === msg.kind && m.id === msg.id)) onSelect({ kind: msg.kind, id: msg.id });
      }
    },
    [tapToPick, onPress, onSelect, markers],
  );

  return (
    <View style={[styles.container, style]} testID={testID}>
      <View style={StyleSheet.absoluteFill} pointerEvents={interactive ? "auto" : "none"}>
        <WebView<object>
          ref={webRef}
          testID={testID ? `${testID}-webview` : undefined}
          accessibilityLabel={accessibilityLabel}
          source={{ html: MAP_HTML }}
          originWhitelist={MAP_ORIGIN_WHITELIST}
          onShouldStartLoadWithRequest={shouldStartLoad}
          onMessage={handleMessage}
          onRenderProcessGone={() => webRef.current?.reload()}
          onContentProcessDidTerminate={() => webRef.current?.reload()}
          applicationNameForUserAgent={MAP_USER_AGENT_SUFFIX}
          javaScriptEnabled
          javaScriptCanOpenWindowsAutomatically={false}
          setSupportMultipleWindows={false}
          allowFileAccess={false}
          allowFileAccessFromFileURLs={false}
          allowUniversalAccessFromFileURLs={false}
          allowsLinkPreview={false}
          allowsInlineMediaPlayback={false}
          mediaPlaybackRequiresUserAction
          mixedContentMode="never"
          geolocationEnabled={false}
          domStorageEnabled={false}
          thirdPartyCookiesEnabled={false}
          sharedCookiesEnabled={false}
          webviewDebuggingEnabled={false}
          textInteractionEnabled={false}
          setBuiltInZoomControls={false}
          overScrollMode="never"
          scrollEnabled={false}
          bounces={false}
          style={styles.webview}
        />
      </View>
      <Pressable
        style={[styles.attribution, { bottom: attributionBottom }]}
        accessibilityRole="link"
        accessibilityLabel={OSM_ATTRIBUTION}
        onPress={() => {
          Linking.openURL(OSM_COPYRIGHT_URL).catch(() => {});
        }}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        testID={testID ? `${testID}-attribution` : undefined}
      >
        <Text style={styles.attributionText}>{OSM_ATTRIBUTION}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { overflow: "hidden", backgroundColor: colors.border },
  webview: { flex: 1, backgroundColor: "transparent" },
  attribution: {
    position: "absolute",
    right: 0,
    backgroundColor: "rgba(255,255,255,0.9)",
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
    zIndex: 10,
  },
  attributionText: {
    color: colors.text,
    fontSize: fontSize.xs,
    textDecorationLine: "underline",
  },
});
