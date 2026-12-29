import React from "react";
import { useTranslation } from "../../../context/TranslationContext";

/**
 * Side panel of the full-page map (bottom sheet on narrow screens). The
 * header with the page title and the toggle always stays visible; the body
 * (actions, filters, "On the map" list) collapses with `hidden`.
 */
export default function MapPanel({ title, titleId, actions, open, onToggle, summary, children }) {
  const { t } = useTranslation();
  const bodyId = "map-panel-body";
  const toggleLabel = open ? t("map.panel.collapse", "Collapse panel") : t("map.panel.expand", "Expand panel");

  return (
    <section className="map-panel" aria-labelledby={titleId}>
      <div className="map-panel__header">
        <div className="map-panel__heading">
          <h1 id={titleId} className="map-panel__title" tabIndex={-1}>
            {title}
          </h1>
          {!open && <p className="map-panel__summary">{summary}</p>}
        </div>
        <button
          type="button"
          className="map-panel__toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={onToggle}
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" className="map-panel__chevron">
            <path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
      <div id={bodyId} className="map-panel__body" hidden={!open}>
        {actions && <div className="map-panel__actions">{actions}</div>}
        {children}
      </div>
    </section>
  );
}
