import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  TouchableOpacity,
  Modal,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { format } from "date-fns";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import api from "../api/api";
import { toInstant } from "../utils/eventTime";
import { colors, borderRadius, fontSize, spacing, shadows } from "../theme";
import type { AppEvent, MapRoute, MapPoint } from "../types";
import { useLiveResource } from "../live/useLiveResource";
import { LIVE } from "../live/invalidate";

const NO_EVENTS: AppEvent[] = [];
const NO_ROUTES: MapRoute[] = [];
const NO_POINTS: MapPoint[] = [];
const EVENT_KEYS = [LIVE.events];
const POINT_KEYS = [LIVE.mapPoints];
const ROUTE_KEYS = [LIVE.mapRoutes];
import LeafletMap from "../components/map/LeafletMap";
import { mapId, toMapMarker, type LatLon, type MapMarker, type MapSelection } from "../components/map/mapBridge";
import { routesToLines } from "../components/map/routeLines";
import { formatCoords } from "../utils/geocoding";
import { reverseGeocodeName } from "../utils/reverseGeocode";

const INITIAL_CENTER: LatLon = { lat: 52.2297, lon: 21.0122 };
const INITIAL_ZOOM = 6;

// ── Sub-components ────────────────────────────────────────────────────────────

function HintBanner({
  mode,
  onCancel,
}: {
  mode: "point" | "event";
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={hintStyles.banner}>
      <Text style={hintStyles.text}>
        {mode === "point"
          ? t("map.tapToAddPoint", "📌 Tap map to place a point")
          : t("map.tapToAddEvent", "➕ Tap map to add an event")}
      </Text>
      <TouchableOpacity onPress={onCancel}>
        <Text style={hintStyles.cancel}>{t("common.cancel", "Cancel")}</Text>
      </TouchableOpacity>
    </View>
  );
}

const hintStyles = StyleSheet.create({
  banner: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    zIndex: 20,
  },
  text: { color: "#fff", fontSize: fontSize.sm, fontWeight: "600", flex: 1 },
  cancel: {
    color: "#fff",
    fontSize: fontSize.sm,
    fontWeight: "700",
    marginLeft: spacing.md,
  },
});

// ── Map Point Form Modal ──────────────────────────────────────────────────────

interface PointFormState {
  id: string | null;
  name: string;
  description: string;
}

