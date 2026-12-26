import React, { useEffect, useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "../../context/TranslationContext";
import IconButton from "./IconButton";
import { getFocusable, trapTab } from "./focus";
import "./Dialog.css";

/**
 * Modal dialog on the native <dialog> element (`showModal()` gives the
 * browser's inert background; a JS trap keeps Tab inside also where
 * showModal is missing, e.g. jsdom).
 *
 * Props: open, onClose, title, description, size ('sm' | 'md' | 'lg'),
 * busy (blocks closing), dirty + onDirtyClose (ask before closing),
 * initialFocusRef, footer, placement ('center' | 'left' | 'right' | 'bottom'
 * → Drawer/Sheet), hideClose.
 *
 * Focus: initialFocusRef → first [data-autofocus] → first focusable.
 * Esc and backdrop click close (except busy/dirty); focus returns to the
 * element that opened the dialog.
 */
export default function Dialog({
  open,
  onClose,
  title,
  description,
  size = "md",
  busy = false,
  dirty = false,
  onDirtyClose,
  initialFocusRef,
  footer,
  placement = "center",
  hideClose = false,
  className = "",
  children,
}) {
  const { t } = useTranslation();
  const ref = useRef(null);
  const returnFocusRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const id = useId().replace(/:/g, "");
  const titleId = `dlg-${id}-title`;
  const descId = description ? `dlg-${id}-desc` : undefined;

  const requestClose = () => {
    if (busy) return;
    if (dirty && onDirtyClose) {
      onDirtyClose();
      return;
    }
    onCloseRef.current?.();
  };

  useLayoutEffect(() => {
    const node = ref.current;
    if (!open || !node) return undefined;
    returnFocusRef.current = document.activeElement;
    if (typeof node.showModal === "function" && !node.open) {
      try {
        node.showModal();
      } catch {
        node.setAttribute("open", "");
      }
    } else if (!node.open) {
      node.setAttribute("open", "");
    }
    const target =
      initialFocusRef?.current ??
      node.querySelector("[data-autofocus]") ??
      getFocusable(node.querySelector(".dialog__body"))[0] ??
      getFocusable(node)[0];
    target?.focus();

    return () => {
      if (typeof node.close === "function" && node.open) {
        try {
          node.close();
        } catch {
          node.removeAttribute("open");
        }
      }
      const back = returnFocusRef.current;
      if (back && typeof back.focus === "function" && document.contains(back)) {
        back.focus();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Prevent body scroll while open.
  useEffect(() => {
    if (!open) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  if (!open) return null;

  const handleKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      requestClose();
      return;
    }
    trapTab(event, ref.current);
  };

  const classes = [
    "dialog",
    `dialog--${size}`,
    `dialog--${placement}`,
    busy ? "dialog--busy" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return createPortal(
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={ref}
      className={classes}
      aria-labelledby={titleId}
      aria-describedby={descId}
      aria-modal="true"
      aria-busy={busy || undefined}
      onKeyDown={handleKeyDown}
      onCancel={(event) => event.preventDefault()}
      onMouseDown={(event) => {
        // A press on the ::backdrop targets the <dialog> element itself.
        if (event.target === ref.current) requestClose();
      }}
    >
      <div className="dialog__panel">
        {/* a div, not <header>: a header outside main/article is a second "banner" landmark next to the page one */}
        <div className="dialog__header">
          <h2 className="dialog__title" id={titleId}>
            {title}
          </h2>
          {!hideClose && (
            <IconButton
              icon="close"
              label={t("common.close", "Close")}
              variant="ghost"
              onClick={requestClose}
              disabled={busy}
              className="dialog__close"
            />
          )}
        </div>
        <div className="dialog__body">
          {description && (
            <p className="dialog__description" id={descId}>
              {description}
            </p>
          )}
          {children}
        </div>
        {footer && <footer className="dialog__footer">{footer}</footer>}
      </div>
    </dialog>,
    document.body,
  );
}

/** Side sheet (navigation, inbox, details) built on Dialog. */
export function Drawer({ side = "right", ...props }) {
  return <Dialog placement={side} {...props} />;
}
