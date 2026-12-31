import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import { useTranslation } from "../context/TranslationContext";
import { useAuth } from "../context/AuthContext";
import { useNotes, useNotesTrash } from "../hooks/useNotes";
import { useQueryClient } from "@tanstack/react-query";
import { draftScopeOf } from "../utils/drafts";
import { useShareModal } from "../hooks/useShareModal";
import { MQ, useMediaQuery } from "../hooks/useMediaQuery";
import {
  Button,
  CardSkeleton,
  Dialog,
  EmptyState,
  ErrorState,
  ListSkeleton,
  PageHeader,
  QueryBoundary,
  useConfirm,
  useToast,
} from "../components/ui";
import ShareUserModal from "../components/ui/ShareUserModal";
import NotesList from "../components/notes/NotesList";
import ChunkBoundary from "../components/pwa/ChunkBoundary";
import { lazyChunk } from "../app/lazyChunk";
import "../components/notes/notes.css";

// TipTap + ProseMirror: only once a note is open, the list does not wait for them.
const NoteEditor = lazyChunk(() => import("../components/notes/NoteEditor"));

function NotesTrash() {
  const { t } = useTranslation();
  const toast = useToast();
  // Loaded on first open: the answer carries the full contents of every trashed note.
  const [opened, setOpened] = useState(false);
  const trash = useNotesTrash({ enabled: opened });
  if (!trash.supported) return null;
  return (
    <details className="notes-trash" onToggle={(event) => event.currentTarget.open && setOpened(true)}>
      <summary>{t("notes.trash.title", "Trash (30 days)")}</summary>
      {trash.query.isPending ? (
        <p className="notes-trash__empty" role="status">{t("common.loading", "Loading…")}</p>
      ) : trash.items.length === 0 ? (
        <p className="notes-trash__empty">{t("notes.trash.empty", "The trash is empty.")}</p>
      ) : (
        <ul>
          {trash.items.map((note) => (
            <li key={note.id}>
              <span>{note.title || t("notes.untitled", "Untitled")}</span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  trash
                    .restore(note)
                    .then(() => toast.success(t("notes.trash.restored", "Note restored.")))
                    .catch(() => toast.error(t("notes.restoreError", "Couldn't restore the note.")))
                }
              >
                {t("notes.trash.restore", "Restore")}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

/** /notes and /notes/:noteId — list + editor (≥1024 side by side). */
export default function NotesPage() {
  const { noteId } = useParams();
  const [searchParams] = useSearchParams();
  const { t } = useTranslation();
  const { user, hasPermission } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const wide = useMediaQuery(MQ.lg);
  const notesApi = useNotes();
  const queryClient = useQueryClient();
  const share = useShareModal();
  const [confirmDialog, confirm] = useConfirm();
  const [search, setSearch] = useState("");
  const [pendingLeave, setPendingLeave] = useState(null);
  const [newNoteId, setNewNoteId] = useState(null); // its editor starts with the title focused
  const statusRef = useRef("idle");
  const autosaveRef = useRef(null);
  const canManage = hasPermission("notes.manage");
  const { notes, query } = notesApi;

  const legacyId = searchParams.get("noteId");
  const found = noteId ? notes.find((note) => String(note.id) === String(noteId)) : null;
  // L0: a note deleted elsewhere while open keeps its editor (with a notice), so the text is not lost.
  const lastActiveRef = useRef(null);
  if (found) lastActiveRef.current = found;
  const removedNote =
    !found && noteId && query.data !== undefined && String(lastActiveRef.current?.id) === String(noteId) ? lastActiveRef.current : null;
  const active = found ?? removedNote;

  // /notes on a wide screen opens the most recent note.
  useEffect(() => {
    if (!noteId && !legacyId && wide && notes.length > 0) navigate(`/notes/${notes[0].id}`, { replace: true });
  }, [noteId, legacyId, wide, notes, navigate]);

  const onStatusChange = useCallback((status) => {
    statusRef.current = status;
  }, []);

  if (!noteId && legacyId) return <Navigate to={`/notes/${encodeURIComponent(legacyId)}`} replace />;

  const handleNew = async () => {
    const created = await notesApi.create().catch(() => null);
    if (!created) return;
    setNewNoteId(created.id);
    navigate(`/notes/${created.id}`);
  };

  const handleDelete = async (note) => {
    const name = note.title || t("notes.untitled", "Untitled");
    const ok = await confirm({
      title: t("notes.delete.title", "Delete note “{name}”?", { name }),
      message: t("notes.delete.trashBody", "The note goes to the trash. You can restore it for 30 days."),
      confirmLabel: t("notes.delete.confirm", "Delete note"),
    });
    if (!ok) return;
    navigate("/notes");
    await notesApi.remove(note);
  };

  const handleShare = async (selectedUser) => {
    if (!share.shareTarget || !selectedUser?.id) return;
    try {
      await notesApi.share(share.shareTarget, selectedUser.id);
      share.closeShareModal();
      toast.success(t("share.done", "Shared."));
    } catch {
      toast.error(t("share.error", "Couldn't share."));
    }
  };

  // Leaving a note whose last save failed: ask first (UX 5.4).
  const onNavigate = (event, target) => {
    if (statusRef.current !== "error" || String(target.id) === String(noteId)) return;
    event.preventDefault();
    setPendingLeave(target);
  };

  const showList = wide || !noteId;
  const showEditor = Boolean(noteId);
  const newButton = canManage && (
    <Button iconStart="+" onClick={handleNew}>
      {t("notes.new", "New note")}
    </Button>
  );

  return (
    <div className={`notes-page${wide ? " is-wide" : ""}`}>
      <PageHeader
        title={t("notes.title", "Notes")}
        back={!wide && noteId ? { to: "/notes", label: t("notes.backToList", "All notes") } : undefined}
        actions={newButton}
      />

      <QueryBoundary
        query={query}
        isEmpty={() => notes.length === 0 && !removedNote}
        loading={
          <div className="notes-layout">
            {showList && <ListSkeleton rows={5} />}
            {showEditor && <CardSkeleton lines={6} />}
          </div>
        }
        empty={
          <EmptyState
            title={t("notes.empty.title", "You don't have any notes yet")}
            body={t("notes.empty.body", "Save ideas, recipes and lists – you can share them.")}
            action={newButton}
          />
        }
      >
        {() => (
          <div className="notes-layout">
            {showList && (
              <nav className="notes-layout__list" aria-label={t("notes.listLabel", "Notes")}>
                <NotesList notes={notes} activeId={noteId} search={search} onSearch={setSearch} onNavigate={onNavigate} />
                <NotesTrash />
              </nav>
            )}
            {showEditor && (
              <div className="notes-layout__editor">
                {active ? (
                  <ChunkBoundary resetKey={active.id}>
                    <Suspense fallback={<CardSkeleton lines={6} />}>
                      <NoteEditor
                        key={active.id}
                        note={active}
                        removed={Boolean(removedNote)}
                        draftScope={draftScopeOf(user?.id, user?.instanceId)}
                        currentUserId={user?.id ?? null}
                        onAccessLost={() => queryClient.invalidateQueries({ queryKey: ["notes"] })}
                        canManage={canManage}
                        canShare={canManage && !removedNote && active.ownerId === user?.id}
                        onSave={notesApi.save}
                        onShare={share.openShareModal}
                        onDelete={handleDelete}
                        onStatusChange={onStatusChange}
                        autosaveRef={autosaveRef}
                        focusTitle={active.id === newNoteId}
                      />
                    </Suspense>
                  </ChunkBoundary>
                ) : (
                  <ErrorState
                    error={{ status: 404 }}
                    title={t("notes.notFound.title", "Note not found")}
                    body={t("notes.notFound.body", "It may have been deleted or is no longer shared with you.")}
                    action={
                      <Link to="/notes" className="btn btn--secondary btn--sm">
                        ← {t("notes.backToList", "All notes")}
                      </Link>
                    }
                  />
                )}
              </div>
            )}
          </div>
        )}
      </QueryBoundary>

      <Dialog
        open={Boolean(pendingLeave)}
        onClose={() => setPendingLeave(null)}
        size="sm"
        title={t("notes.unsaved.title", "You have unsaved changes")}
        description={t("notes.unsaved.body", "The last changes to this note were not saved.")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPendingLeave(null)} data-autofocus>
              {t("notes.unsaved.stay", "Stay")}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                const target = pendingLeave;
                setPendingLeave(null);
                statusRef.current = "idle";
                navigate(`/notes/${target.id}`);
              }}
            >
              {t("notes.unsaved.leave", "Leave without saving")}
            </Button>
            <Button
              onClick={async () => {
                const target = pendingLeave;
                const ok = await autosaveRef.current?.flush();
                setPendingLeave(null);
                if (ok) navigate(`/notes/${target.id}`);
              }}
            >
              {t("notes.unsaved.retry", "Try saving again")}
            </Button>
          </>
        }
      />

      <ShareUserModal
        isOpen={Boolean(share.shareTarget)}
        title={t("notes.shareTitle", "Share note")}
        loading={share.shareUsersLoading}
        users={share.shareUsers}
        search={share.shareSearch}
        onSearchChange={share.setShareSearch}
        currentUserId={user?.id}
        alreadySharedUserIds={share.shareTarget?.sharedWithUserIds ?? []}
        onClose={share.closeShareModal}
        onConfirm={handleShare}
      />
      {confirmDialog}
    </div>
  );
}
