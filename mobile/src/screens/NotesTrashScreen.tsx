import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import api from "../api/api";
import { apiErrorMessage } from "../api/errors";
import { NOTES_MANAGE } from "../auth/permissions";
import { Button, useSnackbar } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import { fillTemplate } from "../hooks/useDeleteWithUndo";
import { borderRadius, colors, fontSize, shadows, spacing } from "../theme";
import type { Note } from "../types";
import { useLiveResource } from "../live/useLiveResource";
import { LIVE } from "../live/invalidate";

const NO_NOTES: Note[] = [];
const TRASH_KEYS = [LIVE.notesTrash];

function formatDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/**
 * K6 notes trash (same scope as the web): the current user's deleted notes
 * (`GET /dashboard/notes?trash=1`) with "Restore" (`POST …/{id}/restore`).
 * Items are purged by the server after 30 days.
 */
export default function NotesTrashScreen() {
  const { hasPermission } = useAuth();
  const { t } = useTranslation();
  const snackbar = useSnackbar();
  const canRestore = hasPermission(NOTES_MANAGE);

  // L0: spinner and error only on the first load; later refreshes are silent and keep the list
  const resource = useLiveResource<Note[]>({
    keys: TRASH_KEYS,
    fetch: async () => {
      const data = await api.getTrash<Note>("notes");
      return Array.isArray(data?.items) ? data.items : [];
    },
  });
  const items = resource.data ?? NO_NOTES;
  const { mutate, refreshing, refresh: handleRefresh } = resource;
  const setItems = useCallback((update: (prev: Note[]) => Note[]) => mutate((prev) => update(prev ?? [])), [mutate]);
  const loading = resource.initialLoading;
  const error = resource.data === undefined ? resource.error : null;
  const [restoringId, setRestoringId] = useState<number | null>(null);


  const restore = async (note: Note) => {
    setRestoringId(note.id);
    try {
      await api.restoreItem<Note>("notes", note.id);
      setItems((prev) => prev.filter((n) => n.id !== note.id));
      snackbar.show({
        message: fillTemplate(t("notes.trash.restored", "Restored “{name}”."), {
          name: note.title || t("notes.untitled", "Untitled"),
        }),
      });
    } catch (err: unknown) {
      snackbar.show({
        variant: "error",
        message:
          (err as { status?: number })?.status === 404
            ? t("notes.restoreError", "Couldn't restore the note.")
            : apiErrorMessage(err, t("notes.restoreError", "Couldn't restore the note.")),
      });
      if ((err as { status?: number })?.status === 404) {
        setItems((prev) => prev.filter((n) => n.id !== note.id));
      }
    } finally {
      setRestoringId(null);
    }
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator
          size="large"
          color={colors.primary}
          accessibilityLabel={t("common.loading", "Loading…")}
        />
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.error} accessibilityRole="alert">
          {apiErrorMessage(error, t("notes.trash.loadError", "Couldn't load the trash."))}
        </Text>
        <Button title={t("common.retry", "Try again")} variant="secondary" size="sm" onPress={() => void handleRefresh()} />
      </View>
    );
  }

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={styles.content}
      data={items}
      keyExtractor={(item) => String(item.id)}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
      ListHeaderComponent={
        <Text style={styles.hint}>
          {t("notes.trash.hint", "Deleted notes are kept for 30 days.")}
        </Text>
      }
      renderItem={({ item }) => (
        <View style={styles.row}>
          <View style={styles.rowText}>
            <Text style={styles.title} numberOfLines={1}>
              {item.title || t("notes.untitled", "Untitled")}
            </Text>
            {item.deletedAt ? (
              <Text style={styles.meta}>
                {fillTemplate(t("notes.trash.deletedAt", "Deleted {date}"), {
                  date: formatDate(item.deletedAt),
                })}
              </Text>
            ) : null}
          </View>
          {canRestore && (
            <Button
              title={t("common.restore", "Restore")}
              variant="secondary"
              size="sm"
              loading={restoringId === item.id}
              disabled={restoringId !== null}
              onPress={() => restore(item)}
            />
          )}
        </View>
      )}
      ListEmptyComponent={
        <Text style={styles.empty}>{t("notes.trash.empty", "The trash is empty.")}</Text>
      }
    />
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: spacing.lg,
    gap: spacing.md,
    backgroundColor: colors.background,
  },
  hint: {
    color: colors.textSecondary,
    fontSize: fontSize.sm,
    marginBottom: spacing.md,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    marginBottom: spacing.sm,
    ...shadows.sm,
  },
  rowText: { flex: 1 },
  title: { fontSize: fontSize.md, fontWeight: "600", color: colors.text },
  meta: { fontSize: fontSize.sm, color: colors.textSecondary, marginTop: 2 },
  empty: {
    textAlign: "center",
    color: colors.textMuted,
    paddingVertical: spacing.xxl,
    fontSize: fontSize.md,
  },
  error: { color: colors.danger, textAlign: "center", fontSize: fontSize.md },
});
