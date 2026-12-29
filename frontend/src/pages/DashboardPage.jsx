import "../styles/dashboard.css";
import React, { useMemo, useRef, useState } from "react";
import TodoSummary from "../components/dashboard/TodoSummary";
import ShoppingSummary from "../components/dashboard/ShoppingSummary";
import CalendarSummary from "../components/dashboard/CalendarSummary";
import EventsSummary from "../components/events/EventsSummary";
import NotesSummary from "../components/dashboard/NotesSummary";
import ChecklistsSummary from "../components/checklists/ChecklistsSummary";
import TileControls from "../components/dashboard/TileControls";
import { Button, EmptyState, PageHeader, useToast } from "../components/ui";
import { useMyInstancesQuery } from "../api/queries";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import { defaultLayout, useDashboardLayout } from "../hooks/useDashboardLayout";

const TILES = [
  { id: "todos", permission: "todos.view", defaultSize: "S", titleKey: ["todo.title", "To-Do List"], Component: TodoSummary },
  { id: "shopping", permission: "shopping.view", defaultSize: "S", titleKey: ["shopping.title", "Shopping Lists"], Component: ShoppingSummary },
  { id: "checklists", permission: "checklists.view", defaultSize: "S", titleKey: ["dashboard.tile.checklists.title", "Checklists in progress"], Component: ChecklistsSummary },
  { id: "notes", permission: "notes.view", defaultSize: "S", titleKey: ["notes.title", "Notes"], Component: NotesSummary },
  { id: "events", permission: "events.view", defaultSize: "M", titleKey: ["dashboard.tile.events.title", "Upcoming events"], Component: EventsSummary },
  { id: "calendar", permission: "events.view", defaultSize: "M", titleKey: ["dashboard.calendarTitle", "Calendar"], Component: CalendarSummary },
];

function greetingKey(hour) {
  if (hour < 12) return ["dashboard.greeting.morning", "Good morning, {name}"];
  if (hour < 18) return ["dashboard.greeting.afternoon", "Good afternoon, {name}"];
  return ["dashboard.greeting.evening", "Good evening, {name}"];
}