function PointFormModal({
  form,
  saving,
  onChange,
  onSave,
  onClose,
}: {
  form: PointFormState;
  saving: boolean;
  onChange: (f: PointFormState) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={sheetStyles.overlay}
      >
        <TouchableOpacity
          style={sheetStyles.backdrop}
          activeOpacity={1}
          onPress={onClose}
        />
        <View style={sheetStyles.sheet}>
          <View style={sheetStyles.handle} />
          <Text style={sheetStyles.title}>
            {form.id
              ? t("map.editPoint", "Edit Point")
              : t("map.addPoint", "Add Point")}
          </Text>
          <TextInput
            style={sheetStyles.input}
            placeholder={t("map.pointName", "Point name *")}
            placeholderTextColor={colors.textMuted}
            value={form.name}
            onChangeText={(v) => onChange({ ...form, name: v })}
            autoFocus
          />
          <TextInput
            style={[sheetStyles.input, sheetStyles.textarea]}
            placeholder={t("map.pointDesc", "Description (optional)")}
            placeholderTextColor={colors.textMuted}
            value={form.description}
            onChangeText={(v) => onChange({ ...form, description: v })}
            multiline
            numberOfLines={3}
          />
          <View style={sheetStyles.actions}>
            <TouchableOpacity
              style={[sheetStyles.btn, sheetStyles.btnOutline]}
              onPress={onClose}
            >
              <Text style={sheetStyles.btnOutlineText}>
                {t("common.cancel", "Cancel")}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[sheetStyles.btn, sheetStyles.btnPrimary]}
              onPress={onSave}
              disabled={saving}
            >
              <Text style={sheetStyles.btnPrimaryText}>
                {saving ? "…" : t("common.save", "Save")}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ── Create Event Form Modal ───────────────────────────────────────────────────

interface EventFormState {
  title: string;
  description: string;
  date: string;
  time: string;
}

function EventFormModal({
  form,
  saving,
  locationLabel,
  onChange,
  onSave,
  onClose,
}: {
  form: EventFormState;
  /** Place name (reverse lookup) or coordinates of the tapped point. */
  locationLabel: string;
  saving: boolean;
  onChange: (f: EventFormState) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={sheetStyles.overlay}
      >
        <TouchableOpacity
          style={sheetStyles.backdrop}
          activeOpacity={1}
          onPress={onClose}
        />
        <View style={sheetStyles.sheet}>
          <View style={sheetStyles.handle} />
          <Text style={sheetStyles.title}>
            {t("map.addEvent", "Add Event")}
          </Text>
          <Text style={sheetStyles.location} testID="map-event-location">
            📍 {locationLabel}
          </Text>
          <TextInput
            style={sheetStyles.input}
            placeholder={t("events.title", "Title *")}
            placeholderTextColor={colors.textMuted}
            value={form.title}
            onChangeText={(v) => onChange({ ...form, title: v })}
            autoFocus
          />
          <TextInput
            style={sheetStyles.input}
            placeholder={t("events.date", "Date (YYYY-MM-DD)")}
            placeholderTextColor={colors.textMuted}
            value={form.date}
            onChangeText={(v) => onChange({ ...form, date: v })}
          />
          <TextInput
            style={sheetStyles.input}
            placeholder={t("events.time", "Time (HH:MM)")}
            placeholderTextColor={colors.textMuted}
            value={form.time}
            onChangeText={(v) => onChange({ ...form, time: v })}
          />
          <TextInput
            style={[sheetStyles.input, sheetStyles.textarea]}
            placeholder={t("events.description", "Description (optional)")}
            placeholderTextColor={colors.textMuted}
            value={form.description}
            onChangeText={(v) => onChange({ ...form, description: v })}
            multiline
            numberOfLines={3}
          />
          <View style={sheetStyles.actions}>
            <TouchableOpacity
              style={[sheetStyles.btn, sheetStyles.btnOutline]}
              onPress={onClose}
            >
              <Text style={sheetStyles.btnOutlineText}>
                {t("common.cancel", "Cancel")}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[sheetStyles.btn, sheetStyles.btnPrimary]}
              onPress={onSave}
              disabled={saving}
            >
              <Text style={sheetStyles.btnPrimaryText}>
                {saving ? "…" : t("common.create", "Create")}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const sheetStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    padding: spacing.xxl,
    paddingBottom: spacing.xxl + (Platform.OS === "ios" ? 20 : 0),
    ...shadows.lg,
  },
  handle: {
    width: 40,
    height: 4,
    backgroundColor: colors.border,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: spacing.lg,
  },
  title: {
    fontSize: fontSize.xl,
    fontWeight: "700",
    color: colors.text,
    marginBottom: spacing.lg,
  },
  location: {
    fontSize: fontSize.sm,
    color: colors.textSecondary,
    marginTop: -spacing.sm,
    marginBottom: spacing.md,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    padding: spacing.md,
    fontSize: fontSize.md,
    color: colors.text,
    backgroundColor: colors.background,
    marginBottom: spacing.md,
  },
  textarea: {
    height: 80,
    textAlignVertical: "top",
  },
  actions: {
    flexDirection: "row",
    gap: spacing.md,
    marginTop: spacing.sm,
  },
  btn: {
    flex: 1,
    padding: spacing.md,
    borderRadius: borderRadius.md,
    alignItems: "center",
  },
  btnOutline: {
    borderWidth: 1,
    borderColor: colors.border,
  },
  btnOutlineText: {
    color: colors.text,
    fontWeight: "600",
    fontSize: fontSize.md,
  },
  btnPrimary: {
    backgroundColor: colors.primary,
  },
  btnPrimaryText: {
    color: "#fff",
    fontWeight: "700",
    fontSize: fontSize.md,
  },
});

// ── Main Screen ───────────────────────────────────────────────────────────────

