import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  BlockquoteBridge,
  BoldBridge,
  BulletListBridge,
  CodeBridge,
  ColorBridge,
  CoreBridge,
  HardBreakBridge,
  HeadingBridge,
  HistoryBridge,
  ItalicBridge,
  LinkBridge,
  ListItemBridge,
  OrderedListBridge,
  PlaceholderBridge,
  RichText,
  StrikeBridge,
  UnderlineBridge,
  useBridgeState,
  useEditorBridge,
  type EditorBridge,
} from "@10play/tentap-editor";
import { colors, fontSize, spacing, borderRadius } from "../../theme";
import { isOpenableUrl, sanitizeRichText } from "../../utils/richText";

/**
 * WYSIWYG editor of a note: TipTap v3 inside a WebView (@10play/tentap-editor).
 * Only the bridges that map to the web schema (StarterKit v3 + TextStyle +
 * Color + Link) are enabled; the bundled editor has no code block and no
 * horizontal rule, so notes with those are not opened here (see
 * `editorCanRoundTrip`). Output is always sanitized on the way out.
 */

export interface NoteRichEditorHandle {
  /** Sanitized HTML currently in the editor (initial HTML before it is ready). */
  getHtml: () => Promise<string>;
  /** Call after a successful save: the saved HTML becomes the clean baseline. */
  markSaved: (html: string) => void;
  /** L0: shows a newer server version in place (no remount, no WebView reload). Only for a clean editor. */
  replaceContent: (html: string) => void;
  /** The editor has the keyboard focus (a background refresh must not touch it). */
  isFocused: () => boolean;
}

type Translate = (key: string, fallback: string) => string;

const BRIDGES = [
  CoreBridge,
  HistoryBridge,
  BoldBridge,
  ItalicBridge,
  StrikeBridge,
  UnderlineBridge,
  CodeBridge,
  HeadingBridge,
  BulletListBridge,
  OrderedListBridge,
  ListItemBridge,
  BlockquoteBridge,
  HardBreakBridge,
  LinkBridge,
  ColorBridge,
  PlaceholderBridge,
];

export const TEXT_COLORS = [
  "#0f172a",
  "#dc2626",
  "#ea580c",
  "#ca8a04",
  "#16a34a",
  "#2563eb",
  "#7c3aed",
  "#db2777",
];

/**
 * Constructs the bundled editor cannot represent: opening such a note in it
 * would silently drop them on the next save. Those notes stay read-only here.
 */
export function editorCanRoundTrip(html: string): boolean {
  return !/<(pre|hr)\b/i.test(html);
}

interface ToolButtonProps {
  label: string;
  glyph: string;
  onPress: () => void;
  active?: boolean;
  disabled?: boolean;
  glyphStyle?: object;
}

function ToolButton({
  label,
  glyph,
  onPress,
  active,
  disabled,
  glyphStyle,
}: ToolButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: !!active, disabled: !!disabled }}
      style={[
        styles.toolBtn,
        active && styles.toolBtnActive,
        disabled && styles.toolBtnDisabled,
      ]}
    >
      <Text style={[styles.toolGlyph, active && styles.toolGlyphActive, glyphStyle]}>
        {glyph}
      </Text>
    </Pressable>
  );
}

