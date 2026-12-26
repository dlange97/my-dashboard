import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import {
  useFocusEffect,
  useNavigation,
  useRoute,
} from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import api from "../api/api";
import { apiErrorMessage } from "../api/errors";
import { NOTES_MANAGE } from "../auth/permissions";
import { fillTemplate, useDeleteWithUndo } from "../hooks/useDeleteWithUndo";
import { colors, spacing, fontSize, borderRadius, shadows } from "../theme";
import NoteRichEditor, {
  editorCanRoundTrip,
  type NoteRichEditorHandle,
} from "../components/notes/NoteRichEditor";
import RichTextView from "../components/notes/RichTextView";
import {
  htmlToPlainText,
  isEmptyHtml,
  plainTextToHtml,
  toEditorHtml,
} from "../utils/richText";
import type { Note } from "../types";
import type { RouteProp } from "@react-navigation/native";
import type { MoreStackParamList } from "../navigation/types";
import { reuseUnchanged } from "../live/reuse";
import { knownIn, subscribeLive } from "../live/liveBus";
import RemoteChangeNotice from "../components/ui/RemoteChangeNotice";
import { localized } from "../utils/shoppingCategories";
import { LIVE } from "../live/invalidate";

/** A server version of a note as the editor sees it (L0: did it change while the note is open?). */
function noteStamp(note: Note | null | undefined): string {
  return note ? JSON.stringify([note.updatedAt ?? null, note.title ?? "", note.color ?? null, note.content ?? ""]) : "";
}

const DEFAULT_NOTE_COLOR = "#fef3c7";
const NOTE_COLORS = [
  "#fef3c7",
  "#dbeafe",
  "#dcfce7",
  "#fce7f3",
  "#ffe4e6",
  "#ede9fe",
  "#e2e8f0",
  "#fde68a",
];


function formatDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function normalizeColor(value?: string): string {
  if (typeof value !== "string") return DEFAULT_NOTE_COLOR;
  const trimmed = value.trim().toLowerCase();
  return /^#[0-9a-f]{6}$/.test(trimmed) ? trimmed : DEFAULT_NOTE_COLOR;
}

function getTextColorForBackground(hexColor?: string): string {
  const hex = normalizeColor(hexColor).slice(1);
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.65 ? "#0f172a" : "#ffffff";
}

// ── Note List Item ──────────────────────────────────────────────────────

function NoteItem({
  note,
  active,
  compact,
  onPress,
}: {
  note: Note;
  active: boolean;
  compact: boolean;
  onPress: () => void;
}) {
  const preview = htmlToPlainText(note.content ?? "");
  const color = normalizeColor(note.color);
  const titleColor = getTextColorForBackground(color);
  return (
    <TouchableOpacity
      style={[styles.noteItem, active && styles.noteItemActive]}
      onPress={onPress}
      activeOpacity={0.7}
    >
      <Text
        style={[
          styles.noteItemTitle,
          styles.noteItemTitleBadge,
          { backgroundColor: color, color: titleColor },
          active && styles.noteItemTitleActive,
        ]}
        numberOfLines={1}
      >
        {compact
          ? (note.title || "Untitled").slice(0, 10)
          : note.title || "Untitled"}
      </Text>
      {!compact && preview ? (
        <Text style={styles.noteItemPreview} numberOfLines={2}>
          {preview}
        </Text>
      ) : null}
      {!compact && (
        <Text style={styles.noteItemDate}>{formatDate(note.createdAt)}</Text>
      )}
    </TouchableOpacity>
  );
}

// ── Main Screen ─────────────────────────────────────────────────────────

