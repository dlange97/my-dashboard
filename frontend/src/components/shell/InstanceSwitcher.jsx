import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import "./shell.css";

const SEARCH_THRESHOLD = 6;

function instanceHost(instance) {
  return instance?.subdomain ? `${instance.subdomain}.mydashboard` : "";
}

/**
 * Instance switcher at the top of the sidebar. One instance → static label.
 * Several → button with a listbox (search from 6 instances, arrows, Enter,
 * Esc, aria-selected on the active instance).
 */
export default function InstanceSwitcher({ instances, currentId, onSelect, collapsed = false }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const buttonRef = useRef(null);
  const listRef = useRef(null);
  const searchRef = useRef(null);
  const rootRef = useRef(null);
  const base = useId().replace(/:/g, "");
  const current = instances.find((instance) => instance.id === currentId) ?? null;
  const name = current?.name ?? t("shell.instance.label", "Instance");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return instances;
    return instances.filter((instance) =>
      `${instance.name} ${instance.subdomain ?? ""}`.toLowerCase().includes(q),
    );
  }, [instances, query]);

  useEffect(() => {
    if (!open) return undefined;
    const index = Math.max(0, filtered.findIndex((i) => i.id === currentId));
    setActive(index);
    (searchRef.current ?? listRef.current)?.focus();
    const onDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (instances.length <= 1) {
    return (
      <div className="instance-switcher instance-switcher--static" title={name}>
        <span className="instance-switcher__name">{name}</span>
        {!collapsed && current && (
          <span className="instance-switcher__host">{instanceHost(current)}</span>
        )}
      </div>
    );
  }

  const close = () => {
    setOpen(false);
    setQuery("");
    buttonRef.current?.focus();
  };

  const choose = (instance) => {
    close();
    if (instance && instance.id !== currentId) onSelect(instance);
  };

  const onKeyDown = (event) => {
    const last = filtered.length - 1;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((i) => Math.min(last, i + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (event.key === "Home" && !searchRef.current) {
      event.preventDefault();
      setActive(0);
    } else if (event.key === "End" && !searchRef.current) {
      event.preventDefault();
      setActive(last);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(filtered[active]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };

  const listboxId = `${base}-listbox`;
  const optionId = (instance) => `${base}-opt-${instance.id}`;
  const activeId = filtered[active] ? optionId(filtered[active]) : undefined;

  return (
    <div className="instance-switcher" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="instance-switcher__button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={`${t("shell.instance.switch", "Switch instance")}: ${name}`}
        title={collapsed ? name : undefined}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span className="instance-switcher__text">
          <span className="instance-switcher__name">{name}</span>
          {!collapsed && <span className="instance-switcher__host">{instanceHost(current)}</span>}
        </span>
        <span aria-hidden="true" className="instance-switcher__chevron">▾</span>
      </button>
      {open && (
        <div className="instance-switcher__popup">
          {instances.length >= SEARCH_THRESHOLD && (
            <input
              ref={searchRef}
              type="search"
              className="input input--sm"
              aria-label={t("shell.instance.search", "Search instances")}
              aria-controls={listboxId}
              aria-activedescendant={activeId}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
            />
          )}
          <ul
            ref={listRef}
            id={listboxId}
            role="listbox"
            tabIndex={searchRef.current ? -1 : 0}
            aria-label={t("shell.instance.label", "Instance")}
            aria-activedescendant={searchRef.current ? undefined : activeId}
            className="instance-switcher__list"
            onKeyDown={onKeyDown}
          >
            {filtered.map((instance, index) => (
              // Options are operated via the listbox keyboard handler.
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events
              <li
                key={instance.id}
                id={optionId(instance)}
                role="option"
                aria-selected={instance.id === currentId}
                className={`instance-switcher__option${index === active ? " is-active" : ""}`}
                onClick={() => choose(instance)}
                onMouseEnter={() => setActive(index)}
              >
                <span className="instance-switcher__name">{instance.name}</span>
                <span className="instance-switcher__host">{instanceHost(instance)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
