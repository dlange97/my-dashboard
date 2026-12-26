import React, { useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useGeocodeSuggestions, type GeocodeStatus } from "../../hooks/useGeocodeSuggestions";
import type { GeocodePlace } from "../../utils/geocoding";
import { colors, borderRadius, fontSize, spacing } from "../../theme";
import type { LatLon } from "./mapBridge";

type Translate = (key: string, fallback: string) => string;

interface Props {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  /** The user picked a suggestion: only then may the caller change coordinates. */
  onPick: (place: GeocodePlace) => void;
  /** events.manage: without it no request is made and the field is plain text. */
  canGeocode: boolean;
  lang?: "pl" | "en";
  bias?: LatLon | null;
  placeholder?: string;
  t: Translate;
}

function statusText(status: GeocodeStatus, retryIn: number | null, empty: boolean, t: Translate): string | null {
  switch (status) {
    case "loading":
      return t("events.geocode.searching", "Searching…");
    case "ready":
      return empty ? t("events.geocode.noResults", "No matching places. Pick the place on the map instead.") : null;
    case "rate_limited":
      return retryIn
        ? t("events.geocode.rateLimitedIn", "Too many searches. Try again in {s} s.").replace("{s}", String(retryIn))
        : t("events.geocode.rateLimited", "Too many searches. Try again in a moment.");
    case "unavailable":
      return t(
        "events.geocode.unavailable",
        "Address search is temporarily unavailable. You can pick the place on the map or enter coordinates.",
      );
    case "disabled":
      return t(
        "events.geocode.disabled",
        "Address suggestions are turned off. Enter the name yourself and pick the place on the map or enter coordinates.",
      );
    case "invalid":
      return t("events.geocode.invalid", "Enter a longer address or place name.");
    case "error":
      return t("events.geocode.error", "Couldn't load suggestions. You can still enter the place yourself.");
    default:
      return null;
  }
}

/**
 * Location name with address search through our geocoding proxy (G3). A search
 * is sent only from the keyboard "search" key or the button, never while typing.
 * The coordinates change only when a suggestion is picked (GEO-P13). Names are
 * rendered as plain <Text> (GEO-27). Every failure falls back to manual entry.
 */
export default function LocationSearchField({
  label,
  value,
  onChangeText,
  onPick,
  canGeocode,
  lang,
  bias,
  placeholder,
  t,
}: Props) {
  // The submitted text ("" after typing or picking) and a counter to send it again.
  const [search, setSearch] = useState({ text: "", attempt: 0 });
  const { places, attribution, status, retryInSeconds } = useGeocodeSuggestions(search.text, {
    enabled: canGeocode,
    lang,
    bias,
    attempt: search.attempt,
  });
  const submit = () => setSearch((previous) => ({ text: value, attempt: previous.attempt + 1 }));
  const clear = () => setSearch((previous) => ({ ...previous, text: "" }));
  const message = statusText(status, retryInSeconds, places.length === 0, t);
  const showList = status === "ready" && places.length > 0;

  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        style={styles.input}
        value={value}
        onChangeText={(text) => {
          clear();
          onChangeText(text);
        }}
        onSubmitEditing={canGeocode ? submit : undefined}
        returnKeyType={canGeocode ? "search" : "done"}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        accessibilityLabel={label}
        accessibilityHint={t("events.geocode.hint", "Type an address or place, without personal data.")}
        autoCorrect={false}
        maxLength={255}
        testID="location-search-input"
      />
      {canGeocode && status !== "forbidden" && status !== "disabled" ? (
        <Pressable
          style={({ pressed }) => [styles.searchButton, pressed && styles.itemPressed]}
          accessibilityRole="button"
          accessibilityState={{ disabled: !value.trim() || status === "loading" }}
          disabled={!value.trim() || status === "loading"}
          onPress={submit}
          testID="location-search-button"
        >
          <Text style={styles.searchButtonText}>{t("events.geocode.search", "Search address")}</Text>
        </Pressable>
      ) : null}
      {canGeocode && status !== "forbidden" ? (
        <Text style={styles.hint}>{t("events.geocode.hint", "Type an address or place, without personal data.")}</Text>
      ) : null}
      {message ? (
        <View style={styles.statusRow} accessibilityLiveRegion="polite">
          {status === "loading" ? <ActivityIndicator size="small" color={colors.primary} /> : null}
          <Text style={styles.status} testID="location-search-status">
            {message}
          </Text>
        </View>
      ) : null}
      {showList ? (
        <View style={styles.list} accessibilityRole="list" testID="location-suggestions">
          {places.map((place, index) => (
            <Pressable
              key={`${index}-${place.lat}-${place.lon}`}
              style={({ pressed }) => [styles.item, pressed && styles.itemPressed]}
              accessibilityRole="button"
              accessibilityLabel={place.displayName}
              onPress={() => {
                clear();
                onPick(place);
              }}
            >
              <Text style={styles.itemText} numberOfLines={2}>
                {place.displayName}
              </Text>
            </Pressable>
          ))}
          <Text
            style={styles.attribution}
            accessibilityRole="link"
            onPress={() => {
              Linking.openURL(attribution.url).catch(() => {});
            }}
            testID="location-suggestions-attribution"
          >
            {attribution.text}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  label: {
    fontSize: fontSize.sm,
    fontWeight: "600",
    color: colors.text,
    marginBottom: spacing.xs,
    marginTop: spacing.md,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    fontSize: fontSize.md,
    color: colors.text,
  },
  searchButton: {
    alignSelf: "flex-start",
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    marginTop: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
  },
  searchButtonText: { fontSize: fontSize.sm, fontWeight: "600", color: colors.primary },
  hint: { fontSize: fontSize.xs, color: colors.textSecondary, marginTop: spacing.xs },
  statusRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, marginTop: spacing.xs },
  status: { fontSize: fontSize.xs, color: colors.textSecondary, flexShrink: 1 },
  list: {
    marginTop: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    backgroundColor: colors.surface,
    overflow: "hidden",
  },
  item: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  itemPressed: { backgroundColor: colors.surfaceHover },
  itemText: { fontSize: fontSize.sm, color: colors.text },
  attribution: {
    fontSize: fontSize.xs,
    color: colors.textSecondary,
    textAlign: "right",
    textDecorationLine: "underline",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
  },
});
