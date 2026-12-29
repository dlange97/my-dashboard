import React from "react";
import ConfirmDialog from "./ConfirmDialog";

/**
 * @deprecated Compatibility wrapper — use <ConfirmDialog open … />.
 * Rendered only while it should be visible (always open).
 */
export default function ConfirmModal({
  title = "Are you sure?",
  message = "This action cannot be undone.",
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  variant = "danger",
  onConfirm,
  onCancel,
}) {
  return (
    <ConfirmDialog
      open
      title={title}
      message={message}
      confirmLabel={confirmLabel}
      cancelLabel={cancelLabel}
      variant={variant}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
