import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import api from "../../api/api";
import { asList } from "../../api/lists";
import { useQueryClient } from "@tanstack/react-query";
import { useNotesQuery } from "../../api/queries";
import { NotesIcon } from "../icons/FeatureIcons";
import { useTranslation } from "../../context/TranslationContext";
import { useAuth } from "../../context/AuthContext";
import { Button, EmptyState, Field, Input, Textarea, useToast } from "../ui";
import DashboardTile from "./DashboardTile";

const SHOWN = 4;
const DEFAULT_NOTE_COLOR = "#fef3c7";

function plainText(html) {
  return String(html ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function QuickNoteForm({ onCreated, onCancel }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [saving, setSaving] = useState(false);
  const contentRef = useRef(null);

  // The "New note" button disappears when the form opens: move focus into it.
  useEffect(() => {
    contentRef.current?.focus();
  }, []);

  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const created = await api.createNote({
        title: title.trim() || t("notes.untitled", "Untitled"),
        content,
        color: DEFAULT_NOTE_COLOR,
      });
      onCreated(created);
    } catch {
      toast.error(t("notes.createError", "Couldn't create the note."));
      setSaving(false);
    }
  };

  return (
    <form className="dash-quick-note" onSubmit={submit}>
      <Field label={t("notes.titleLabel", "Title")} optional>
        <Input value={title} onChange={(e) => setTitle(e.target.value)} disabled={saving} />
      </Field>
      <Field label={t("notes.placeholder", "Start writing…")}>
        <Textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          disabled={saving}
          rows={3}
          ref={contentRef}
        />
      </Field>
      <div className="dash-quick-note__actions">
        <Button variant="ghost" size="sm" type="button" onClick={onCancel} disabled={saving}>
          {t("common.cancel", "Cancel")}
        </Button>
        <Button size="sm" type="submit" loading={saving} disabled={content.trim().length === 0}>
          {t("notes.createFromDashboard", "Create note")}
        </Button>
      </div>
    </form>
  );
}

export default function NotesSummary({ frame }) {
  const { t } = useTranslation();
  const { hasPermission } = useAuth();
  const navigate = useNavigate();
  const [composing, setComposing] = useState(false);
  const canManage = hasPermission?.("notes.manage") ?? true;
  const queryClient = useQueryClient();
  const query = useNotesQuery();
  const notes = asList(query.data);

  return (
    <DashboardTile
      frame={{ ...frame, errorTitle: t("dashboard.tile.notes.error", "Couldn't load notes.") }}
      title={t("notes.title", "Notes")}
      icon={<NotesIcon size={18} />}
      count={query.data === undefined ? undefined : notes.length}
      link={{ to: "/notes", label: t("dashboard.tile.notes.all", "All notes") }}
      query={query}
      isEmpty={() => notes.length === 0 && !composing}
      empty={
        <EmptyState
          variant="compact"
          as="h3"
          title={t("notes.empty", "No notes yet.")}
          action={
            canManage && (
              <Button size="sm" variant="secondary" onClick={() => setComposing(true)}>
                {t("notes.new", "New note")}
              </Button>
            )
          }
        />
      }
    >
      {() => (
        <>
          {composing ? (
            <QuickNoteForm
              onCancel={() => setComposing(false)}
              onCreated={(created) => {
                queryClient.invalidateQueries({ queryKey: ["notes"] });
                navigate(`/notes/${created.id}`);
              }}
            />
          ) : (
            canManage && (
              <Button size="sm" variant="ghost" iconStart="+" onClick={() => setComposing(true)}>
                {t("notes.new", "New note")}
              </Button>
            )
          )}
          <ul className="dash-list">
            {notes.slice(0, SHOWN).map((note) => {
              const preview = plainText(note.content);
              return (
                <li key={note.id} className="dash-list__item dash-list__item--stacked">
                  <Link to={`/notes/${note.id}`} className="dash-list__link">
                    {note.title || t("notes.untitled", "Untitled")}
                  </Link>
                  {preview && (
                    <span className="dash-list__meta dash-list__preview">
                      {preview.length > 60 ? `${preview.slice(0, 60)}…` : preview}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </DashboardTile>
  );
}
