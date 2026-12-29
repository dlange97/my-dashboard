import React from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "../../context/TranslationContext";
import { EmptyState, Field, Input, VisuallyHidden } from "../ui";
import { colorName, normalizeColor } from "./noteColors";

function plainText(html) {
  return String(html ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Notes as links to /notes/:id (no delete here — P0). */
export default function NotesList({ notes, activeId, search, onSearch, onNavigate }) {
  const { t, locale } = useTranslation();
  const needle = search.trim().toLowerCase();
  const visible = needle
    ? notes.filter((note) => `${note.title ?? ""} ${plainText(note.content)}`.toLowerCase().includes(needle))
    : notes;
  const date = (value) =>
    value ? new Date(value).toLocaleDateString(locale === "en" ? "en-GB" : "pl-PL", { day: "numeric", month: "numeric" }) : "";

  return (
    <div className="notes-list">
      <Field label={t("notes.search", "Search notes")}>
        <Input type="search" value={search} onChange={(e) => onSearch(e.target.value)} />
      </Field>
      {visible.length === 0 ? (
        <EmptyState variant="filtered" onClearFilters={() => onSearch("")} />
      ) : (
        <ul className="notes-list__items">
          {visible.map((note) => {
            const current = String(note.id) === String(activeId);
            return (
              <li key={note.id}>
                <Link
                  to={`/notes/${note.id}`}
                  className={`notes-list__item${current ? " is-current" : ""}`}
                  aria-current={current ? "page" : undefined}
                  onClick={(event) => onNavigate?.(event, note)}
                >
                  <span className="notes-list__dot" style={{ background: normalizeColor(note.color) }} aria-hidden="true" />
                  <span className="notes-list__title">{note.title || t("notes.untitled", "Untitled")}</span>
                  <VisuallyHidden>, {colorName(note.color, t)}</VisuallyHidden>
                  <span className="notes-list__date">{date(note.updatedAt ?? note.createdAt)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
