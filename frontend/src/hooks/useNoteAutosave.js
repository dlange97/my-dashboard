import { useCallback, useEffect, useRef, useState } from "react";
import { clearDraft, registerDraftProvider, saveDraft } from "../utils/drafts";
import { useUnsavedChanges } from "../utils/unsavedChanges";

export const SAVE_DEBOUNCE_MS = 1000;

/** The server says the note is gone (404) or no longer ours to edit (403). */
const isAccessLoss = (error) => error?.status === 403 || error?.status === 404;

/**
 * Autosave (UX 5.4): 1 s after the last change, on blur, when the note
 * changes (unmount) and on pagehide. No onMouseLeave.
 *
 * status: "idle" | "dirty" | "saving" | "saved" | "error"; savedAt: Date.
 * On error the payload is kept in sessionStorage (draft `draftKey`, scoped to
 * the user and instance, see utils/drafts) and offered back after a reload or
 * a forced logout, with `draftMeta()` merged in (e.g. the server version the
 * draft is based on, L0W-02).
 * `paused` (L0): nothing is sent while the editor asks the user about a
 * version saved elsewhere; leaving meanwhile keeps the change as a draft.
 * `persist: false` (K31): nothing is stored in sessionStorage either.
 * `lost` (L0W-03, K31): after a 403/404 autosave stops and nothing is stored:
 * the text stays only in memory (to be copied) until `resume()`.
 * `discard()` drops the local changes (the user loaded the other version).
 */
export function useNoteAutosave({ draftKey, getPayload, save, enabled = true, paused = false, persist = true, draftMeta }) {
  const [status, setStatus] = useState("idle");
  const [savedAt, setSavedAt] = useState(null);
  const [error, setError] = useState(null);
  const [lost, setLost] = useState(null); // null | 403 | 404
  const dirtyRef = useRef(false);
  const savingRef = useRef(null);
  const timerRef = useRef(null);
  const getPayloadRef = useRef(getPayload);
  const saveRef = useRef(save);
  const draftMetaRef = useRef(draftMeta);
  const pausedRef = useRef(paused);
  const lostRef = useRef(null);
  const persistRef = useRef(persist);
  getPayloadRef.current = getPayload;
  saveRef.current = save;
  draftMetaRef.current = draftMeta;
  pausedRef.current = paused;
  persistRef.current = persist;

  const canPersist = () => persistRef.current && lostRef.current === null;
  const draftData = () => ({ ...getPayloadRef.current(), ...(draftMetaRef.current?.() ?? {}) });
  const keepDraft = (data) => {
    if (canPersist()) saveDraft(draftKey, data);
  };

  const flush = useCallback(async () => {
    clearTimeout(timerRef.current);
    if (!dirtyRef.current) return savingRef.current ?? true;
    // paused (L0: the editor asks what to do with a version saved elsewhere) or access lost: keep the change local
    if (pausedRef.current || lostRef.current !== null) return false;
    if (savingRef.current) await savingRef.current;
    if (!dirtyRef.current) return true;
    const payload = getPayloadRef.current();
    const data = { ...payload, ...(draftMetaRef.current?.() ?? {}) };
    dirtyRef.current = false;
    setStatus("saving");
    savingRef.current = (async () => {
      try {
        await saveRef.current(payload);
        clearDraft(draftKey);
        setSavedAt(new Date());
        setError(null);
        setStatus(dirtyRef.current ? "dirty" : "saved");
        return true;
      } catch (err) {
        dirtyRef.current = true;
        setError(err ?? null);
        if (isAccessLoss(err)) {
          // K31: no further saves and no copy on this device, only the text on screen
          lostRef.current = err.status;
          setLost(err.status);
          clearTimeout(timerRef.current);
          clearDraft(draftKey);
        } else if (persistRef.current) {
          saveDraft(draftKey, data);
        }
        setStatus("error");
        return false;
      } finally {
        savingRef.current = null;
      }
    })();
    return savingRef.current;
  }, [draftKey]);

  const markDirty = useCallback(() => {
    if (!enabled) return;
    dirtyRef.current = true;
    setStatus("dirty");
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS);
  }, [enabled, flush]);

  // Unpaused with local changes: save them now.
  useEffect(() => {
    if (!paused && persist && dirtyRef.current) void flush();
  }, [paused, persist, flush]);

  // Not to be persisted any more (K31): a draft stored earlier goes too.
  useEffect(() => {
    if (!persist) clearDraft(draftKey);
  }, [persist, draftKey]);

  /** Drops the unsaved local changes (the user loaded the version saved elsewhere). */
  const discard = useCallback(() => {
    clearTimeout(timerRef.current);
    dirtyRef.current = false;
    clearDraft(draftKey);
    setError(null);
    setStatus("idle");
  }, [draftKey]);

  /** Access is back (e.g. the note was restored from the trash): autosave works again. */
  const resume = useCallback(() => {
    if (lostRef.current === null) return;
    lostRef.current = null;
    setLost(null);
    setError(null);
    if (dirtyRef.current) setStatus("dirty");
  }, []);

  // Forced logout: hand the unsaved payload to the drafts registry.
  useEffect(
    () => registerDraftProvider(draftKey, () => (dirtyRef.current && canPersist() ? draftData() : null)),
    [draftKey],
  );

  // pagehide (tab closed, reload, bfcache) and leaving the note (unmount).
  useEffect(() => {
    const onPageHide = () => {
      if (!dirtyRef.current) return;
      keepDraft(draftData());
      void flush();
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      clearTimeout(timerRef.current);
      if (!dirtyRef.current) return;
      // leaving while paused: the change is kept as a draft and offered back, never sent blindly
      if (pausedRef.current || lostRef.current !== null) keepDraft(draftData());
      else void flush();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey, flush]);

  useUnsavedChanges(status === "dirty" || status === "saving" || status === "error");

  return { status, savedAt, error, lost, markDirty, flush, discard, resume };
}
