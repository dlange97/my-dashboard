import React, { useEffect, useState, useCallback } from "react";
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  TextInput,
  StyleSheet,
  Alert,
  RefreshControl,
  Modal,
  ScrollView,
  Platform,
  Linking,
  ActivityIndicator,
} from "react-native";
import { format } from "date-fns";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import api from "../api/api";
import { localParts, toInstant } from "../utils/eventTime";
import { apiErrorMessage } from "../api/errors";
import { fillTemplate, useDeleteWithUndo } from "../hooks/useDeleteWithUndo";
import { Button, Pagination, ShareUserModal } from "../components/ui";
import { colors, borderRadius, fontSize, spacing, shadows } from "../theme";
import { useScreenInsets } from "../hooks/useScreenInsets";
import type { AppEvent } from "../types";
import { useLiveResource } from "../live/useLiveResource";
import { LIVE } from "../live/invalidate";
import RemoteChangeNotice from "../components/ui/RemoteChangeNotice";
import { localized } from "../utils/shoppingCategories";
import LeafletMap from "../components/map/LeafletMap";
import LocationSearchField from "../components/map/LocationSearchField";
import { buildMapsUrl } from "../components/map/mapLinks";
import type { LatLon } from "../components/map/mapBridge";
import { reverseGeocodeName } from "../utils/reverseGeocode";
import { cleanDisplayName, formatCoords } from "../utils/geocoding";

interface PickerView extends LatLon {
  zoom: number;
}

const DEFAULT_PICKER_VIEW: PickerView = { lat: 52.2297, lon: 21.0122, zoom: 6 };
const PICKED_ZOOM = 14;

const geocodeLang = (locale: string | undefined): "pl" | "en" =>
  String(locale ?? "").toLowerCase().startsWith("pl") ? "pl" : "en";

