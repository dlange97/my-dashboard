import React, { useRef, useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import Dialog from "../ui/Dialog";
import Button from "../ui/Button";
import { Alert } from "../ui/Feedback";

/** QuotaExceededError (also wrapped by IndexedDB as AbortError with a quota cause). */
export function isQuotaError(error) {
  return error?.name === "QuotaExceededError" || error?.inner?.name === "QuotaExceededError" || /quota/i.test(error?.message ?? "");
}

/**
 * U3 F10: the consent dialog for "this is my device", shared by /device, the "Work offline" card of the
 * checklist index and the toast after installing the app. Initial focus on "Cancel" (a reflex Enter never
 * consents). On failure the dialog stays open with the error and "Try again".
 * @param {{ open: boolean, onEnable: () => Promise<unknown>, onDone?: () => void, onCancel: () => void }} props
 */
export default function TrustedDeviceDialog({ open, onEnable, onDone, onCancel }) {
  const { t } = useTranslation();
  const cancelRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const close = () => {
    if (busy) return;
    setError(null);
    onCancel();
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onEnable();
      setBusy(false);
      onDone?.();
    } catch (caught) {
      setBusy(false);
      setError(caught ?? new Error("failed"));
    }
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title={t("device.enable.title", "Save checklists on this device?")}
      description={t(
        "device.enable.message",
        "You'll be able to open checklists and save changes offline. Anyone using this browser profile can see them until you sign out.",
      )}
      size="sm"
      busy={busy}
      initialFocusRef={cancelRef}
      footer={
        <>
          <Button ref={cancelRef} variant="secondary" onClick={close} disabled={busy}>
            {t("common.cancel", "Cancel")}
          </Button>
          <Button variant="primary" onClick={confirm} loading={busy}>
            {error ? t("device.trusted.retry", "Try again") : t("device.enable.confirm", "Yes, this is my device")}
          </Button>
        </>
      }
    >
      <p className="trusted-dialog__note">
        {t("device.enable.private", "In a private (incognito) window, the data is removed when you close it anyway.")}
      </p>
      {error && (
        <Alert variant="error" live="assertive">
          {error?.name === "StaleTabError"
            ? t("device.trusted.errorStale", "This tab is no longer signed in. Refresh the page and sign in again.")
            : isQuotaError(error)
            ? t("device.trusted.errorQuota", "Not enough storage in this browser. Free up disk space and try again.")
            : t("device.trusted.error", "The setting could not be changed. Try again.")}
        </Alert>
      )}
    </Dialog>
  );
}
