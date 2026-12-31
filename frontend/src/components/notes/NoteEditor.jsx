import React, { useEffect, useRef, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Color } from "@tiptap/extension-color";
import { TextStyle } from "@tiptap/extension-text-style";
import Link from "@tiptap/extension-link";
import { useTranslation } from "../../context/TranslationContext";
import { isContentTooLarge } from "../../utils/apiErrorMessage";
import { sanitizeRichText } from "../../utils/sanitizeRichText";
import { draftKey as scopedDraftKey, takeDraft } from "../../utils/drafts";
import { useNoteAutosave } from "../../hooks/useNoteAutosave";
import { Button, Dialog, Field, IconButton, Input, Menu, RemoteChangeNotice, useToast } from "../ui";
import NoteToolbar from "./NoteToolbar";
import { NOTE_COLORS, colorName, normalizeColor } from "./noteColors";

function SaveStatus({ status, savedAt, error, onRetry }) {
  const { t, locale } = useTranslation();
  const time = savedAt
    ? savedAt.toLocaleTimeString(locale === "en" ? "en-GB" : "pl-PL", { hour: "2-digit", minute: "2-digit" })
    : "";
  return (
    <p className={`note-status note-status--${status}`} role="status" aria-live="polite">
      {status === "saving" && t("notes.status.saving", "Saving…")}
      {status === "saved" && t("notes.status.saved", "Saved · {time}", { time })}
      {status === "error" && (
        <>
          {t("notes.status.error", "Not saved")}
          {isContentTooLarge(error) && <> – {t("error.contentTooLarge", "The content is too large or nested too deeply to save.")}</>} –{" "}
          <button type="button" className="note-status__retry" onClick={onRetry}>
            {t("common.retry", "Try again")}
          </button>
        </>
      )}
    </p>
  );
}

/** What the server holds for a note (the fields the editor shows). */
function serverVersion(note) {
  return JSON.stringify([note?.title ?? "", note?.content ?? "", normalizeColor(note?.color)]);
}

function LinkDialog({ open, onClose, onSubmit }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState("");
  const [error, setError] = useState(null);
  useEffect(() => {
    if (open) {
      setUrl("");
      setError(null);
    }
  }, [open]);
  const submit = (event) => {
    event.preventDefault();
    const value = url.trim();
    if (!/^(https?:\/\/|mailto:)/i.test(value)) {
      setError(t("notes.link.invalid", "Enter an address starting with https:// or mailto:"));
      return;
    }
    onSubmit(value);
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={t("notes.link.title", "Insert link")}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel", "Cancel")}
          </Button>
          <Button type="submit" form="note-link-form">
            {t("notes.link.insert", "Insert")}
          </Button>
        </>
      }
    >
      <form id="note-link-form" onSubmit={submit} noValidate>
        <Field label={t("notes.link.url", "Address (URL)")} error={error}>
          <Input type="url" value={url} onChange={(e) => setUrl(e.target.value)} data-autofocus />
        </Field>
      </form>
    </Dialog>
  );
}

/**
 * Editor of one note (mounted with key={note.id}): title, colour, share,
 * ⋯ menu (Delete note…), toolbar, TipTap content, autosave status.
 * Read-only without notes.manage.
 *
 * L0 (live): `note` is the live cache entry. A newer server version (saved
 * elsewhere) replaces the content in place while the editor is clean and not
 * focused; otherwise a notice offers to load it and nothing is overwritten.
  * `removed`: the note left the list while open (deleted, or sharing revoked);
 * the page keeps the editor. Then, and after a 403/404 from autosave (K31),
 * nothing is saved or stored: the text stays only on screen and can be copied.
 * `draftScope` (`{userId}:{instanceId}`) binds the stored draft to this session
 * (L0W-01); a restored draft carries the server version it was based on and
 * shows the notice when the note changed meanwhile (L0W-02).
 * `focusTitle`: a note just created starts in its title (no intermediate form).
 */