function parseLatLon(latRaw: unknown, lonRaw: unknown) {
  // Empty or missing values are "no location", not 0,0 (Number("") === 0).
  if (String(latRaw ?? "").trim() === "" || String(lonRaw ?? "").trim() === "") return null;
  const lat = Number(
    String(latRaw ?? "")
      .trim()
      .replace(",", "."),
  );
  const lon = Number(
    String(lonRaw ?? "")
      .trim()
      .replace(",", "."),
  );
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

// ── Event Detail Modal ──────────────────────────────────────────────────

function EventDetailModal({
  event,
  visible,
  onClose,
  onEdit,
  canManage,
}: {
  event: AppEvent | null;
  visible: boolean;
  onClose: () => void;
  onEdit: () => void;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  if (!event) return null;

  const parsedLocation = parseLatLon(event.location?.lat, event.location?.lon);
  const hasLocation = parsedLocation != null;
  const lat = parsedLocation?.lat ?? null;
  const lon = parsedLocation?.lon ?? null;

  const openMaps = () => {
    if (!parsedLocation) return;
    // K25: coordinates only, the event title never leaves the app.
    const url = buildMapsUrl(parsedLocation.lat, parsedLocation.lon, Platform.OS);
    if (url) Linking.openURL(url).catch(() => {});
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <TouchableOpacity
        style={detailStyles.overlay}
        activeOpacity={1}
        onPress={onClose}
      >
        <View style={detailStyles.sheet} onStartShouldSetResponder={() => true}>
          {/* handle */}
          <View style={detailStyles.handle} />

          {/* Title row */}
          <View style={detailStyles.titleRow}>
            <View style={detailStyles.dot} />
            <Text style={detailStyles.title} numberOfLines={2}>
              {event.title}
            </Text>
          </View>

          {/* Date */}
          <View style={detailStyles.row}>
            <Text style={detailStyles.rowIcon}>🕐</Text>
            <View>
              <Text style={detailStyles.rowLabel}>
                {t("events.previewStart", "Start")}
              </Text>
              <Text style={detailStyles.rowValue}>
                {format(new Date(event.startAt), "d MMM yyyy, HH:mm")}
              </Text>
            </View>
          </View>

          {event.endAt && (
            <View style={detailStyles.row}>
              <Text style={detailStyles.rowIcon}>🏁</Text>
              <View>
                <Text style={detailStyles.rowLabel}>
                  {t("events.previewEnd", "End")}
                </Text>
                <Text style={detailStyles.rowValue}>
                  {format(new Date(event.endAt), "d MMM yyyy, HH:mm")}
                </Text>
              </View>
            </View>
          )}

          {/* Description */}
          {!!event.description && (
            <View style={detailStyles.row}>
              <Text style={detailStyles.rowIcon}>📝</Text>
              <View style={{ flex: 1 }}>
                <Text style={detailStyles.rowLabel}>
                  {t("events.form.descriptionLabel", "Description")}
                </Text>
                <Text style={detailStyles.rowValue}>{event.description}</Text>
              </View>
            </View>
          )}

          {/* Location */}
          {(hasLocation || event.location?.display_name) && (
            <View style={[detailStyles.row, detailStyles.locationRow]}>
              <Text style={detailStyles.rowIcon}>📍</Text>
              <View style={{ flex: 1 }}>
                <Text style={detailStyles.rowLabel}>
                  {t("events.previewLocation", "Location")}
                </Text>
                <Text
                  style={[
                    detailStyles.rowValue,
                    hasLocation && detailStyles.locationLink,
                  ]}
                >
                  {event.location?.display_name ??
                    `${Number(event.location!.lat).toFixed(5)}, ${Number(event.location!.lon).toFixed(5)}`}
                </Text>

                {hasLocation && lat != null && lon != null && (
                  <>
                    <LeafletMap
                      style={detailStyles.mapPreview}
                      center={{ lat, lon }}
                      zoom={15}
                      picked={{ lat, lon }}
                      interactive={false}
                      testID="event-detail-map"
                      accessibilityLabel={t("events.previewLocation", "Location")}
                    />
                    <TouchableOpacity
                      onPress={openMaps}
                      activeOpacity={0.85}
                      accessibilityRole="link"
                      testID="event-open-in-maps"
                    >
                      <Text style={detailStyles.openMapsHint}>
                        {t("events.openInMaps", "Open in Maps")}
                      </Text>
                    </TouchableOpacity>
                  </>
                )}
              </View>
            </View>
          )}

          {/* Actions */}
          <View style={detailStyles.actions}>
            <Button
              title={t("common.close", "Close")}
              variant="secondary"
              onPress={onClose}
            />
            {canManage && (
              <Button title={t("common.edit", "Edit")} onPress={onEdit} />
            )}
          </View>
        </View>
      </TouchableOpacity>
    </Modal>
  );
}

const detailStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    padding: spacing.xxl,
    paddingTop: spacing.md,
    ...shadows.lg,
  },
  handle: {
    width: 40,
    height: 4,
    backgroundColor: colors.border,
    borderRadius: 99,
    alignSelf: "center",
    marginBottom: spacing.lg,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginBottom: spacing.lg,
  },
  dot: {
    width: 12,
    height: 12,
    borderRadius: 99,
    backgroundColor: colors.primary,
    flexShrink: 0,
  },
  title: {
    fontSize: fontSize.xl,
    fontWeight: "700",
    color: colors.text,
    flex: 1,
  },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.md,
    marginBottom: spacing.md,
  },
  rowIcon: {
    fontSize: 18,
    marginTop: 2,
    width: 24,
    textAlign: "center",
  },
  rowLabel: {
    fontSize: fontSize.xs,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.5,
    color: colors.textMuted,
    marginBottom: 2,
  },
  rowValue: {
    fontSize: fontSize.md,
    color: colors.text,
    fontWeight: "500",
  },
  locationRow: {
    backgroundColor: colors.background,
    borderRadius: borderRadius.md,
    padding: spacing.sm,
    marginLeft: -spacing.sm,
  },
  locationLink: {
    color: colors.primary,
    textDecorationLine: "underline",
  },
  openMapsHint: {
    fontSize: fontSize.sm,
    color: colors.primary,
    fontWeight: "600",
    paddingVertical: spacing.sm,
    textAlign: "center",
    minHeight: 44,
    textAlignVertical: "center",
  },
  mapPreview: {
    marginTop: spacing.sm,
    height: 130,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
});