function LinkModal({
  visible,
  initial,
  t,
  onClose,
  onSubmit,
  onRemove,
}: {
  visible: boolean;
  initial: string;
  t: Translate;
  onClose: () => void;
  onSubmit: (url: string) => void;
  onRemove: () => void;
}) {
  const [url, setUrl] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (visible) {
      setUrl(initial);
      setError(null);
    }
  }, [visible, initial]);

  const submit = () => {
    const value = url.trim();
    if (!isOpenableUrl(value)) {
      setError(
        t(
          "notes.link.invalid",
          "Enter an address starting with https://, mailto: or tel:",
        ),
      );
      return;
    }
    onSubmit(value);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle} accessibilityRole="header">
            {t("notes.link.title", "Insert link")}
          </Text>
          <TextInput
            value={url}
            onChangeText={setUrl}
            style={styles.modalInput}
            placeholder="https://"
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            accessibilityLabel={t("notes.link.url", "Address (URL)")}
            autoFocus
          />
          {error ? (
            <Text style={styles.modalError} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          <View style={styles.modalActions}>
            {initial ? (
              <Pressable
                onPress={onRemove}
                style={styles.modalBtn}
                accessibilityRole="button"
              >
                <Text style={styles.modalBtnDanger}>
                  {t("notes.link.remove", "Remove link")}
                </Text>
              </Pressable>
            ) : null}
            <Pressable onPress={onClose} style={styles.modalBtn} accessibilityRole="button">
              <Text style={styles.modalBtnText}>{t("common.cancel", "Cancel")}</Text>
            </Pressable>
            <Pressable onPress={submit} style={styles.modalBtn} accessibilityRole="button">
              <Text style={styles.modalBtnPrimary}>
                {t("notes.link.insert", "Insert")}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function NoteToolbar({ editor, t }: { editor: EditorBridge; t: Translate }) {
  const state = useBridgeState(editor);
  const [linkOpen, setLinkOpen] = useState(false);
  const [colorOpen, setColorOpen] = useState(false);

  return (
    <View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        style={styles.toolbar}
        accessibilityRole="toolbar"
        contentContainerStyle={styles.toolbarContent}
      >
        <ToolButton
          label={t("notes.toolbar.undo", "Undo")}
          glyph={"↶"}
          onPress={() => editor.undo()}
          disabled={!state.canUndo}
        />
        <ToolButton
          label={t("notes.toolbar.redo", "Redo")}
          glyph={"↷"}
          onPress={() => editor.redo()}
          disabled={!state.canRedo}
        />
        <ToolButton
          label={t("notes.toolbar.bold", "Bold")}
          glyph="B"
          glyphStyle={{ fontWeight: "700" }}
          active={state.isBoldActive}
          onPress={() => editor.toggleBold()}
        />
        <ToolButton
          label={t("notes.toolbar.italic", "Italic")}
          glyph="I"
          glyphStyle={{ fontStyle: "italic" }}
          active={state.isItalicActive}
          onPress={() => editor.toggleItalic()}
        />
        <ToolButton
          label={t("notes.toolbar.strike", "Strikethrough")}
          glyph="S"
          glyphStyle={{ textDecorationLine: "line-through" }}
          active={state.isStrikeActive}
          onPress={() => editor.toggleStrike()}
        />
        <ToolButton
          label={t("notes.toolbar.code", "Inline code")}
          glyph="</>"
          active={state.isCodeActive}
          onPress={() => editor.toggleCode()}
        />
        <ToolButton
          label={t("notes.toolbar.h1", "Heading 1")}
          glyph="H1"
          onPress={() => editor.toggleHeading(1)}
        />
        <ToolButton
          label={t("notes.toolbar.h2", "Heading 2")}
          glyph="H2"
          onPress={() => editor.toggleHeading(2)}
        />
        <ToolButton
          label={t("notes.toolbar.h3", "Heading 3")}
          glyph="H3"
          onPress={() => editor.toggleHeading(3)}
        />
        <ToolButton
          label={t("notes.toolbar.bulletList", "Bulleted list")}
          glyph={"•"}
          active={state.isBulletListActive}
          onPress={() => editor.toggleBulletList()}
        />
        <ToolButton
          label={t("notes.toolbar.orderedList", "Numbered list")}
          glyph="1."
          active={state.isOrderedListActive}
          onPress={() => editor.toggleOrderedList()}
        />
        <ToolButton
          label={t("notes.toolbar.quote", "Quote")}
          glyph={"❝"}
          active={state.isBlockquoteActive}
          onPress={() => editor.toggleBlockquote()}
        />
        <ToolButton
          label={t("notes.toolbar.link", "Link")}
          glyph={"🔗"}
          active={state.isLinkActive}
          disabled={!state.canSetLink && !state.isLinkActive}
          onPress={() => setLinkOpen(true)}
        />
        <ToolButton
          label={t("notes.toolbar.textColor", "Text colour")}
          glyph="A"
          glyphStyle={styles.colorGlyph}
          active={colorOpen}
          onPress={() => setColorOpen((v) => !v)}
        />
      </ScrollView>
      {colorOpen ? (
        <View style={styles.colorRow} accessibilityLabel={t("notes.toolbar.textColor", "Text colour")}>
          {TEXT_COLORS.map((c) => (
            <Pressable
              key={c}
              accessibilityRole="button"
              accessibilityLabel={`${t("notes.toolbar.textColor", "Text colour")} ${c}`}
              onPress={() => {
                editor.setColor(c);
                setColorOpen(false);
              }}
              style={styles.swatchHit}
            >
              <View style={[styles.swatch, { backgroundColor: c }]} />
            </Pressable>
          ))}
          <ToolButton
            label={t("notes.toolbar.clearColor", "Remove text colour")}
            glyph={"A↺"}
            onPress={() => {
              editor.unsetColor();
              setColorOpen(false);
            }}
          />
        </View>
      ) : null}
      <LinkModal
        visible={linkOpen}
        initial={state.activeLink ?? ""}
        t={t}
        onClose={() => setLinkOpen(false)}
        onSubmit={(url) => {
          setLinkOpen(false);
          editor.setLink(url);
        }}
        onRemove={() => {
          setLinkOpen(false);
          editor.setLink("");
        }}
      />
    </View>
  );
}

interface Props {
  /** Sanitized HTML (use toEditorHtml for stored content). */
  initialHtml: string;
  t: Translate;
  /** Called when the content differs from / returns to the loaded content. */
  onDirtyChange: (dirty: boolean) => void;
}

const NoteRichEditor = forwardRef<NoteRichEditorHandle, Props>(
  function NoteRichEditor({ initialHtml, t, onDirtyChange }, ref) {
    const editor = useEditorBridge({
      bridgeExtensions: BRIDGES,
      initialContent: initialHtml || "<p></p>",
      autofocus: false,
      avoidIosKeyboard: true,
    });
    const { isReady } = useBridgeState(editor);
    const baseline = useRef<string | null>(null);
    const lastDirty = useRef(false);

    // Remember what the editor itself serialises right after load, so only
    // real edits (not TipTap's normalisation of the stored HTML) count.
    useEffect(() => {
      if (!isReady || baseline.current !== null) return;
      let cancelled = false;
      editor
        .getHTML()
        .then((html) => {
          if (!cancelled && baseline.current === null) {
            baseline.current = sanitizeRichText(html);
          }
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }, [editor, isReady]);

    useEffect(() => {
      return editor._subscribeToContentUpdate(() => {
        editor
          .getHTML()
          .then((html) => {
            const clean = sanitizeRichText(html);
            if (baseline.current === null) {
              baseline.current = clean;
              return;
            }
            const dirty = clean !== baseline.current;
            if (dirty !== lastDirty.current) {
              lastDirty.current = dirty;
              onDirtyChange(dirty);
            }
          })
          .catch(() => {});
      });
    }, [editor, onDirtyChange]);

    const getHtml = useCallback(async () => {
      if (!isReady) return initialHtml;
      return sanitizeRichText(await editor.getHTML());
    }, [editor, initialHtml, isReady]);

    useImperativeHandle(
      ref,
      () => ({
        getHtml,
        markSaved: (html: string) => {
          baseline.current = html;
          lastDirty.current = false;
          onDirtyChange(false);
        },
        replaceContent: (html: string) => {
          // the next content update re-baselines (TipTap normalises the HTML), so this does not count as an edit
          baseline.current = null;
          lastDirty.current = false;
          editor.setContent(sanitizeRichText(html) || "<p></p>");
        },
        isFocused: () => Boolean((editor.getEditorState() as { isFocused?: boolean } | undefined)?.isFocused),
      }),
      [editor, getHtml, onDirtyChange],
    );

    return (
      <View style={styles.wrap}>
        <NoteToolbar editor={editor} t={t} />
        <View
          style={styles.editorBox}
          accessibilityLabel={t("notes.contentLabel", "Note content")}
        >
          <RichText editor={editor} />
        </View>
      </View>
    );
  },
);

export default NoteRichEditor;

const styles = StyleSheet.create({
  wrap: { flex: 1, minHeight: 280 },
  editorBox: {
    flex: 1,
    minHeight: 220,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    overflow: "hidden",
    backgroundColor: colors.surface,
  },
  toolbar: { flexGrow: 0, marginBottom: spacing.sm },
  toolbarContent: { gap: spacing.xs, alignItems: "center" },
  toolBtn: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: spacing.sm,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: borderRadius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  toolBtnActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  toolBtnDisabled: { opacity: 0.4 },
  toolGlyph: { color: colors.text, fontSize: fontSize.md, fontWeight: "600" },
  toolGlyphActive: { color: "#fff" },
  colorGlyph: { color: "#dc2626", fontWeight: "700" },
  colorRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    marginBottom: spacing.sm,
  },
  swatchHit: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  swatch: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.5)",
    justifyContent: "center",
    padding: spacing.xl,
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderRadius: borderRadius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  modalTitle: { fontSize: fontSize.lg, fontWeight: "700", color: colors.text },
  modalInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    minHeight: 44,
    color: colors.text,
    fontSize: fontSize.md,
  },
  modalError: { color: colors.danger, fontSize: fontSize.sm },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  modalBtn: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: "center",
    paddingHorizontal: spacing.md,
  },
  modalBtnText: { color: colors.text, fontSize: fontSize.md },
  modalBtnPrimary: { color: colors.primary, fontSize: fontSize.md, fontWeight: "700" },
  modalBtnDanger: { color: colors.danger, fontSize: fontSize.md },
});