export default function DashboardPage() {
  const { user, hasPermission, takeFreshProfile } = useAuth();
  const { t, locale } = useTranslation();
  const toast = useToast();
  const [customizing, setCustomizing] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [dragged, setDragged] = useState(null);
  const gridRef = useRef(null);
  const { layout, move, moveTo, setSize, setHidden, replace } = useDashboardLayout(user, TILES, takeFreshProfile);
  const instances = useMyInstancesQuery();
  const instanceName = (Array.isArray(instances.data) ? instances.data : []).find(
    (instance) => instance.id === user?.instanceId,
  )?.name;

  const allowed = useMemo(() => TILES.filter((tile) => hasPermission(tile.permission)), [hasPermission]);
  const ordered = layout.order
    .map((id) => allowed.find((tile) => tile.id === id))
    .filter(Boolean);
  const visible = ordered.filter((tile) => !layout.hidden.includes(tile.id));
  const hiddenTiles = ordered.filter((tile) => layout.hidden.includes(tile.id));
  const visibleIds = visible.map((tile) => tile.id);
  const tileTitle = (tile) => t(...tile.titleKey);

  const name = user?.firstName ?? user?.email?.split("@")[0] ?? "";
  const [gKey, gFallback] = greetingKey(new Date().getHours());
  const today = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "pl-PL", {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date());

  const focusControl = (id, which) => {
    // After a move React re-orders DOM nodes; keep focus on the moved tile.
    requestAnimationFrame(() => {
      const root = gridRef.current;
      if (!root) return;
      const target =
        root.querySelector(`[data-tile-control="${id}-${which}"]:not(:disabled)`) ??
        root.querySelector(`[data-tile-control="${id}-${which === "up" ? "down" : "up"}"]:not(:disabled)`);
      target?.focus();
    });
  };

  const handleMove = (tile, delta) => {
    const from = visibleIds.indexOf(tile.id);
    const to = Math.max(0, Math.min(visibleIds.length - 1, from + delta));
    if (to === from) return;
    move(tile.id, delta, visibleIds);
    setAnnouncement(
      t("dashboard.tile.position", "{tile}: position {position} of {total}", {
        tile: tileTitle(tile),
        position: to + 1,
        total: visibleIds.length,
      }),
    );
    focusControl(tile.id, delta < 0 ? "up" : "down");
  };

  const handleHide = (tile, hide) => {
    setHidden(tile.id, hide);
    setAnnouncement(
      hide
        ? t("dashboard.tile.hidden", "{tile} hidden.", { tile: tileTitle(tile) })
        : t("dashboard.tile.shown", "{tile} shown.", { tile: tileTitle(tile) }),
    );
  };

  const handleReset = () => {
    const previous = layout;
    replace({ ...defaultLayout(TILES), hidden: [] });
    toast.show({
      message: t("dashboard.reset.toast", "Default layout restored."),
      action: { label: t("common.undo", "Undo"), onClick: () => replace(previous) },
    });
  };

  const frameFor = (tile, index) => {
    if (!customizing) return {};
    return {
      dragHandle: (
        <span className="dash-tile__drag" aria-hidden="true" title={t("dashboard.reorderHint", "Drag to reorder")}>
          ⠿
        </span>
      ),
      controls: (
        <TileControls
          title={tileTitle(tile)}
          id={tile.id}
          size={layout.sizes[tile.id]}
          isFirst={index === 0}
          isLast={index === visible.length - 1}
          onMove={(delta) => handleMove(tile, delta)}
          onSize={(size) => setSize(tile.id, size)}
          onHide={() => handleHide(tile, true)}
        />
      ),
    };
  };

  return (
    <div className="dashboard-page">
      <PageHeader
        title={t(gKey, gFallback, { name })}
        description={[today, instanceName].filter(Boolean).join(" · ")}
        actions={
          allowed.length > 0 &&
          !customizing && (
            <Button variant="secondary" iconStart="✎" onClick={() => setCustomizing(true)}>
              {t("dashboard.customize", "Customize layout")}
            </Button>
          )
        }
      />

      {customizing && (
        <div className="dash-customize-bar" role="region" aria-label={t("dashboard.customize", "Customize layout")}>
          <p className="dash-customize-bar__hint">
            {t("dashboard.customize.hint", "Drag a tile or use the buttons.")}
          </p>
          <div className="dash-customize-bar__actions">
            <Button variant="ghost" onClick={handleReset}>
              {t("dashboard.customize.reset", "Restore default")}
            </Button>
            <Button onClick={() => setCustomizing(false)}>{t("dashboard.customize.done", "Done")}</Button>
          </div>
          {hiddenTiles.length > 0 && (
            <ul className="dash-hidden-tiles" aria-label={t("dashboard.hiddenTiles", "Hidden tiles")}>
              {hiddenTiles.map((tile) => (
                <li key={tile.id}>
                  <Button size="sm" variant="secondary" iconStart="+" onClick={() => handleHide(tile, false)}>
                    {t("dashboard.tile.show", "Show {tile}", { tile: tileTitle(tile) })}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <p className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </p>

      {allowed.length === 0 ? (
        <EmptyState variant="no-access" />
      ) : (
        <div className={`dash-grid${customizing ? " is-customizing" : ""}`} ref={gridRef}>
          {visible.map((tile, index) => {
            const { Component } = tile;
            return (
              <div
                key={tile.id}
                data-testid={`dashboard-tile-${tile.id}`}
                className={`dash-grid__cell dash-grid__cell--${layout.sizes[tile.id]}${
                  dragged === tile.id ? " is-dragging" : ""
                }`}
                draggable={customizing}
                onDragStart={customizing ? () => setDragged(tile.id) : undefined}
                onDragEnd={() => setDragged(null)}
                onDragOver={customizing ? (e) => e.preventDefault() : undefined}
                onDrop={
                  customizing
                    ? (e) => {
                        e.preventDefault();
                        moveTo(dragged, tile.id);
                        setDragged(null);
                      }
                    : undefined
                }
              >
                <Component frame={frameFor(tile, index)} />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