/** The form values of an event: what "edited" (K30) and "changed elsewhere" are measured against. */
function formValuesOf(event: AppEvent | null | undefined): string[] {
  return [
    event?.title ?? "",
    event?.description ?? "",
    localParts(event?.startAt).date,
    localParts(event?.startAt).time,
    localParts(event?.endAt).date,
    localParts(event?.endAt).time,
    event?.location?.display_name ?? "",
    event?.location?.lat != null ? String(event.location.lat) : "",
    event?.location?.lon != null ? String(event.location.lon) : "",
  ];
}

// ── Event Form Modal ────────────────────────────────────────────────────

function EventFormModal({
  visible,
  initial,
  latest,
  removed = false,
  onAdopt,
  onSave,
  onCancel,
}: {
  visible: boolean;
  initial?: AppEvent | null;
  /** The event as the API returns it now (live refresh); undefined while unknown. */
  latest?: AppEvent;
  /** K31: deleted or access revoked while editing: the typed text stays to copy, saving is blocked. */
  removed?: boolean;
  onAdopt?: (event: AppEvent) => void;
  onSave: (data: Partial<AppEvent>) => void;
  onCancel: () => void;
}) {
  const { t, locale } = useTranslation();
  const { hasPermission } = useAuth();
  const canGeocode = hasPermission("events.manage");
  const lang = geocodeLang(locale);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [startDate, setStartDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endDate, setEndDate] = useState("");
  const [endTime, setEndTime] = useState("");
  const [locationName, setLocationName] = useState("");
  /** Whether the name was filled from a suggestion/map lookup (then a new lookup may replace it). */
  const [nameFromGeocode, setNameFromGeocode] = useState(false);
  const [locationLat, setLocationLat] = useState("");
  const [locationLon, setLocationLon] = useState("");
  const [pickerView, setPickerView] = useState<PickerView>(DEFAULT_PICKER_VIEW);
  const [picked, setPicked] = useState<LatLon | null>(null);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [resolvingName, setResolvingName] = useState(false);
  // Remounts the location field (and its suggestion state) per form session.
  const [fieldSession, setFieldSession] = useState(0);

  useEffect(() => {
    const initialCoords = initial
      ? parseLatLon(initial.location?.lat, initial.location?.lon)
      : null;
    setTitle(initial?.title ?? "");
    setDescription(initial?.description ?? "");
    const start = localParts(initial?.startAt);
    const end = localParts(initial?.endAt);
    setStartDate(start.date);
    setStartTime(start.time);
    setEndDate(end.date);
    setEndTime(end.time);
    setLocationName(initial?.location?.display_name ?? "");
    setNameFromGeocode(false);
    setLocationLat(initial?.location?.lat != null ? String(initial.location.lat) : "");
    setLocationLon(initial?.location?.lon != null ? String(initial.location.lon) : "");
    setPicked(initialCoords);
    setPickerView(initialCoords ? { ...initialCoords, zoom: PICKED_ZOOM } : DEFAULT_PICKER_VIEW);
    setPickerVisible(false);
    setResolvingName(false);
    setFieldSession((n) => n + 1);
  }, [initial, visible]);

  const currentCoords = parseLatLon(locationLat, locationLon);

  // K30 / AC-6: an untouched form follows the server in place; an edited one keeps the draft and says so.
  const typed = [title, description, startDate, startTime, endDate, endTime, locationName, locationLat, locationLon];
  const loaded = formValuesOf(initial);
  const edited = typed.some((value, index) => value !== loaded[index]);
  const stale = !!latest && !!initial && formValuesOf(latest).join("\u0000") !== loaded.join("\u0000");
  useEffect(() => {
    if (visible && stale && !edited && latest) onAdopt?.(latest);
  }, [visible, stale, edited, latest, onAdopt]);

  // GEO-P13: coordinates change only when the user picks a suggestion.
  const applyPlace = (place: { lat: number; lon: number; displayName: string }) => {
    setLocationName(place.displayName);
    setNameFromGeocode(true);
    setLocationLat(String(place.lat));
    setLocationLon(String(place.lon));
    setPicked({ lat: place.lat, lon: place.lon });
    setPickerView({ lat: place.lat, lon: place.lon, zoom: PICKED_ZOOM });
  };

  const openMapPicker = () => {
    if (currentCoords) {
      setPicked(currentCoords);
      setPickerView({ ...currentCoords, zoom: PICKED_ZOOM });
    }
    setPickerVisible(true);
  };

  const confirmPickedLocation = async () => {
    if (!picked) {
      Alert.alert(
        t("common.validation", "Validation"),
        t("events.form.tapMapFirst", "Tap on the map to choose location."),
      );
      return;
    }
    const point = picked;
    setLocationLat(String(point.lat));
    setLocationLon(String(point.lon));
    setPickerVisible(false);
    // Reverse lookup only fills a name the user did not type themselves.
    if (!canGeocode || (locationName.trim() && !nameFromGeocode)) return;
    setResolvingName(true);
    const name = await reverseGeocodeName(point.lat, point.lon, { lang });
    setResolvingName(false);
    if (name) {
      setLocationName(name);
      setNameFromGeocode(true);
    }
  };

  const handleSave = () => {
    if (removed || !title.trim() || !startDate) return;
    const latRaw = locationLat.trim().replace(",", ".");
    const lonRaw = locationLon.trim().replace(",", ".");
    const hasAnyCoord = latRaw.length > 0 || lonRaw.length > 0;

    if ((latRaw && !lonRaw) || (!latRaw && lonRaw)) {
      Alert.alert(
        t("common.validation", "Validation"),
        t(
          "events.form.locationCoordsPair",
          "Provide both latitude and longitude.",
        ),
      );
      return;
    }

    const displayName = cleanDisplayName(locationName);
    // A place name without coordinates is kept (as on the web).
    let location: AppEvent["location"] | null = displayName ? { lat: null, lon: null, display_name: displayName } : null;
    if (hasAnyCoord) {
      const coords = parseLatLon(latRaw, lonRaw);
      if (!coords) {
        Alert.alert(
          t("common.validation", "Validation"),
          t(
            "events.form.locationCoordsInvalid",
            "Latitude must be between -90 and 90, and longitude between -180 and 180.",
          ),
        );
        return;
      }
      location = {
        lat: coords.lat,
        lon: coords.lon,
        ...(displayName ? { display_name: displayName } : {}),
      };
    }

    onSave({
      title: title.trim(),
      description: description.trim(),
      startAt: toInstant(startDate, startTime || "00:00"),
      endAt: endDate ? toInstant(endDate, endTime || "23:59") : null,
      location,
    });
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onCancel}
    >
      <TouchableOpacity
        style={formStyles.overlay}
        activeOpacity={1}
        onPress={onCancel}
      >
        <ScrollView
          contentContainerStyle={formStyles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={formStyles.card} onStartShouldSetResponder={() => true}>
            <Text style={formStyles.heading}>
              {initial
                ? t("events.form.editTitle", "Edit Event")
                : t("events.form.createTitle", "New Event")}
            </Text>

            <Text style={formStyles.label}>
              {t("events.form.titleLabel", "Title *")}
            </Text>
            <TextInput
              style={formStyles.input}
              value={title}
              onChangeText={setTitle}
              placeholder={t("events.form.titlePlaceholder", "Event title")}
              placeholderTextColor={colors.textMuted}
              autoFocus
            />

            <Text style={formStyles.label}>
              {t("events.form.descriptionLabel", "Description")}
            </Text>
            <TextInput
              style={[formStyles.input, { minHeight: 60 }]}
              value={description}
              onChangeText={setDescription}
              placeholder={t(
                "events.form.descriptionPlaceholder",
                "Optional details…",
              )}
              placeholderTextColor={colors.textMuted}
              multiline
            />

            <View style={formStyles.row}>
              <View style={formStyles.halfField}>
                <Text style={formStyles.label}>
                  {t("events.form.startDateLabel", "Start Date *")}
                </Text>
                <TextInput
                  style={formStyles.input}
                  value={startDate}
                  onChangeText={setStartDate}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={colors.textMuted}
                />
              </View>
              <View style={formStyles.halfField}>
                <Text style={formStyles.label}>
                  {t("events.form.startTimeLabel", "Start Time")}
                </Text>
                <TextInput
                  style={formStyles.input}
                  value={startTime}
                  onChangeText={setStartTime}
                  placeholder="HH:MM"
                  placeholderTextColor={colors.textMuted}
                />
              </View>
            </View>

            <LocationSearchField
              key={fieldSession}
              label={t("events.form.locationNameLabel", "Location name")}
              value={locationName}
              onChangeText={(text) => {
                setLocationName(text);
                setNameFromGeocode(false);
              }}
              onPick={applyPlace}
              canGeocode={canGeocode}
              lang={lang}
              bias={currentCoords}
              placeholder={t("events.form.locationNamePlaceholder", "e.g. Main Square")}
              t={t}
            />
            <View style={formStyles.locationActionsRow}>
              <TouchableOpacity
                style={formStyles.mapPickBtn}
                activeOpacity={0.8}
                onPress={openMapPicker}
              >
                <Text style={formStyles.mapPickBtnText}>
                  {t("events.form.pickFromMap", "Pick from map")}
                </Text>
              </TouchableOpacity>
              {resolvingName && (
                <View style={formStyles.geocodeIndicator}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={formStyles.geocodeText}>
                    {t("events.form.findingLocation", "Finding location…")}
                  </Text>
                </View>
              )}
            </View>

            <View style={formStyles.row}>
              <View style={formStyles.halfField}>
                <Text style={formStyles.label}>
                  {t("events.form.latitudeLabel", "Latitude")}
                </Text>
                <TextInput
                  style={formStyles.input}
                  value={locationLat}
                  onChangeText={setLocationLat}
                  placeholder="52.2297"
                  placeholderTextColor={colors.textMuted}
                  keyboardType="decimal-pad"
                />
              </View>
              <View style={formStyles.halfField}>
                <Text style={formStyles.label}>
                  {t("events.form.longitudeLabel", "Longitude")}
                </Text>
                <TextInput
                  style={formStyles.input}
                  value={locationLon}
                  onChangeText={setLocationLon}
                  placeholder="21.0122"
                  placeholderTextColor={colors.textMuted}
                  keyboardType="decimal-pad"
                />
              </View>
            </View>

            <View style={formStyles.row}>
              <View style={formStyles.halfField}>
                <Text style={formStyles.label}>
                  {t("events.form.endDateLabel", "End Date")}
                </Text>
                <TextInput
                  style={formStyles.input}
                  value={endDate}
                  onChangeText={setEndDate}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={colors.textMuted}
                />
              </View>
              <View style={formStyles.halfField}>
                <Text style={formStyles.label}>
                  {t("events.form.endTimeLabel", "End Time")}
                </Text>
                <TextInput
                  style={formStyles.input}
                  value={endTime}
                  onChangeText={setEndTime}
                  placeholder="HH:MM"
                  placeholderTextColor={colors.textMuted}
                />
              </View>
            </View>

            {removed && (
              <Text style={formStyles.label} accessibilityRole="alert" testID="event-removed">
                {t(
                  "live.removedOrNoAccessEvent",
                  localized(
                    locale,
                    "This event was deleted or you no longer have access to it. It can't be saved; you can still copy your text.",
                    "To wydarzenie zostało usunięte albo nie masz już do niego dostępu. Nie da się go zapisać; możesz skopiować swój tekst.",
                  ),
                )}
              </Text>
            )}
            {!removed && stale && edited && latest && (
              <RemoteChangeNotice
                resourceType="event"
                resourceId={latest.id}
                onReload={() => onAdopt?.(latest)}
                testID="event-remote-changed"
              />
            )}

            <View style={formStyles.actions}>
              <Button
                title={t("common.cancel", "Cancel")}
                variant="secondary"
                onPress={onCancel}
              />
              <Button
                title={
                  initial
                    ? t("events.form.saveChanges", "Save Changes")
                    : t("events.add", "Add Event")
                }
                onPress={handleSave}
                disabled={removed}
              />
            </View>
          </View>
        </ScrollView>
      </TouchableOpacity>

      <Modal
        visible={pickerVisible}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setPicked(currentCoords);
          setPickerVisible(false);
        }}
      >
        <View style={pickerStyles.overlay}>
          <View style={pickerStyles.sheet}>
            <Text style={pickerStyles.title}>
              {t("events.form.pickFromMap", "Pick from map")}
            </Text>
            <Text style={pickerStyles.subtitle}>
              {t(
                "events.form.mapPickHint",
                "Tap on the map to choose event location.",
              )}
            </Text>

            {pickerVisible && (
              <LeafletMap
                style={pickerStyles.map}
                center={pickerView}
                zoom={pickerView.zoom}
                picked={picked}
                onPress={setPicked}
                testID="event-location-picker-map"
                accessibilityLabel={t("events.form.pickFromMap", "Pick from map")}
              />
            )}

            <View style={pickerStyles.coordsRow}>
              <Text style={pickerStyles.coordsText}>
                {picked
                  ? formatCoords(picked.lat, picked.lon)
                  : t("events.form.noLocationPicked", "No point selected")}
              </Text>
            </View>

            <View style={pickerStyles.actions}>
              <Button
                title={t("common.cancel", "Cancel")}
                variant="secondary"
                onPress={() => {
                  setPicked(currentCoords);
                  setPickerVisible(false);
                }}
              />
              <Button
                title={t("common.apply", "Apply")}
                onPress={confirmPickedLocation}
              />
            </View>
          </View>
        </View>
      </Modal>
    </Modal>
  );
}

const formStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: "flex-end",
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: "flex-end",
  },
  card: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    padding: spacing.xxl,
    ...shadows.lg,
  },
  heading: {
    fontSize: fontSize.xl,
    fontWeight: "700",
    color: colors.text,
    marginBottom: spacing.lg,
  },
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
  row: {
    flexDirection: "row",
    gap: spacing.md,
  },
  halfField: {
    flex: 1,
  },
  locationActionsRow: {
    marginTop: spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    flexWrap: "wrap",
  },
  mapPickBtn: {
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: borderRadius.full,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.background,
  },
  mapPickBtnText: {
    color: colors.primary,
    fontWeight: "700",
    fontSize: fontSize.sm,
  },
  geocodeIndicator: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  geocodeText: {
    fontSize: fontSize.xs,
    color: colors.textMuted,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: spacing.sm,
    marginTop: spacing.xxl,
  },
});

const pickerStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: "flex-end",
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadows.lg,
  },
  title: {
    fontSize: fontSize.lg,
    fontWeight: "700",
    color: colors.text,
  },
  subtitle: {
    fontSize: fontSize.sm,
    color: colors.textMuted,
  },
  map: {
    height: 260,
    borderRadius: borderRadius.md,
  },
  coordsRow: {
    marginTop: spacing.xs,
  },
  coordsText: {
    fontSize: fontSize.sm,
    color: colors.textSecondary,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
});

