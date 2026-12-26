import React, { useEffect, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useOptionalChecklists } from "../../checklists/ChecklistsContext";
import { useTranslation } from "../../context/TranslationContext";
import { Alert, Button, Dialog, useToast } from "../ui";

/**
 * UX 2.4: access to a template was revoked (or it was purged). With unsent changes a dialog lists the texts the
 * user added, so the work is not lost; without them a toast is enough. On a page of that template: back to the
 * index after closing.
 */
export function AccessLostDialog() {
  const checklists = useOptionalChecklists();
  const { t, tn } = useTranslation();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const okRef = useRef(null);
  const lost = checklists?.accessLost ?? null;
  const quiet = lost && lost.unsaved === 0;

  useEffect(() => {
    if (!quiet) return;
    toast.info(t("checklists.accessLost.toast", "You no longer have access to \"{name}\".", { name: lost.name }));
    checklists.closeAccessLost();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quiet]);

  if (!lost || quiet) return null;
  const close = () => {
    checklists.closeAccessLost();
    if (location.pathname.includes(lost.templateId)) navigate("/checklists");
  };
  const copy = () => navigator.clipboard?.writeText(lost.texts.join("\n")).catch(() => {});
  return (
    <Dialog
      open
      onClose={close}
      size="sm"
      initialFocusRef={okRef}
      title={t("checklists.accessLost.title", "You no longer have access to \"{name}\"", { name: lost.name })}
      footer={
        <>
          {lost.texts.length > 0 && (
            <Button variant="secondary" onClick={copy}>
              {t("checklists.accessLost.copy", "Copy texts")}
            </Button>
          )}
          <Button ref={okRef} onClick={close}>
            {t("common.ok", "OK")}
          </Button>
        </>
      }
    >
      <p>{t("checklists.accessLost.body", "The owner stopped sharing this checklist or deleted it. We removed its data from this device.")}</p>
      <p>{tn("checklists.accessLost.unsaved", lost.unsaved, { one: "{n} change wasn't saved.", other: "{n} changes weren't saved." })}</p>
      {lost.texts.length > 0 && (
        <>
          <p>{t("checklists.accessLost.yourItems", "Items you added:")}</p>
          <ul>
            {lost.texts.map((text, i) => (
              <li key={i}>{text}</li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}

/**
 * UX 2.5 + O-6: sign-out with unsent changes. Online: "Sync and sign out" (default focus) with progress, or
 * discard. Offline: focus on Cancel (the only other action destroys data).
 */
export function SignOutDialog({ open, pending, online, onCancel, onSignOut }) {
  const checklists = useOptionalChecklists();
  const { t, tn } = useTranslation();
  const [progress, setProgress] = useState(null);
  const [failed, setFailed] = useState(0);
  const primaryRef = useRef(null);
  const cancelRef = useRef(null);

  useEffect(() => {
    if (!open) {
      setProgress(null);
      setFailed(0);
    }
  }, [open]);

  const sending = progress !== null && failed === 0;
  const syncAndSignOut = async () => {
    if (sending || !checklists) return;
    setFailed(0);
    setProgress({ sent: 0, total: pending });
    const result = await checklists.flush((p) => setProgress(p)).catch(() => ({ failed: pending, sent: 0, total: pending }));
    if (result.failed > 0) {
      setFailed(result.failed);
      return;
    }
    onSignOut();
  };

  return (
    <Dialog
      open={open}
      onClose={sending ? () => {} : onCancel}
      size="sm"
      busy={sending}
      initialFocusRef={online && checklists ? primaryRef : cancelRef}
      title={tn("sync.logout.title", pending, { one: "You have {n} unsynced change", other: "You have {n} unsynced changes" })}
      footer={
        <>
          <Button ref={cancelRef} variant="secondary" onClick={onCancel} aria-disabled={sending || undefined}>
            {t("common.cancel", "Cancel")}
          </Button>
          <Button variant="danger" onClick={() => !sending && onSignOut()} aria-disabled={sending || undefined}>
            {t("sync.logout.discard", "Sign out and discard changes")}
          </Button>
          {online && checklists && (
            <Button ref={primaryRef} onClick={syncAndSignOut} aria-disabled={sending || undefined}>
              {failed > 0 ? t("common.retry", "Try again") : t("sync.logout.syncAndSignOut", "Sync and sign out")}
            </Button>
          )}
        </>
      }
    >
      <p>
        {online
          ? t("sync.logout.bodyOnline", "If you sign out now, changes from this device will be lost.")
          : t("sync.logout.bodyOffline", "Connect to save them. If you sign out now, changes from this device will be lost.")}
      </p>
      <p role="status" className="checklists-status">
        {sending ? t("sync.logout.sending", "Sending… {done} of {total}", { done: progress.sent, total: progress.total }) : ""}
      </p>
      {failed > 0 && (
        <Alert variant="danger" live="assertive">
          {t("sync.logout.failed", "Couldn't send {n} changes.", { n: failed })}
        </Alert>
      )}
    </Dialog>
  );
}
