import React, { useEffect, useId, useRef, useState } from "react";
import "./Menu.css";

/**
 * Menu button + menu (actions, or radio groups for language/theme).
 * Roving focus, ArrowUp/Down, Home/End, Esc (focus back to the trigger),
 * closes after selection.
 *
 * items: [{ id, label, onSelect, danger, disabled }
 *        | { type: "separator" }
 *        | { type: "label", label }
 *        | { type: "radio", id, label, checked, onSelect }]
 * trigger: render prop ({ ref, props }) => element, or `label` + `triggerContent`.
 */
export default function Menu({ items, label, trigger, triggerContent, align = "end", className = "" }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const triggerRef = useRef(null);
  const itemRefs = useRef([]);
  const rootRef = useRef(null);
  const menuId = `menu-${useId().replace(/:/g, "")}`;
  const actionable = items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item.type !== "separator" && item.type !== "label" && !item.disabled);

  const focusAt = (pos) => {
    const n = actionable.length;
    if (n === 0) return;
    const next = ((pos % n) + n) % n;
    setActive(next);
    itemRefs.current[actionable[next].index]?.focus();
  };

  useEffect(() => {
    if (open) focusAt(active);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const close = (restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  const openWith = (pos) => {
    setActive(pos);
    setOpen(true);
  };

  const onTriggerKeyDown = (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      openWith(0);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      openWith(Math.max(0, actionable.length - 1));
    }
  };

  const onMenuKeyDown = (event) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        focusAt(active + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        focusAt(active - 1);
        break;
      case "Home":
        event.preventDefault();
        focusAt(0);
        break;
      case "End":
        event.preventDefault();
        focusAt(actionable.length - 1);
        break;
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        close();
        break;
      case "Tab":
        setOpen(false);
        break;
      default:
    }
  };

  const triggerProps = {
    "aria-haspopup": "menu",
    "aria-expanded": open,
    "aria-controls": open ? menuId : undefined,
    onClick: () => (open ? close(false) : openWith(0)),
    onKeyDown: onTriggerKeyDown,
  };

  return (
    <div className={`menu ${className}`.trim()} ref={rootRef}>
      {trigger ? (
        trigger({ ref: triggerRef, props: triggerProps })
      ) : (
        <button
          ref={triggerRef}
          type="button"
          className="menu__trigger"
          aria-label={label}
          {...triggerProps}
        >
          {triggerContent ?? label}
        </button>
      )}
      {open && (
        <div
          id={menuId}
          role="menu"
          tabIndex={-1}
          aria-label={label}
          className={`menu__list menu__list--${align}`}
          onKeyDown={onMenuKeyDown}
        >
          {items.map((item, index) => {
            if (item.type === "separator") {
              return <div key={`sep-${index}`} role="separator" className="menu__separator" />;
            }
            if (item.type === "label") {
              return (
                <div key={`label-${index}`} className="menu__label" role="presentation">
                  {item.label}
                </div>
              );
            }
            const pos = actionable.findIndex((a) => a.index === index);
            const isRadio = item.type === "radio";
            return (
              <button
                key={item.id ?? index}
                ref={(el) => {
                  itemRefs.current[index] = el;
                }}
                type="button"
                role={isRadio ? "menuitemradio" : "menuitem"}
                aria-checked={isRadio ? Boolean(item.checked) : undefined}
                tabIndex={pos === active ? 0 : -1}
                disabled={item.disabled}
                className={`menu__item${item.danger ? " menu__item--danger" : ""}`}
                onClick={() => {
                  close(!item.keepFocus);
                  item.onSelect?.();
                }}
              >
                {isRadio && (
                  <span className="menu__check" aria-hidden="true">
                    {item.checked ? "●" : ""}
                  </span>
                )}
                {item.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
