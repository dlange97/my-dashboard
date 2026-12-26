import React, { useRef, useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import Dialog from "../ui/Dialog";
import Button from "../ui/Button";
import { Alert } from "../ui/Feedback";

/**
 * U3 2.1 / F4: turning "this is my device" off while changes are unsent. Online (and a sync layer present):
 * [Cancel] [Turn off and discard changes] [Send and turn off (primary, focus)]. Offline: [Cancel (focus)]
 * [Turn off and discard changes]. Progress "Sending… 3 of 5" in a status region; a partial failure offers
 * "Try again" and "discard". Same pattern as the sign-out dialog of U2 2.5.
 * @param {{ open: boolean, pending: number, online: boolean, canSend: boolean,
 *   onDiscard: () => Promise<unknown>, onSend: (onProgress: (p: {sent: number, total: number}) => void) => Promise<{ failed: number, disabled: boolean }>,
 *   onDone: () => void, onCancel: () => void }} props
 */
export default function DisableTrustedDialog({ open, pending, online, canSend, onDiscard, onSend, onDone, onCancel }) {
  const { t, tn } = useTranslation();
  const cancelRef = useRef(null);
  const sendRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [failed, setFailed] = useState(0);
  const [error, setError] = useState(false);
  const sendable = online && canSend;

  const reset = () => {
    setProgress(null);
    setFailed(0);
    setError(false);
  };

  const close = () => {
    if (busy) return;
    reset();
    onCancel();
  };

  const act = async (fn) => {
    setBusy(true);
    setError(false);
    try {
      const done = await fn();
      setBusy(false);
      if (done) {
        reset();
        onDone();
      }
    } catch {
      setBusy(false);
      setError(true);
    }
  };

  const discard = () =>
    act(async () => {
      await onDiscard();
      return true;
    });

  const send = () =>
    act(async () => {
      setFailed(0);
      const result = await onSend((next) => setProgress(next));
      if (!result.disabled) setFailed(result.failed);
      return result.disabled;
    });

  return (
    <Dialog
      open={open}
      onClose={close}
      title={tn("device.disable.title", pending, { one: "You have {n} unsent change", other: "You have {n} unsent changes" })}
      description={
        sendable
          ? t(
              "device.disable.bodyOnline",
              "If you turn this off now, the changes will be lost. Checklists saved in this browser are removed at once. Nothing changes on the server.",
            )
          : t(
              "device.disable.bodyOffline",
              "Connect to the internet to send them. If you turn this off now, the changes will be lost. Checklists saved in this browser are removed at once.",
            )
      }
      size="sm"
      busy={busy}
      initialFocusRef={sendable ? sendRef : cancelRef}
      footer={
        <>
          <Button ref={cancelRef} variant="secondary" onClick={close} disabled={busy}>
            {t("common.cancel", "Cancel")}
          </Button>
          <Button variant="danger" onClick={discard} disabled={busy}>
            {t("device.disable.discard", "Turn off and discard changes")}
          </Button>
          {sendable && (
            <Button ref={sendRef} variant="primary" onClick={send} loading={busy && progress !== null}>
              {failed > 0 ? t("device.trusted.retry", "Try again") : t("device.disable.syncAndDisable", "Send and turn off")}
            </Button>
          )}
        </>
      }
    >
      <div role="status" className="trusted-dialog__status">
        {busy && progress && t("device.disable.sending", "Sending… {done} of {total}", { done: progress.sent, total: progress.total })}
      </div>
      {failed > 0 && !busy && (
        <Alert variant="error" live="assertive">
          {tn("device.disable.sendFailed", failed, { one: "Couldn't send {n} change.", other: "Couldn't send {n} changes." })}
        </Alert>
      )}
      {error && (
        <Alert variant="error" live="assertive">
          {t("device.trusted.error", "The setting could not be changed. Try again.")}
        </Alert>
      )}
    </Dialog>
  );
}
