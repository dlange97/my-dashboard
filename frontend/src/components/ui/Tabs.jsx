import React, { useId, useRef } from "react";
import { NavLink } from "react-router-dom";
import "./Tabs.css";

/**
 * Local tabs (role=tablist, automatic activation, arrows/Home/End).
 * tabs: [{ id, label, panel }]; controlled via value/onChange.
 */
export function Tabs({ tabs, value, onChange, label, variant = "line" }) {
  const base = useId().replace(/:/g, "");
  const refs = useRef([]);
  const index = Math.max(0, tabs.findIndex((tab) => tab.id === value));

  const onKeyDown = (event) => {
    const last = tabs.length - 1;
    const map = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: last };
    if (!(event.key in map)) return;
    event.preventDefault();
    const next = (map[event.key] + tabs.length) % tabs.length;
    onChange(tabs[next].id);
    refs.current[next]?.focus();
  };

  return (
    <div className={`tabs tabs--${variant}`}>
      <div
        role="tablist"
        aria-label={label}
        className="tabs__list"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        {tabs.map((tab, i) => (
          <button
            key={tab.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${base}-tab-${tab.id}`}
            aria-selected={i === index}
            aria-controls={`${base}-panel-${tab.id}`}
            tabIndex={i === index ? 0 : -1}
            className="tabs__tab"
            onClick={() => onChange(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {tabs.map((tab, i) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`${base}-panel-${tab.id}`}
          aria-labelledby={`${base}-tab-${tab.id}`}
          hidden={i !== index}
          tabIndex={0}
          className="tabs__panel"
        >
          {i === index ? tab.panel : null}
        </div>
      ))}
    </div>
  );
}

/** URL-bound section tabs: navigation with aria-current, not a tablist. */
export function NavTabs({ items, label }) {
  return (
    <nav aria-label={label} className="tabs tabs--line">
      <ul className="tabs__list">
        {items.map((item) => (
          <li key={item.to}>
            <NavLink to={item.to} end={item.end ?? true} className="tabs__tab">
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Segmented filter: a group of toggle buttons with aria-pressed. */
export function Segmented({ options, value, onChange, label }) {
  return (
    <div role="group" aria-label={label} className="segmented">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className="segmented__item"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
          {option.count !== undefined && <span className="segmented__count"> ({option.count})</span>}
        </button>
      ))}
    </div>
  );
}
