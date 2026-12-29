import React, { useRef, useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import Dialog from "./Dialog";
import Button from "./Button";

/**
 * Confirmation dialog replacing window.confirm(). The action button names
 * the effect ("Delete list", not "OK"). For destructive actions the initial
 * focus is on the safe "Cancel" button. `onConfirm` may return a promise:
 * the dialog stays open and busy until it settles.
 */
export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  variant = "danger",
  onConfirm,
  onCancel,
  children,
}) {
  const { t } = useTranslation();
  const cancelRef = useRef(null);
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    const result = onConfirm?.();
    if (result && typeof result.then === "function") {
      setBusy(true);
      try {
        await result;
      } finally {
        setBusy(false);
      }
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      description={message}
      size="sm"
      busy={busy}
      initialFocusRef={variant === "danger" ? cancelRef : undefined}
      footer={
        <>
          <Button ref={cancelRef} variant="secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel ?? t("common.cancel", "Cancel")}
          </Button>
          <Button
            variant={variant === "danger" ? "danger" : "primary"}
            onClick={handleConfirm}
            loading={busy}
          >
            {confirmLabel ?? t("common.delete", "Delete")}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}