// ── Events List Screen ──────────────────────────────────────────────────

const PAGE_SIZE = 10;
const NO_EVENTS: AppEvent[] = [];
const EVENT_KEYS = [LIVE.events];

export default function EventsScreen() {
  const insets = useScreenInsets();
  const { user, hasPermission } = useAuth();
  const { t } = useTranslation();
  const canManage = hasPermission("events.manage");
  const deleteWithUndo = useDeleteWithUndo();
  // L0: first load shows "Loading", later refreshes are silent and keep the list (useLiveResource)
  const resource = useLiveResource<AppEvent[]>({ keys: EVENT_KEYS, fetch: async () => (await api.getEvents()) ?? [] });
  const events = resource.data ?? NO_EVENTS;
  const { mutate, refreshing, refresh: handleRefresh } = resource;
  const setEvents = useCallback((update: (prev: AppEvent[]) => AppEvent[]) => mutate((prev) => update(prev ?? [])), [mutate]);
  const loading = resource.initialLoading;
  const [page, setPage] = useState(1);

  // Form
  const [formVisible, setFormVisible] = useState(false);
  const [editEvent, setEditEvent] = useState<AppEvent | null>(null);

  // Detail preview
  const [detailEvent, setDetailEvent] = useState<AppEvent | null>(null);

  // Share
  const [shareTarget, setShareTarget] = useState<AppEvent | null>(null);


  const handleSave = async (data: Partial<AppEvent>) => {
    try {
      if (editEvent) {
        const updated = await api.updateEvent(editEvent.id, data);
        setEvents((prev) =>
          prev.map((e) => (e.id === updated.id ? updated : e)),
        );
      } else {
        const created = await api.createEvent(data);
        setEvents((prev) => [...prev, created]);
      }
      setFormVisible(false);
      setEditEvent(null);
    } catch (err: unknown) {
      Alert.alert(t("common.error", "Error"), apiErrorMessage(err, "Failed"));
    }
  };

  const handleDelete = (event: AppEvent) => {
    Alert.alert(
      t("common.confirmDelete", "Delete"),
      t("events.confirmDelete", "Delete this event?"),
      [
        { text: t("common.cancel", "Cancel"), style: "cancel" },
        {
          text: t("common.delete", "Delete"),
          style: "destructive",
          onPress: async () => {
            // K6: to the trash, "Undo" restores the event.
            try {
              await deleteWithUndo<AppEvent>({
                resource: "events",
                id: event.id,
                remove: () => api.deleteEvent(event.id),
                onRemoved: () =>
                  setEvents((prev) => prev.filter((e) => e.id !== event.id)),
                onRestored: (restored) =>
                  setEvents((prev) =>
                    prev.some((e) => e.id === restored.id)
                      ? prev
                      : [...prev, restored],
                  ),
                message: fillTemplate(
                  t("events.toast.deleted", "Deleted “{name}”."),
                  { name: event.title },
                ),
                restoreErrorMessage: t(
                  "events.restoreError",
                  "Couldn't restore the event.",
                ),
              });
            } catch (err: unknown) {
              Alert.alert(
                t("common.error", "Error"),
                apiErrorMessage(
                  err,
                  t("events.deleteError", "Couldn't delete the event."),
                ),
              );
            }
          },
        },
      ],
    );
  };

  const handleShare = async (selectedUser: { id: string }) => {
    if (!shareTarget) return;
    try {
      const updated = await api.shareEvent(shareTarget.id, selectedUser.id);
      setEvents((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
      setShareTarget(null);
    } catch (err: unknown) {
      Alert.alert(t("common.error", "Error"), apiErrorMessage(err, "Failed to share"));
    }
  };

  const totalPages = Math.max(1, Math.ceil(events.length / PAGE_SIZE));
  // a background refresh that removed items must not leave an empty page behind
  const shownPage = Math.min(page, totalPages);
  const paged = events.slice((shownPage - 1) * PAGE_SIZE, shownPage * PAGE_SIZE);

  // the open views follow the refreshed list
  const latestEdited = editEvent ? events.find((e) => e.id === editEvent.id) : undefined;
  const editedRemoved = formVisible && !!editEvent && resource.data !== undefined && !latestEdited;
  const shownDetail = detailEvent ? (events.find((e) => e.id === detailEvent.id) ?? detailEvent) : null;

  const renderItem = ({ item }: { item: AppEvent }) => {
    const startDate = item.startAt ? new Date(item.startAt) : null;
    return (
      <TouchableOpacity
        style={styles.eventCard}
        onPress={() => setDetailEvent(item)}
        activeOpacity={0.75}
      >
        <View style={styles.eventLeft}>
          {startDate && (
            <View style={styles.dateBadge}>
              <Text style={styles.dateDay}>{format(startDate, "d")}</Text>
              <Text style={styles.dateMonth}>{format(startDate, "MMM")}</Text>
            </View>
          )}
          <View style={styles.eventInfo}>
            <Text style={styles.eventTitle}>{item.title}</Text>
            <View style={styles.eventMeta}>
              {item.startAt && (
                <Text style={styles.metaText}>
                  🕐 {format(new Date(item.startAt), "HH:mm")}
                  {item.endAt && ` – ${format(new Date(item.endAt), "HH:mm")}`}
                </Text>
              )}
              {item.location?.display_name && (
                <Text style={styles.metaText} numberOfLines={1}>
                  📍 {item.location.display_name.split(",")[0]}
                </Text>
              )}
            </View>
            {item.description ? (
              <Text style={styles.eventDesc} numberOfLines={2}>
                {item.description}
              </Text>
            ) : null}
          </View>
        </View>
        {canManage && (
          <View style={styles.eventActions}>
            {item.ownerId === user?.id && (
              <TouchableOpacity onPress={() => setShareTarget(item)}>
                <Text style={styles.actionIcon}>👥</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              onPress={() => {
                setEditEvent(item);
                setFormVisible(true);
              }}
            >
              <Text style={styles.actionIcon}>✏️</Text>
            </TouchableOpacity>
            {item.ownerId === user?.id && (
              <TouchableOpacity
                onPress={() => handleDelete(item)}
                accessibilityRole="button"
                accessibilityLabel={t("common.delete", "Delete")}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              >
                <Text style={styles.actionIcon}>🗑</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </TouchableOpacity>
    );
  };

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: spacing.lg + insets.top }]}>
        <Text style={styles.headerTitle}>{t("nav.events", "Events")}</Text>
      </View>

      {canManage && (
        <TouchableOpacity
          style={styles.addBtnRow}
          onPress={() => {
            setEditEvent(null);
            setFormVisible(true);
          }}
        >
          <Text style={styles.addBtnText}>
            ＋ {t("events.add", "Add Event")}
          </Text>
        </TouchableOpacity>
      )}

      <FlatList
        data={paged}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />
        }
        ListEmptyComponent={
          loading ? (
            <Text style={styles.statusText}>
              {t("common.loading", "Loading…")}
            </Text>
          ) : (
            <Text style={styles.statusText}>
              {t("events.empty", "No events")}
            </Text>
          )
        }
        ListFooterComponent={
          <Pagination
            page={shownPage}
            totalPages={totalPages}
            onPageChange={setPage}
          />
        }
      />

      <EventDetailModal
        event={shownDetail}
        visible={!!detailEvent}
        onClose={() => setDetailEvent(null)}
        canManage={canManage}
        onEdit={() => {
          setEditEvent(shownDetail);
          setDetailEvent(null);
          setFormVisible(true);
        }}
      />

      <EventFormModal
        visible={formVisible}
        initial={editEvent}
        latest={latestEdited}
        removed={editedRemoved}
        onAdopt={setEditEvent}
        onSave={handleSave}
        onCancel={() => {
          setFormVisible(false);
          setEditEvent(null);
        }}
      />

      <ShareUserModal
        visible={!!shareTarget}
        title={t("events.shareTitle", "Share event")}
        currentUserId={user?.id}
        alreadySharedUserIds={shareTarget?.sharedWithUserIds ?? []}
        onClose={() => setShareTarget(null)}
        onConfirm={handleShare}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: spacing.lg,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerTitle: {
    fontSize: fontSize.xl,
    fontWeight: "700",
    color: colors.text,
  },
  addBtnRow: {
    alignSelf: "center",
    marginVertical: spacing.md,
    backgroundColor: colors.primary,
    borderRadius: borderRadius.full,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xxl,
    ...shadows.sm,
  },
  addBtnText: {
    color: "#fff",
    fontSize: fontSize.md,
    fontWeight: "700",
  },
  listContent: {
    padding: spacing.lg,
  },
  eventCard: {
    backgroundColor: colors.surface,
    borderRadius: borderRadius.md,
    padding: spacing.lg,
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  eventLeft: {
    flexDirection: "row",
    flex: 1,
  },
  dateBadge: {
    width: 48,
    height: 48,
    borderRadius: borderRadius.sm,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    marginRight: spacing.md,
  },
  dateDay: {
    color: colors.textInverse,
    fontWeight: "700",
    fontSize: fontSize.lg,
    lineHeight: 20,
  },
  dateMonth: {
    color: colors.textInverse,
    fontSize: fontSize.xs,
    textTransform: "uppercase",
  },
  eventInfo: {
    flex: 1,
  },
  eventTitle: {
    fontSize: fontSize.md,
    fontWeight: "600",
    color: colors.text,
  },
  eventMeta: {
    marginTop: spacing.xs,
  },
  metaText: {
    fontSize: fontSize.sm,
    color: colors.textSecondary,
  },
  eventDesc: {
    fontSize: fontSize.sm,
    color: colors.textMuted,
    marginTop: spacing.xs,
  },
  eventActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: spacing.md,
    marginTop: spacing.sm,
  },
  actionIcon: {
    fontSize: 18,
  },
  statusText: {
    textAlign: "center",
    color: colors.textMuted,
    paddingVertical: spacing.xxl,
    fontSize: fontSize.md,
  },
});
