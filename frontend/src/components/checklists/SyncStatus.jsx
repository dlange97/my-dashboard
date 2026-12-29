import React, { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useOptionalChecklists } from "../../checklists/ChecklistsContext";
import { useTranslation } from "../../context/TranslationContext";
import { offlineData } from "../../offline/offlineData";
import { Alert, Button, Dialog } from "../ui";
import { useCalmSummary } from "../../checklists/useCalm";
import { syncSummary } from "./syncSummary";
import { attentionText } from "./attentionText";
import "../../styles/checklists.css";

function useOnline() {
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

/** Text of the sync state (chip label, resource line, aria-label). */
export function useSyncText() {
  const { t, tn } = useTranslation();
  return (summary) => {
    const pending = tn("sync.status.pending", summary.pending, { one: "{n} change waiting", other: "{n} changes waiting" });
    switch (summary.kind) {
      case "limit":
        return t("sync.status.limit", "Offline change limit");
      case "attention":
        return tn("sync.status.attention", summary.attention, { one: "{n} change needs attention", other: "{n} changes need attention" });
      case "offline":
        return summary.pending > 0 ? t("sync.status.offlinePending", "Offline · {pending}", { pending }) : t("sync.status.offline", "Offline");
      case "syncing":
        return t("sync.status.syncing", "Syncing…");
      case "retrying":
        return summary.retryInS ? t("sync.status.retrying", "Not synced · retrying in {s}s", { s: summary.retryInS }) : t("sync.status.retryingSoon", "Not synced · retrying");
      case "paused":
        return t("sync.status.paused", "Sync paused");
      default:
        return t("sync.status.synced", "Synced");
    }
  };
}

/**
 * Global sync chip in the topbar (UX 2.1, U-9). On checklist pages always visible; elsewhere only when there is
 * something to say (offline, waiting, attention). The accessible name carries the full state.
 */
export function SyncStatusChip() {
  const checklists = useOptionalChecklists();
  const { t } = useTranslation();
  const location = useLocation();
  const online = useOnline();
  const text = useSyncText();
  const [open, setOpen] = useState(false);
  const attention = checklists?.attention.length ?? 0;
  const summary = useCalmSummary({ ...syncSummary(checklists?.status, { attention, online }), attention });
  if (!checklists?.enabled) return null;
  const onChecklists = location.pathname.startsWith("/checklists");
  if (!onChecklists && summary.kind === "synced" && !open) return null;
  const label = text(summary);
  const tone = summary.kind === "attention" || summary.kind === "limit" ? "danger" : summary.kind === "offline" || summary.kind === "retrying" || summary.kind === "paused" ? "warning" : "neutral";
  return (
    <>
      <button
        type="button"
        className={`sync-chip sync-chip--${tone}`}
        aria-label={t("sync.status.label", "Sync: {state}", { state: label })}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <span className="sync-chip__icon" aria-hidden="true">
          {summary.kind === "offline" ? "☁" : summary.kind === "syncing" ? "↻" : summary.kind === "synced" ? "✓" : "!"}
        </span>
        <span className="sync-chip__text">{label}</span>
      </button>
      <SyncPanel open={open} onClose={() => setOpen(false)} online={online} />
    </>
  );
}

/** UX 2.1 "Sync panel": state, sync now, waiting per resource, needs attention (with dismiss). */
export function SyncPanel({ open, onClose, online, offline = offlineData() }) {
  const checklists = useOptionalChecklists();
  const { t, tn, locale } = useTranslation();
  const [busy, setBusy] = useState(false);
  if (!checklists) return null;
  const { state, ops, status, attention } = checklists;
  const byRoot = new Map();
  for (const op of ops) byRoot.set(op.rootId ?? op.entityId, (byRoot.get(op.rootId ?? op.entityId) ?? 0) + 1);
  const rootTitle = (id) => state.template.get(id)?.title ?? state.run.get(id)?.title ?? t("checklists.unknown", "Checklist");
  const rootLink = (id) => (state.run.has(id) ? `/checklists/runs/${id}` : `/checklists/${id}`);
  const last = status?.lastSyncAt ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(status.lastSyncAt)) : null;
  const memoryOnly = checklists.scope && !offline.isTrustedDevice(checklists.scope.userId);

  const syncNow = async () => {
    setBusy(true);
    try {
      await checklists.syncNow();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title={t("sync.panel.title", "Sync")} size="sm">
      <div className="sync-panel">
        {!online && <p>{t("sync.panel.offline", "Offline. Changes are saved on this device and sent when you're back online.")}</p>}
        <p className="sync-panel__last">
          {last ? t("sync.panel.last", "Last sync: {when}", { when: last }) : t("sync.panel.never", "Not synced yet on this device.")}
        </p>
        {online && (
          <Button variant="secondary" onClick={syncNow} aria-disabled={busy || undefined}>
            {t("sync.panel.now", "Sync now")}
          </Button>
        )}
        {memoryOnly && (
          <Alert variant="info">
            {t("sync.panel.memoryOnly", "Checklists are kept in this tab only. Closing it removes unsent changes.")}{" "}
            <Link to="/device" onClick={onClose}>
              {t("sync.panel.memoryOnlyLink", "Save on this device")}
            </Link>
          </Alert>
        )}
        <h3 className="sync-panel__heading">{t("sync.panel.pending", "Waiting to be sent ({n})", { n: ops.length })}</h3>
        {byRoot.size === 0 ? (
          <p className="sync-panel__empty">{t("sync.panel.pendingNone", "Nothing waiting.")}</p>
        ) : (
          <ul className="sync-panel__list">
            {[...byRoot.entries()].map(([id, n]) => (
              <li key={id}>
                <Link to={rootLink(id)} onClick={onClose}>
                  {rootTitle(id)}
                </Link>{" "}
                – {tn("sync.panel.changes", n, { one: "{n} change", other: "{n} changes" })}
              </li>
            ))}
          </ul>
        )}
        <h3 className="sync-panel__heading">{t("sync.panel.attention", "Need attention ({n})", { n: attention.length })}</h3>
        {attention.length === 0 ? (
          <p className="sync-panel__empty">{t("sync.panel.attentionNone", "Nothing needs attention.")}</p>
        ) : (
          <ul className="sync-panel__list">
            {attention.map((entry) => (
              <li key={entry.id} className="sync-panel__attention">
                <span>{attentionText(entry, { t, state })}</span>
                <Button variant="ghost" size="sm" onClick={() => checklists.dismissAttention(entry.id)}>
                  {t("sync.panel.dismiss", "Dismiss")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