export default function NotesScreen() {
  const route = useRoute<RouteProp<MoreStackParamList, "Notes">>();
  const { width } = useWindowDimensions();
  const isPhoneLayout = width < 860;
  const { hasPermission } = useAuth();
  const { t, locale } = useTranslation();
  // K7: editing needs notes.manage; notes.view alone is read-only.
  const canManage = hasPermission(NOTES_MANAGE);
  const deleteWithUndo = useDeleteWithUndo();
  const navigation =
    useNavigation<NativeStackNavigationProp<MoreStackParamList>>();

  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  // Editor state
  const [draftTitle, setDraftTitle] = useState("");
  // Sanitized HTML the editor was opened with (stored HTML, or legacy plain
  // text turned into paragraphs). The editor is remounted per note.
  const [editorDoc, setEditorDoc] = useState<{ id: number | null; html: string }>({
    id: null,
    html: "",
  });
  const [draftColor, setDraftColor] = useState(DEFAULT_NOTE_COLOR);
  const [newTitle, setNewTitle] = useState("");
  const [newContent, setNewContent] = useState("");
  const [newColor, setNewColor] = useState(DEFAULT_NOTE_COLOR);

  // Unsaved changes: title/colour edits (meta) and editor content.
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const metaDirtyRef = useRef(false);
  const contentDirtyRef = useRef(false);
  const editorRef = useRef<NoteRichEditorHandle>(null);
  const notesRef = useRef<Note[]>([]);
  const activeIdRef = useRef<number | null>(null);
  const draftTitleRef = useRef("");
  const draftColorRef = useRef(DEFAULT_NOTE_COLOR);
  // L0: what the editor shows came from this server version; a background refresh compares against it
  const openedRef = useRef<{ id: number | null; stamp: string }>({ id: null, stamp: "" });
  const saveEpoch = useRef(0);
  const titleFocused = useRef(false);
  const [remoteChanged, setRemoteChanged] = useState(false);
  const remoteChangedRef = useRef(false);
  remoteChangedRef.current = remoteChanged;
  // K31: the open note is gone (deleted or access revoked); the unsaved text stays in memory only, to copy.
  const [lost, setLost] = useState<{ title: string; text: string } | null>(null);
  const lostRef = useRef(false);
  lostRef.current = lost !== null;
  const deletingRef = useRef<number | null>(null);
  const savingRef = useRef(false);
  const refetchAfterSave = useRef(false);

  const syncDirty = useCallback(() => {
    const next = metaDirtyRef.current || contentDirtyRef.current;
    dirtyRef.current = next;
    setDirty(next);
  }, []);
  const markMetaDirty = useCallback(() => {
    metaDirtyRef.current = true;
    syncDirty();
  }, [syncDirty]);
  const handleContentDirty = useCallback(
    (isDirty: boolean) => {
      contentDirtyRef.current = isDirty;
      syncDirty();
    },
    [syncDirty],
  );
  const clearDirty = useCallback(() => {
    metaDirtyRef.current = false;
    contentDirtyRef.current = false;
    syncDirty();
  }, [syncDirty]);

  // Keep refs in sync
  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);
  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);
  useEffect(() => {
    draftTitleRef.current = draftTitle;
  }, [draftTitle]);
  useEffect(() => {
    draftColorRef.current = draftColor;
  }, [draftColor]);

  // ── Load ────────────────────────────────────────────────────────────

  useEffect(() => {
    api
      .getNotes()
      .then((data) => {
        const list = Array.isArray(data) ? data : [];
        setNotes(list);
        if (route.params?.noteId != null) {
          const requested = list.find(
            (note) => note.id === route.params?.noteId,
          );
          if (requested) {
            setActiveId(requested.id);
            return;
          }
        }
        if (list.length > 0) setActiveId(list[0].id);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [route.params?.noteId]);

  // L0 background refresh (coming back from the trash, live bus): the list updates in place. The open note:
  // - clean editor without focus: the newer server version is shown in place (no remount);
  // - edited or focused: the draft stays and a subtle notice says the note changed elsewhere.
  /** Closes the editor of a note that can't be saved any more; nothing of the draft is sent or stored. */
  const loseOpenNote = useCallback(
    async (id: number) => {
      const unsaved = dirtyRef.current;
      let html = "";
      if (unsaved) {
        try {
          html = (await editorRef.current?.getHtml()) ?? notesRef.current.find((n) => n.id === id)?.content ?? "";
        } catch {
          html = notesRef.current.find((n) => n.id === id)?.content ?? "";
        }
      }
      if (activeIdRef.current !== id) return;
      clearDirty();
      activeIdRef.current = null;
      openedRef.current = { id: null, stamp: "" };
      setActiveId(null);
      setLost({ title: draftTitleRef.current, text: unsaved ? htmlToPlainText(html) : "" });
    },
    [clearDirty],
  );

  const refetchNotes = useCallback(async () => {
    // a save in flight would look like somebody else's change: read after it
    if (savingRef.current) {
      refetchAfterSave.current = true;
      return;
    }
    const epoch = saveEpoch.current;
    let data: Note[] | null = null;
    try {
      data = await api.getNotes();
    } catch {
      return; // keep what is on screen
    }
    // a save finished meanwhile: this answer may predate it
    if (!Array.isArray(data) || epoch !== saveEpoch.current) return;
    const fresh = data;
    const id = activeIdRef.current;
    const server = id == null ? undefined : fresh.find((n) => n.id === id);
    if (id != null && !server && openedRef.current.id === id && deletingRef.current !== id) {
      await loseOpenNote(id);
    }
    setNotes((prev) => reuseUnchanged(prev, fresh));
    if (!server || openedRef.current.id !== id) return;
    const stamp = noteStamp(server);
    if (stamp === openedRef.current.stamp) return;
    const editor = editorRef.current;
    if (dirtyRef.current || titleFocused.current || editor?.isFocused()) {
      setRemoteChanged(true);
      return;
    }
    openedRef.current = { id: server.id, stamp };
    const html = toEditorHtml(server.content);
    setDraftTitle(server.title ?? "");
    setDraftColor(normalizeColor(server.color));
    editor?.replaceContent(html);
    setEditorDoc({ id: server.id, html });
    setRemoteChanged(false);
  }, [loseOpenNote]);

  /** K30 "Load their version": the draft gives way to the newest server version of the open note. */
  const loadTheirs = useCallback(() => {
    const server = notesRef.current.find((n) => n.id === activeIdRef.current);
    if (!server) return;
    clearDirty();
    openedRef.current = { id: server.id, stamp: noteStamp(server) };
    const html = toEditorHtml(server.content);
    setDraftTitle(server.title ?? "");
    setDraftColor(normalizeColor(server.color));
    editorRef.current?.replaceContent(html);
    setEditorDoc({ id: server.id, html });
    setRemoteChanged(false);
  }, [clearDirty]);

  const focusedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!focusedOnce.current) {
        focusedOnce.current = true;
        return;
      }
      void refetchNotes();
    }, [refetchNotes]),
  );
  useEffect(() => subscribeLive(
    [LIVE.notes],
    () => {
      void refetchNotes();
    },
    (id) => knownIn(notesRef.current, id),
  ), [refetchNotes]);

  // ── Sync editor when active note changes ────────────────────────────

  useEffect(() => {
    const note = notes.find((n) => n.id === activeId) ?? null;
    setDraftTitle(note?.title ?? "");
    setEditorDoc({ id: activeId, html: toEditorHtml(note?.content) });
    setDraftColor(normalizeColor(note?.color));
    clearDirty();
    openedRef.current = { id: activeId, stamp: noteStamp(note) };
    setRemoteChanged(false);
    if (activeId !== null) setLost(null); // K31: the lost text goes with its view
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (route.params?.noteId == null) return;
    const requested = notes.find((note) => note.id === route.params?.noteId);
    if (!requested || requested.id === activeId) return;
    setActiveId(requested.id);
  }, [activeId, notes, route.params?.noteId]);

  // ── Auto-save ───────────────────────────────────────────────────────

  // Returns true when there is nothing left unsaved. Content comes from the
  // editor as sanitized HTML; a note opened without the editor (read-only
  // construct) keeps its stored content untouched.
  const flushSave = useCallback(
    async (explicit = false): Promise<boolean> => {
      if (!dirtyRef.current || !activeIdRef.current) return true;
      const id = activeIdRef.current;
      const title =
        draftTitleRef.current.trim() || t("notes.untitled", "Untitled");
      setSaving(true);
      savingRef.current = true;
      saveEpoch.current += 1;
      try {
        const handle = editorRef.current;
        const content = handle
          ? await handle.getHtml()
          : (notesRef.current.find((n) => n.id === id)?.content ?? "");
        const updated = await api.updateNote(id, {
          title,
          content,
          color: normalizeColor(draftColorRef.current),
        });
        setNotes((prev) =>
          prev.map((n) => (n.id === updated.id ? updated : n)),
        );
        handle?.markSaved(content);
        clearDirty();
        if (activeIdRef.current === updated.id) {
          openedRef.current = { id: updated.id, stamp: noteStamp(updated) };
          setRemoteChanged(false);
        }
        saveEpoch.current += 1;
        return true;
      } catch (err: unknown) {
        const status = (err as { status?: number })?.status;
        if (status === 403 || status === 404) {
          await loseOpenNote(id); // K31: no more saving, the text stays to copy
          setNotes((prev) => prev.filter((n) => n.id !== id));
          return false;
        }
        if (explicit) {
          Alert.alert(
            t("common.error", "Error"),
            apiErrorMessage(err, t("notes.saveError", "Couldn't save the note.")),
          );
        }
        return false;
      } finally {
        savingRef.current = false;
        setSaving(false);
        if (refetchAfterSave.current) {
          refetchAfterSave.current = false;
          void refetchNotes();
        }
      }
    },
    [t, clearDirty, loseOpenNote, refetchNotes],
  );

  // Warn about unsaved changes when leaving the screen.
  useEffect(() => {
    return navigation.addListener("beforeRemove", (e) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      Alert.alert(
        t("notes.unsaved.title", "Unsaved changes"),
        t("notes.unsaved.message", "This note has changes that are not saved yet."),
        [
          { text: t("notes.unsaved.stay", "Keep editing"), style: "cancel" },
          {
            text: t("notes.unsaved.discard", "Discard"),
            style: "destructive",
            onPress: () => {
              clearDirty();
              navigation.dispatch(e.data.action);
            },
          },
          {
            text: t("common.save", "Save"),
            onPress: () => {
              void flushSave(true).then((ok) => {
                if (ok) navigation.dispatch(e.data.action);
              });
            },
          },
        ],
      );
    });
  }, [navigation, t, flushSave, clearDirty]);

  // Auto-save every 3 seconds when dirty
  useEffect(() => {
    const timer = setInterval(() => {
      // K30: with somebody else's newer version pending, only the user decides to overwrite it
      if (dirtyRef.current && !remoteChangedRef.current) flushSave();
    }, 3000);
    return () => clearInterval(timer);
  }, [flushSave]);

  // ── Switch tab ──────────────────────────────────────────────────────

  const switchNote = useCallback(
    async (id: number) => {
      if (id === activeIdRef.current) return;
      Keyboard.dismiss();
      // Save first: the editor is unmounted by the switch.
      const saved = await flushSave();
      if (saved) {
        setActiveId(id);
        return;
      }
      if (lostRef.current) return; // K31: the notice with the text is on screen
      Alert.alert(
        t("notes.unsaved.title", "Unsaved changes"),
        t("notes.unsaved.saveFailed", "Couldn't save this note. Discard the changes?"),
        [
          { text: t("notes.unsaved.stay", "Keep editing"), style: "cancel" },
          {
            text: t("notes.unsaved.discard", "Discard"),
            style: "destructive",
            onPress: () => {
              clearDirty();
              setActiveId(id);
            },
          },
        ],
      );
    },
    [flushSave, clearDirty, t],
  );

  // ── Create ──────────────────────────────────────────────────────────

  const handleCreate = async () => {
    if (!(await flushSave(true))) return;
    try {
      setCreating(true);
      const created = await api.createNote({
        title: newTitle.trim() || t("notes.untitled", "Untitled"),
        // Same HTML shape as the web editor: one paragraph per line.
        content: plainTextToHtml(newContent),
        color: normalizeColor(newColor),
      });
      setNewTitle("");
      setNewContent("");
      setNewColor(DEFAULT_NOTE_COLOR);
      saveEpoch.current += 1; // an older list answer does not know this note
      setNotes((prev) => [created, ...prev]);
      setActiveId(created.id);
      if (isPhoneLayout) {
        setShowCreateForm(false);
      }
    } catch (err: unknown) {
      Alert.alert(
        "Error",
        err instanceof Error ? err.message : "Failed to create note",
      );
    } finally {
      setCreating(false);
    }
  };

  // ── Delete ──────────────────────────────────────────────────────────

  const handleDelete = (note: Note) => {
    Alert.alert(
      t("common.confirmDelete", "Delete"),
      t("notes.confirmDelete", "Delete this note?"),
      [
        { text: t("common.cancel", "Cancel"), style: "cancel" },
        {
          text: t("common.delete", "Delete"),
          style: "destructive",
          onPress: async () => {
            // K6: the note goes to the trash (30 days); "Undo" restores it.
            deletingRef.current = note.id;
            try {
              await deleteWithUndo<Note>({
                resource: "notes",
                id: note.id,
                remove: () => api.deleteNote(note.id),
                onRemoved: () => {
                  saveEpoch.current += 1;
                  clearDirty();
                  const updated = notes.filter((n) => n.id !== note.id);
                  setNotes(updated);
                  if (activeId === note.id) {
                    setActiveId(updated[0]?.id ?? null);
                  }
                },
                onRestored: (restored) => {
                  setNotes((prev) =>
                    prev.some((n) => n.id === restored.id)
                      ? prev
                      : [restored, ...prev],
                  );
                  setActiveId(restored.id);
                },
                message: fillTemplate(
                  t(
                    "notes.toast.trashed",
                    "Moved “{name}” to the trash for 30 days.",
                  ),
                  { name: note.title || t("notes.untitled", "Untitled") },
                ),
                restoreErrorMessage: t(
                  "notes.restoreError",
                  "Couldn't restore the note.",
                ),
              });
            } catch (err: unknown) {
              Alert.alert(
                t("common.error", "Error"),
                apiErrorMessage(err, t("notes.deleteError", "Couldn't delete the note.")),
              );
            }
          },
        },
      ],
    );
  };

  const activeNote = notes.find((n) => n.id === activeId) ?? null;

  // ── Render ──────────────────────────────────────────────────────────

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle}>{t("nav.notes", "Notes")}</Text>
        <View style={styles.headerRight}>
          {canManage && (
            <TouchableOpacity
              onPress={() => navigation.navigate("NotesTrash")}
              accessibilityRole="button"
              accessibilityLabel={t("notes.trash.title", "Trash (30 days)")}
              style={styles.trashLink}
            >
              <Text style={styles.trashLinkText}>
                {t("notes.trash.open", "Trash")}
              </Text>
            </TouchableOpacity>
          )}
          {saving && (
            <ActivityIndicator
              size="small"
              color={colors.primary}
              style={{ marginRight: spacing.sm }}
            />
          )}
        </View>
      </View>

      <View style={[styles.body, isPhoneLayout && styles.bodyPhone]}>
        {/* Sidebar — note list */}
        <ScrollView
          horizontal={isPhoneLayout}
          style={[styles.sidebar, isPhoneLayout && styles.sidebarPhone]}
          contentContainerStyle={[
            styles.sidebarContent,
            isPhoneLayout && styles.sidebarContentPhone,
          ]}
          keyboardShouldPersistTaps="always"
          showsHorizontalScrollIndicator={false}
        >
          {notes.length === 0 ? (
            <Text style={styles.empty}>
              {t("notes.empty", "No notes yet.")}
            </Text>
          ) : (
            notes.map((note) => (
              <NoteItem
                key={note.id}
                note={note}
                active={note.id === activeId}
                compact={isPhoneLayout}
                onPress={() => switchNote(note.id)}
              />
            ))
          )}
        </ScrollView>

        {/* Editor panel */}
        <View style={[styles.editor, isPhoneLayout && styles.editorPhone]}>
          {canManage && isPhoneLayout && (
            <TouchableOpacity
              onPress={() => setShowCreateForm((v) => !v)}
              style={styles.createToggleBtn}
              activeOpacity={0.8}
            >
              <Text style={styles.createToggleBtnText}>
                {showCreateForm
                  ? t("common.cancel", "Cancel")
                  : t("notes.newNote", "New note")}
              </Text>
            </TouchableOpacity>
          )}

          {canManage && (!isPhoneLayout || showCreateForm) && (
            <View style={styles.createPanel}>
              <Text style={styles.createPanelTitle}>
                {t("notes.newNote", "New note")}
              </Text>
              <TextInput
                style={styles.createTitleInput}
                value={newTitle}
                onChangeText={setNewTitle}
                placeholder={t("notes.titlePlaceholder", "Note title…")}
                placeholderTextColor={colors.textMuted}
              />
              <TextInput
                style={styles.createContentInput}
                value={newContent}
                onChangeText={setNewContent}
                placeholder={t("notes.placeholder", "Start writing…")}
                placeholderTextColor={colors.textMuted}
                multiline
                textAlignVertical="top"
              />
              <View style={styles.colorRow}>
                {NOTE_COLORS.map((color) => (
                  <TouchableOpacity
                    key={color}
                    onPress={() => setNewColor(color)}
                    style={[
                      styles.colorSwatch,
                      { backgroundColor: color },
                      newColor === color && styles.colorSwatchActive,
                    ]}
                  />
                ))}
                <TextInput
                  value={newColor}
                  onChangeText={setNewColor}
                  style={styles.colorHexInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
              <TouchableOpacity
                onPress={handleCreate}
                style={[
                  styles.createBtn,
                  !(newContent.trim().length > 0) && styles.createBtnDisabled,
                ]}
                disabled={creating || newContent.trim().length === 0}
              >
                {creating ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Text style={styles.createBtnText}>
                    {t("notes.createFromDashboard", "Create note")}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          )}

          {activeNote ? (
            <>
              <View style={styles.editorHeader}>
                <TextInput
                  style={styles.titleInput}
                  editable={canManage}
                  value={draftTitle}
                  onFocus={() => {
                    titleFocused.current = true;
                  }}
                  onBlur={() => {
                    titleFocused.current = false;
                  }}
                  onChangeText={(v) => {
                    setDraftTitle(v);
                    markMetaDirty();
                  }}
                  placeholder={t("notes.untitled", "Untitled")}
                  placeholderTextColor={colors.textMuted}
                  returnKeyType="next"
                />
                {canManage && (
                  <TouchableOpacity
                    onPress={() => handleDelete(activeNote)}
                    accessibilityRole="button"
                    accessibilityLabel={t("common.delete", "Delete")}
                    style={styles.deleteBtn}
                  >
                    <Text style={styles.deleteIcon}>🗑</Text>
                  </TouchableOpacity>
                )}
              </View>
              <Text style={styles.editorDate}>
                {formatDate(activeNote.createdAt)}
              </Text>
              {remoteChanged && (
                <RemoteChangeNotice
                  resourceType="note"
                  resourceId={activeNote.id}
                  onReload={loadTheirs}
                  testID="note-remote-changed"
                />
              )}
              {canManage && editorCanRoundTrip(editorDoc.html) ? (
                editorDoc.id === activeNote.id && (
                  <NoteRichEditor
                    key={activeNote.id}
                    ref={editorRef}
                    initialHtml={editorDoc.html}
                    t={t}
                    onDirtyChange={handleContentDirty}
                  />
                )
              ) : (
                <ScrollView
                  style={styles.readOnlyBody}
                  keyboardShouldPersistTaps="handled"
                >
                  {canManage && (
                    <Text style={styles.readOnlyNotice} accessibilityRole="alert">
                      {t(
                        "notes.editor.webOnly",
                        "This note has a code block or a horizontal rule. Edit it in the web app; title and colour can still be changed here.",
                      )}
                    </Text>
                  )}
                  <RichTextView html={activeNote.content ?? ""} />
                </ScrollView>
              )}
              <View style={styles.colorRow}>
                {NOTE_COLORS.map((color) => (
                  <TouchableOpacity
                    key={color}
                    disabled={!canManage}
                    onPress={() => {
                      setDraftColor(color);
                      markMetaDirty();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`${t("notes.color", "Note colour")} ${color}`}
                    accessibilityState={{ selected: draftColor === color }}
                    hitSlop={10}
                    style={[
                      styles.colorSwatch,
                      { backgroundColor: color },
                      draftColor === color && styles.colorSwatchActive,
                    ]}
                  />
                ))}
                <TextInput
                  value={draftColor}
                  editable={canManage}
                  onChangeText={(value) => {
                    setDraftColor(value);
                    markMetaDirty();
                  }}
                  style={styles.colorHexInput}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
              {canManage && dirty && (
                <TouchableOpacity
                  style={styles.saveBtn}
                  onPress={() => void flushSave(true)}
                  accessibilityRole="button"
                  accessibilityLabel={t("common.save", "Save")}
                >
                  <Text style={styles.saveBtnText}>
                    {t("common.save", "Save")}
                  </Text>
                </TouchableOpacity>
              )}
            </>
          ) : lost ? (
            <View style={styles.noNote} testID="note-lost">
              <Text style={styles.noNoteText} accessibilityRole="alert">
                {t(
                  "live.removedOrNoAccess",
                  localized(
                    locale,
                    "This note was deleted or you no longer have access to it. It can't be saved.",
                    "Ta notatka została usunięta albo nie masz już do niej dostępu. Nie da się jej zapisać.",
                  ),
                )}
              </Text>
              {lost.text ? (
                <>
                  <Text style={styles.lostHint}>
                    {t(
                      "live.copyUnsaved",
                      localized(
                        locale,
                        "Your unsaved text (press and hold to copy). It disappears when you close this.",
                        "Twój niezapisany tekst (przytrzymaj, aby skopiować). Zniknie po zamknięciu.",
                      ),
                    )}
                  </Text>
                  <ScrollView style={styles.lostText}>
                    <Text selectable>{lost.title ? `${lost.title}\n\n${lost.text}` : lost.text}</Text>
                  </ScrollView>
                </>
              ) : null}
              <TouchableOpacity
                style={styles.saveBtn}
                accessibilityRole="button"
                onPress={() => {
                  setLost(null);
                  setActiveId(notesRef.current[0]?.id ?? null);
                }}
              >
                <Text style={styles.saveBtnText}>{t("common.close", localized(locale, "Close", "Zamknij"))}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.noNote}>
              <Text style={styles.noNoteIcon}>📝</Text>
              <Text style={styles.noNoteText}>
                {notes.length === 0
                  ? t("notes.createFirst", "Create your first note above")
                  : t("notes.selectNote", "Select a note to view")}
              </Text>
            </View>
          )}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const SIDEBAR_W = 124;
const SIDEBAR_COLLAPSED_W = 74;

const styles = StyleSheet.create({
  lostHint: { fontSize: fontSize.sm, color: colors.textSecondary, marginVertical: spacing.sm, textAlign: "center" },
  lostText: { alignSelf: "stretch", maxHeight: 200, padding: spacing.sm },
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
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
  trashLink: {
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: spacing.sm,
  },
  trashLinkText: {
    color: colors.primary,
    fontSize: fontSize.sm,
    fontWeight: "600",
  },
  headerTitle: {
    fontSize: fontSize.xl,
    fontWeight: "700",
    color: colors.text,
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  listToggleBtn: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.full,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
    backgroundColor: colors.background,
  },
  listToggleBtnText: {
    color: colors.text,
    fontSize: fontSize.xs,
    fontWeight: "700",
  },
  addBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.primary,
    justifyContent: "center",
    alignItems: "center",
  },
  addBtnText: {
    color: "#fff",
    fontSize: 22,
    lineHeight: 24,
    fontWeight: "700",
  },
  body: {
    flex: 1,
    flexDirection: "row",
  },
  bodyPhone: {
    flexDirection: "column",
  },
  // ── Sidebar ──
  sidebar: {
    width: SIDEBAR_W,
    backgroundColor: colors.surface,
    borderRightWidth: 1,
    borderRightColor: colors.border,
  },
  sidebarCollapsed: {
    width: SIDEBAR_COLLAPSED_W,
  },
  sidebarPhone: {
    width: "100%",
    height: 72,
    flexGrow: 0,
    flexShrink: 0,
    borderRightWidth: 0,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  sidebarContent: {
    padding: spacing.sm,
    gap: spacing.xs,
  },
  sidebarContentPhone: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    alignItems: "center",
    gap: spacing.xs,
  },
  empty: {
    color: colors.textMuted,
    fontSize: fontSize.sm,
    textAlign: "center",
    marginTop: spacing.xxl,
    paddingHorizontal: spacing.sm,
  },
  noteItem: {
    padding: spacing.sm,
    borderRadius: borderRadius.md,
    marginBottom: spacing.xs,
    minWidth: 96,
  },
  noteItemActive: {
    backgroundColor: `${colors.primary}18`,
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
  },
  noteItemTitle: {
    fontSize: fontSize.sm,
    fontWeight: "600",
    marginBottom: 2,
  },
  noteItemTitleBadge: {
    alignSelf: "flex-start",
    borderRadius: borderRadius.full,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    maxWidth: "100%",
  },
  noteItemTitleActive: {
    opacity: 1,
  },
  noteItemPreview: {
    fontSize: fontSize.xs,
    color: colors.textMuted,
    marginBottom: 2,
  },
  noteItemDate: {
    fontSize: 10,
    color: colors.textMuted,
  },
  // ── Editor ──
  editor: {
    flex: 1,
    padding: spacing.lg,
  },
  editorPhone: {
    width: "100%",
    padding: spacing.md,
  },
  createPanel: {
    backgroundColor: colors.surface,
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.lg,
    ...shadows.sm,
  },
  createToggleBtn: {
    alignSelf: "flex-start",
    backgroundColor: colors.primary,
    borderRadius: borderRadius.full,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  createToggleBtnText: {
    color: "#fff",
    fontSize: fontSize.sm,
    fontWeight: "700",
  },
  createPanelTitle: {
    fontSize: fontSize.md,
    fontWeight: "700",
    color: colors.text,
    marginBottom: spacing.sm,
  },
  createTitleInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.text,
    fontSize: fontSize.md,
    marginBottom: spacing.sm,
  },
  createContentInput: {
    minHeight: 150,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.text,
    fontSize: fontSize.md,
    marginBottom: spacing.md,
  },
  createBtn: {
    alignSelf: "flex-start",
    backgroundColor: colors.primary,
    borderRadius: borderRadius.full,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    ...shadows.sm,
  },
  createBtnDisabled: {
    opacity: 0.45,
  },
  createBtnText: {
    color: "#fff",
    fontSize: fontSize.sm,
    fontWeight: "700",
  },
  editorHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginBottom: spacing.xs,
  },
  titleInput: {
    flex: 1,
    fontSize: fontSize.xl,
    fontWeight: "700",
    color: colors.text,
    padding: 0,
  },
  deleteBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  readOnlyBody: {
    flex: 1,
  },
  readOnlyNotice: {
    color: colors.textMuted,
    fontSize: fontSize.sm,
    marginBottom: spacing.md,
  },
  deleteIcon: {
    fontSize: 20,
    color: colors.danger,
  },
  editorDate: {
    fontSize: fontSize.xs,
    color: colors.textMuted,
    marginBottom: spacing.md,
  },
  contentInput: {
    flex: 1,
    fontSize: fontSize.md,
    color: colors.text,
    lineHeight: 24,
    textAlignVertical: "top",
  },
  colorRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: spacing.xs,
    marginBottom: spacing.sm,
  },
  colorSwatch: {
    width: 24,
    height: 24,
    borderRadius: borderRadius.full,
    borderWidth: 1,
    borderColor: colors.border,
  },
  colorSwatchActive: {
    borderWidth: 2,
    borderColor: colors.text,
  },
  colorHexInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    minWidth: 90,
    color: colors.text,
    fontSize: fontSize.xs,
    backgroundColor: colors.surface,
  },
  saveBtn: {
    backgroundColor: colors.primary,
    borderRadius: borderRadius.md,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
    alignSelf: "flex-end",
    marginTop: spacing.sm,
    ...shadows.sm,
  },
  saveBtnText: {
    color: "#fff",
    fontWeight: "700",
    fontSize: fontSize.sm,
  },
  // ── Empty ──
  noNote: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    gap: spacing.md,
  },
  noNoteIcon: {
    fontSize: 48,
  },
  noNoteText: {
    fontSize: fontSize.md,
    color: colors.textMuted,
    textAlign: "center",
    paddingHorizontal: spacing.xl,
  },
});
