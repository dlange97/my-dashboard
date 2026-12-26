import React, { useCallback, useRef, useState } from "react";
import ConfirmDialog from "./ConfirmDialog";

/**
 * Promise-based replacement for window.confirm():
 *
 *   const [confirmDialog, confirm] = useConfirm();
 *   if (!(await confirm({ title, message, confirmLabel }))) return;
 *   …
 *   return <>{confirmDialog}…</>;
 */
export function useConfirm() {
  const [options, setOptions] = useState(null);
  const resolverRef = useRef(null);

  const confirm = useCallback(
    (opts) =>
      new Promise((resolve) => {
        resolverRef.current?.(false);
        resolverRef.current = resolve;
        setOptions(opts);
      }),
    [],
  );

  const settle = (value) => {
    resolverRef.current?.(value);
    resolverRef.current = null;
    setOptions(null);
  };

  const element = (
    <ConfirmDialog
      open={Boolean(options)}
      title={options?.title}
      message={options?.message}
      confirmLabel={options?.confirmLabel}
      cancelLabel={options?.cancelLabel}
      variant={options?.variant ?? "danger"}
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
    />
  );

  return [element, confirm];
}