export default function MapScreen() {
  const { hasPermission } = useAuth();
  const { t } = useTranslation();
  const canManagePoints = hasPermission("events.manage");
  const canManageEvents = hasPermission("events.manage");
  // The geocoding proxy needs events.manage (G1); without it the name stays the coordinates.
  const canGeocode = hasPermission("events.manage");

  // L0: the map shows a spinner only before the first answer. Later refreshes keep the WebView and send it
  // new layers only when something really changed (reuse.ts keeps unchanged arrays), so markers do not flash.
  const canEvents = hasPermission("events.view");
  const canRoutes = hasPermission("map.view") || canEvents;
  const eventsRes = useLiveResource<AppEvent[]>({ keys: EVENT_KEYS, enabled: canEvents, fetch: async () => (await api.getEvents()) ?? [] });
  const pointsRes = useLiveResource<MapPoint[]>({ keys: POINT_KEYS, enabled: canEvents, fetch: async () => (await api.getMapPoints()) ?? [] });
  const routesRes = useLiveResource<MapRoute[]>({ keys: ROUTE_KEYS, enabled: canRoutes, fetch: async () => (await api.getRoutes()) ?? [] });
  const events = eventsRes.data ?? NO_EVENTS;
  const points = pointsRes.data ?? NO_POINTS;
  const routes = routesRes.data ?? NO_ROUTES;
  const mutateEvents = eventsRes.mutate;
  const mutatePoints = pointsRes.mutate;
  const setEvents = useCallback((update: (prev: AppEvent[]) => AppEvent[]) => mutateEvents((prev) => update(prev ?? [])), [mutateEvents]);
  const setPoints = useCallback((update: (prev: MapPoint[]) => MapPoint[]) => mutatePoints((prev) => update(prev ?? [])), [mutatePoints]);
  const loading = eventsRes.initialLoading || pointsRes.initialLoading || routesRes.initialLoading;

  // Selection state
  const [selectedEvent, setSelectedEvent] = useState<AppEvent | null>(null);
  const [selectedPoint, setSelectedPoint] = useState<MapPoint | null>(null);

  // Add mode: null | 'point' | 'event'
  const [addMode, setAddMode] = useState<null | "point" | "event">(null);

  // Pending coordinate (where the user tapped)
  const [pendingCoord, setPendingCoord] = useState<{
    lat: number;
    lon: number;
  } | null>(null);

  // Forms
  const [pointForm, setPointForm] = useState<PointFormState | null>(null);
  const [eventForm, setEventForm] = useState<EventFormState | null>(null);
  const [formSaving, setFormSaving] = useState(false);
  // Place name at the tapped point (reverse lookup), null = use coordinates.
  const [pendingName, setPendingName] = useState<string | null>(null);
  // Height of the preview sheet, so the map attribution stays visible above it.
  const [sheetHeight, setSheetHeight] = useState(0);
  const reverseSeq = useRef(0);

  // ── Map press handler ────────────────────────────────────────────────────

  const handleMapPress = (coord: LatLon) => {
    if (!addMode) return;
    setPendingCoord(coord);
    setPendingName(null);
    setAddMode(null);
    if (addMode === "point") {
      setPointForm({ id: null, name: "", description: "" });
    } else {
      const seq = ++reverseSeq.current;
      if (canGeocode) {
        reverseGeocodeName(coord.lat, coord.lon).then((name) => {
          // Ignored when another point was tapped or the form closed meanwhile.
          if (seq === reverseSeq.current) setPendingName(name);
        });
      }
      setEventForm({
        title: "",
        description: "",
        date: format(new Date(), "yyyy-MM-dd"),
        time: "10:00",
      });
    }
  };

  // ── Map point CRUD ───────────────────────────────────────────────────────

  const savePoint = async () => {
    if (!pointForm || !pendingCoord) return;
    if (!pointForm.name.trim()) {
      Alert.alert("", t("map.pointNameRequired", "Point name is required."));
      return;
    }
    setFormSaving(true);
    try {
      const payload = {
        name: pointForm.name.trim(),
        description: pointForm.description.trim(),
        lat: pendingCoord.lat,
        lon: pendingCoord.lon,
      };
      if (pointForm.id) {
        const updated = await api.updateMapPoint(pointForm.id, payload);
        setPoints((prev) =>
          prev.map((p) => (p.id === pointForm.id ? updated : p)),
        );
      } else {
        const created = await api.createMapPoint(payload);
        setPoints((prev) => [created, ...prev]);
      }
      setPointForm(null);
      setPendingCoord(null);
    } catch (err) {
      Alert.alert(
        "Error",
        err instanceof Error ? err.message : "Failed to save point",
      );
    } finally {
      setFormSaving(false);
    }
  };

  const deletePoint = async (point: MapPoint) => {
    try {
      await api.deleteMapPoint(point.id);
      setPoints((prev) => prev.filter((p) => p.id !== point.id));
      setSelectedPoint(null);
    } catch (err) {
      Alert.alert(
        "Error",
        err instanceof Error ? err.message : "Failed to delete point",
      );
    }
  };

  const openEditPoint = (point: MapPoint) => {
    setPendingCoord({ lat: point.lat, lon: point.lon });
    setPointForm({
      id: point.id,
      name: point.name,
      description: point.description ?? "",
    });
    setSelectedPoint(null);
  };

  const confirmDeletePoint = (point: MapPoint) => {
    Alert.alert(
      t("map.deletePoint", "Delete Point"),
      t(
        "map.deletePointConfirm",
        "Are you sure you want to delete this point?",
      ),
      [
        { text: t("common.cancel", "Cancel"), style: "cancel" },
        {
          text: t("common.delete", "Delete"),
          style: "destructive",
          onPress: () => deletePoint(point),
        },
      ],
    );
  };

  // ── Event creation from map ──────────────────────────────────────────────

  const saveEvent = async () => {
    if (!eventForm || !pendingCoord) return;
    if (!eventForm.title.trim()) {
      Alert.alert("", t("events.titleRequired", "Title is required."));
      return;
    }
    setFormSaving(true);
    try {
      const startAt = toInstant(eventForm.date, eventForm.time);
      const created = await api.createEvent({
        title: eventForm.title.trim(),
        description: eventForm.description.trim(),
        startAt,
        endAt: null,
        location: {
          lat: pendingCoord.lat,
          lon: pendingCoord.lon,
          display_name: pendingName ?? formatCoords(pendingCoord.lat, pendingCoord.lon),
        },
      });
      setEvents((prev) => [created, ...prev]);
      setEventForm(null);
      setPendingCoord(null);
    } catch (err) {
      Alert.alert(
        "Error",
        err instanceof Error ? err.message : "Failed to create event",
      );
    } finally {
      setFormSaving(false);
    }
  };

  // ── Map data (plain data for the WebView; titles are shown as text only) ──

  const markers = useMemo<MapMarker[]>(() => {
    const out: MapMarker[] = [];
    for (const ev of events) {
      if (!ev.location) continue;
      const m = toMapMarker({ kind: "event", id: ev.id, lat: ev.location.lat, lon: ev.location.lon, title: ev.title, color: colors.primary });
      if (m) out.push(m);
    }
    for (const pt of points) {
      const m = toMapMarker({ kind: "point", id: pt.id, lat: pt.lat, lon: pt.lon, title: pt.name, color: colors.warning });
      if (m) out.push(m);
    }
    return out;
  }, [events, points]);

  const lines = useMemo(() => routesToLines(routes), [routes]);

  const selected = useMemo<MapSelection | null>(() => {
    const id = selectedEvent ? mapId(selectedEvent.id) : selectedPoint ? mapId(selectedPoint.id) : null;
    if (!id) return null;
    return { kind: selectedEvent ? "event" : "point", id };
  }, [selectedEvent, selectedPoint]);

  const handleSelect = (selection: MapSelection) => {
    if (addMode) return;
    if (selection.kind === "event") {
      const ev = events.find((e) => mapId(e.id) === selection.id);
      if (!ev) return;
      setSelectedPoint(null);
      setSelectedEvent(ev);
    } else {
      const pt = points.find((p) => mapId(p.id) === selection.id);
      if (!pt) return;
      setSelectedEvent(null);
      setSelectedPoint(pt);
    }
  };

  // ── Render ───────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} size="large" />
      </View>
    );
  }

  const previewOpen = !!(selectedEvent || selectedPoint);

  return (
    <View style={styles.container}>
      <LeafletMap
        testID="map-view"
        style={styles.map}
        center={INITIAL_CENTER}
        zoom={INITIAL_ZOOM}
        markers={markers}
        lines={lines}
        selected={selected}
        onPress={addMode ? handleMapPress : undefined}
        onSelect={handleSelect}
        attributionBottom={previewOpen ? sheetHeight : 0}
        accessibilityLabel={t("nav.map", "Map")}
      />

      {/* Hint banner (shown when in add mode) */}
      {addMode && (
        <HintBanner mode={addMode} onCancel={() => setAddMode(null)} />
      )}

      {/* Floating action buttons */}
      {(canManagePoints || canManageEvents) && !addMode && (
        <View style={styles.fab}>
          {canManagePoints && (
            <TouchableOpacity
              testID="fab-add-point"
              style={styles.fabBtn}
              activeOpacity={0.8}
              onPress={() => {
                setSelectedEvent(null);
                setSelectedPoint(null);
                setAddMode("point");
              }}
              accessibilityLabel={t("map.addPoint", "Add Point")}
            >
              <Text style={styles.fabIcon}>📌</Text>
            </TouchableOpacity>
          )}
          {canManageEvents && (
            <TouchableOpacity
              testID="fab-add-event"
              style={styles.fabBtn}
              activeOpacity={0.8}
              onPress={() => {
                setSelectedEvent(null);
                setSelectedPoint(null);
                setAddMode("event");
              }}
              accessibilityLabel={t("map.addEvent", "Add Event")}
            >
              <Text style={styles.fabIcon}>➕</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Event preview sheet */}
      {selectedEvent && (
        <View style={styles.preview} onLayout={(e) => setSheetHeight(e.nativeEvent.layout.height)}>
          <View style={styles.previewHeader}>
            <Text style={styles.previewTitle}>{selectedEvent.title}</Text>
            <TouchableOpacity onPress={() => setSelectedEvent(null)}>
              <Text style={styles.closeBtn}>✕</Text>
            </TouchableOpacity>
          </View>
          {selectedEvent.description ? (
            <Text style={styles.previewDesc} numberOfLines={2}>
              {selectedEvent.description}
            </Text>
          ) : null}
          {selectedEvent.location?.display_name && (
            <Text style={styles.previewMeta}>
              📍 {selectedEvent.location.display_name}
            </Text>
          )}
          <Text style={styles.previewMeta}>
            📅 {format(new Date(selectedEvent.startAt), "d MMM yyyy, HH:mm")}
          </Text>
        </View>
      )}

      {/* Point preview sheet */}
      {selectedPoint && (
        <View style={styles.preview} onLayout={(e) => setSheetHeight(e.nativeEvent.layout.height)}>
          <View style={styles.previewHeader}>
            <Text style={styles.previewTitle}>📌 {selectedPoint.name}</Text>
            <TouchableOpacity onPress={() => setSelectedPoint(null)}>
              <Text style={styles.closeBtn}>✕</Text>
            </TouchableOpacity>
          </View>
          {selectedPoint.description ? (
            <Text style={styles.previewDesc}>{selectedPoint.description}</Text>
          ) : null}
          <Text style={styles.previewMeta}>
            {selectedPoint.lat.toFixed(5)}, {selectedPoint.lon.toFixed(5)}
          </Text>
          {canManagePoints && (
            <View style={styles.previewActions}>
              <TouchableOpacity
                style={styles.previewActionBtn}
                onPress={() => openEditPoint(selectedPoint)}
              >
                <Text style={styles.previewActionEdit}>
                  {t("common.edit", "Edit")}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.previewActionBtn}
                onPress={() => confirmDeletePoint(selectedPoint)}
              >
                <Text style={styles.previewActionDelete}>
                  {t("common.delete", "Delete")}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      )}

      {/* Point form modal */}
      {pointForm && (
        <PointFormModal
          form={pointForm}
          saving={formSaving}
          onChange={setPointForm}
          onSave={savePoint}
          onClose={() => {
            setPointForm(null);
            setPendingCoord(null);
          }}
        />
      )}

      {/* Event form modal */}
      {eventForm && (
        <EventFormModal
          form={eventForm}
          saving={formSaving}
          locationLabel={
            pendingCoord ? pendingName ?? formatCoords(pendingCoord.lat, pendingCoord.lon) : ""
          }
          onChange={setEventForm}
          onSave={saveEvent}
          onClose={() => {
            setEventForm(null);
            setPendingCoord(null);
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, justifyContent: "center", alignItems: "center" },
  map: { flex: 1 },
  fab: {
    position: "absolute",
    bottom: spacing.xxl,
    right: spacing.lg,
    gap: spacing.md,
  },
  fabBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.lg,
  },
  fabIcon: { fontSize: 22 },
  preview: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.surface,
    borderTopLeftRadius: borderRadius.xl,
    borderTopRightRadius: borderRadius.xl,
    padding: spacing.xxl,
    ...shadows.lg,
  },
  previewHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  previewTitle: {
    fontSize: fontSize.lg,
    fontWeight: "700",
    color: colors.text,
    flex: 1,
  },
  closeBtn: {
    fontSize: fontSize.xl,
    color: colors.textMuted,
    padding: spacing.sm,
  },
  previewDesc: {
    fontSize: fontSize.md,
    color: colors.textSecondary,
    marginTop: spacing.sm,
  },
  previewMeta: {
    fontSize: fontSize.sm,
    color: colors.textSecondary,
    marginTop: spacing.xs,
  },
  previewActions: {
    flexDirection: "row",
    gap: spacing.lg,
    marginTop: spacing.md,
  },
  previewActionBtn: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  previewActionEdit: {
    color: colors.primary,
    fontWeight: "600",
    fontSize: fontSize.sm,
  },
  previewActionDelete: {
    color: colors.danger,
    fontWeight: "600",
    fontSize: fontSize.sm,
  },
});