export default function NoteEditor({ note, removed = false, draftScope = null, currentUserId = null, onAccessLost, canManage, canShare, onSave, onShare, onDelete, onStatusChange, autosaveRef, focusTitle = false }) {
  const { t } = useTranslation();
  const toast = useToast();
  // Without a session scope the key is never in the active scope: nothing is stored.
  const draftKey = scopedDraftKey(draftScope ?? "none", `note:${note.id}`);
  const [restored] = useState(() => takeDraft(draftKey));
  // L0W-02: the draft was taken from another server version than the one now in the cache.
  const [restoredConflict] = useState(() => Boolean(restored) && restored.base !== serverVersion(note));
  const [title, setTitle] = useState(restored?.title ?? note.title ?? "");
  const [color, setColor] = useState(normalizeColor(restored?.color ?? note.color));
  const [linkOpen, setLinkOpen] = useState(false);
  const titleRef = useRef(title);
  const colorRef = useRef(color);
  titleRef.current = title;
  colorRef.current = color;
  const markDirtyRef = useRef(() => {});
  const articleRef = useRef(null);
  const titleInputRef = useRef(null);
  const noteRef = useRef(note);
  noteRef.current = note;
  // The server version this editor is based on (updated by our own saves too).
  const knownRef = useRef(restoredConflict ? String(restored.base ?? "") : serverVersion(note));
  const [remoteChanged, setRemoteChanged] = useState(restoredConflict);

  const editor = useEditor({
    // StarterKit 3 has its own link extension: ours replaces it.
    extensions: [StarterKit.configure({ link: false }), TextStyle, Color, Link.configure({ openOnClick: false })],
    content: sanitizeRichText(restored?.content ?? note.content ?? ""),
    editable: canManage,
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": t("notes.contentLabel", "Note content"),
        ...(canManage ? {} : { "aria-readonly": "true" }),
      },
    },
    onUpdate: () => markDirtyRef.current(),
    onBlur: () => void autosave.flush(),
  });

  const autosave = useNoteAutosave({
    draftKey,
    enabled: canManage,
    // While the notice asks what to do with a version saved elsewhere, nothing is sent;
    // once the note is gone (removed elsewhere, 403/404) nothing is sent or stored (K31).
    paused: remoteChanged || removed,
    persist: !removed && Boolean(draftScope),
    draftMeta: () => ({ base: knownRef.current }),
    getPayload: () => ({
      title: titleRef.current.trim() || t("notes.untitled", "Untitled"),
      content: sanitizeRichText(editor?.getHTML() ?? ""),
      color: normalizeColor(colorRef.current),
    }),
    save: async (payload) => {
      const updated = await onSave(note, payload);
      knownRef.current = serverVersion({ ...noteRef.current, ...(updated ?? {}) });
      return updated;
    },
  });
  markDirtyRef.current = autosave.markDirty;
  const gone = removed || autosave.lost !== null;
  const isOwner = currentUserId !== null && note.ownerId === currentUserId;
  const goneText =
    autosave.lost === 403 || !isOwner
      ? t("live.noteAccessLost", "You no longer have access to this note. Your changes can't be saved: copy the text if you want to keep it.")
      : t("live.noteRemoved", "This note was deleted. Your changes can't be saved: restore it from the trash or copy the text.");

  // The list left the note in place after a 403/404: let the page refresh it.
  useEffect(() => {
    if (autosave.lost !== null) onAccessLost?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autosave.lost]);
  // Back in the list (restored from the trash, shared again): autosave works again.
  const wasRemovedRef = useRef(removed);
  useEffect(() => {
    if (wasRemovedRef.current && !removed) autosave.resume();
    wasRemovedRef.current = removed;
  }, [removed, autosave]);

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(editor?.getText?.() ?? "");
      toast.success(t("live.copied", "Text copied."));
    } catch {
      toast.error(t("live.copyFailed", "Couldn't copy. Select the text and copy it yourself."));
    }
  };

  useEffect(() => {
    if (autosaveRef) autosaveRef.current = autosave;
  });
  useEffect(() => {
    onStatusChange?.(autosave.status);
  }, [autosave.status, onStatusChange]);

  useEffect(() => {
    if (focusTitle) titleInputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A draft from a failed save / forced logout came back: keep it dirty and say so.
  useEffect(() => {
    if (!restored) return;
    autosave.markDirty();
    toast.info(t("notes.draftRestored", "Restored your unsaved changes."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Takes the server version into the editor (title, colour, content) without marking it dirty.
  const applyServerVersion = () => {
    const current = noteRef.current;
    knownRef.current = serverVersion(current);
    if (autosave.status === "dirty" || autosave.status === "error") autosave.discard();
    setTitle(current.title ?? "");
    setColor(normalizeColor(current.color));
    editor?.commands?.setContent?.(sanitizeRichText(current.content ?? ""), { emitUpdate: false });
    setRemoteChanged(false);
  };

  // L0: a newer server version arrived (refetch, future push).
  const incomingVersion = serverVersion(note);
  useEffect(() => {
    if (removed || autosave.status === "saving") return;
    if (incomingVersion === knownRef.current) {
      setRemoteChanged(false);
      return;
    }
    if (remoteChanged) return; // already asking
    const focused = Boolean(editor?.isFocused) || Boolean(articleRef.current?.contains(document.activeElement));
    const busy = canManage && (autosave.status === "dirty" || autosave.status === "error" || focused);
    if (busy) setRemoteChanged(true);
    else applyServerVersion();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingVersion, autosave.status, removed, remoteChanged]);

  // "Keep my version": autosave resumes and the next save overwrites the other version.
  const keepMine = () => {
    knownRef.current = incomingVersion;
    setRemoteChanged(false);
  };

  const insertLink = (url) => {
    setLinkOpen(false);
    if (!editor) return;
    if (editor.state.selection.empty) {
      // Structured node, never interpolated HTML.
      editor.chain().focus().insertContent({ type: "text", text: url, marks: [{ type: "link", attrs: { href: url } }] }).run();
    } else {
      editor.chain().focus().setLink({ href: url }).run();
    }
  };

  const menuItems = gone ? [] : [
    canShare && { id: "share", label: t("notes.share", "Share"), onSelect: () => onShare(note) },
    canManage && { id: "delete", label: t("notes.delete.open", "Delete note…"), danger: true, onSelect: () => onDelete(note) },
  ].filter(Boolean);

  return (
    <article ref={articleRef} className="note-editor" aria-label={title || t("notes.untitled", "Untitled")}>
      <RemoteChangeNotice
        stale={remoteChanged}
        removed={gone}
        removedText={goneText}
        removedAction={
          <Button size="sm" variant="secondary" onClick={copyText}>
            {t("live.copy", "Copy text")}
          </Button>
        }
        onReload={applyServerVersion}
        onDismiss={keepMine}
        resourceType="note"
        resourceId={note.id}
        className="note-editor__remote"
      />
      <div className="note-editor__head">
        {canManage ? (
          <Field label={t("notes.titleLabel", "Title")} className="note-editor__title">
            <Input
              value={title}
              ref={titleInputRef}
              data-note-title
              onChange={(e) => {
                setTitle(e.target.value);
                autosave.markDirty();
              }}
              onBlur={() => void autosave.flush()}
            />
          </Field>
        ) : (
          <h2 className="note-editor__title-ro">{title || t("notes.untitled", "Untitled")}</h2>
        )}
        {canManage && (
          <Field label={t("notes.color", "Note colour")} className="note-editor__color">
            <select
              className="input"
              value={color}
              onChange={(e) => {
                setColor(e.target.value);
                autosave.markDirty();
              }}
            >
              {NOTE_COLORS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.key, option.fallback)}
                </option>
              ))}
              {!NOTE_COLORS.some((option) => option.value === color) && <option value={color}>{colorName(color, t)}</option>}
            </select>
          </Field>
        )}
        {menuItems.length > 0 && (
          <Menu
            items={menuItems}
            label={t("notes.actions", "Note actions")}
            trigger={({ ref, props }) => (
              <IconButton ref={ref} icon="more" variant="ghost" label={t("notes.actions", "Note actions")} {...props} />
            )}
          />
        )}
      </div>

      {canManage && <NoteToolbar editor={editor} onLink={() => setLinkOpen(true)} />}

      <div className="note-editor__content">
        <EditorContent editor={editor} className="notes-tiptap" />
      </div>

      {canManage && !gone && <SaveStatus status={autosave.status} savedAt={autosave.savedAt} error={autosave.error} onRetry={() => void autosave.flush()} />}

      <LinkDialog open={linkOpen} onClose={() => setLinkOpen(false)} onSubmit={insertLink} />
    </article>
  );
}
