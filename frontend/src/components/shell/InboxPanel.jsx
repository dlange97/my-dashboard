import React, { useEffect, useRef, useState } from "react";
import { useInbox } from "../../context/InboxContext";
import { useTranslation } from "../../context/TranslationContext";
import { Drawer } from "../ui/Dialog";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import IconButton from "../ui/IconButton";
import { Badge } from "../ui/Display";
import { ListSkeleton } from "../ui/Display";
import { EmptyState } from "../ui/Feedback";

const ANNOUNCE_INTERVAL_MS = 30000;
export const INBOX_PANEL_ID = "inbox-panel";

/** Inbox button for the topbar: count is part of the accessible name. */
export function InboxButton({ open, onToggle }) {
  const { t } = useTranslation();
  const { unreadCount } = useInbox();
  const label =
    unreadCount > 0
      ? t("shell.inbox.button", "Notifications, {count} unread", { count: unreadCount })
      : t("shell.inbox.buttonNone", "Notifications");
  return (
    <span className="inbox-button">
      <IconButton
        icon="bell"
        label={label}
        size="md"
        variant="ghost"
        aria-expanded={open}
        aria-controls={INBOX_PANEL_ID}
        aria-haspopup="dialog"
        onClick={onToggle}
      />
      {unreadCount > 0 && <Badge count={unreadCount} className="inbox-button__badge" />}
    </span>
  );
}

/**
 * Announces new notifications politely, at most once per 30 s.
 * Lives outside the panel so it works while the panel is closed.
 */
export function InboxAnnouncer() {
  const { t } = useTranslation();
  const { unreadCount, topItems } = useInbox();
  const [message, setMessage] = useState("");
  const previous = useRef(unreadCount);
  const lastAt = useRef(0);

  useEffect(() => {
    if (unreadCount > previous.current && Date.now() - lastAt.current >= ANNOUNCE_INTERVAL_MS) {
      lastAt.current = Date.now();
      setMessage(
        t("shell.inbox.new", "New notification: {title}", { title: topItems[0]?.title ?? "" }),
      );
    }
    previous.current = unreadCount;
  }, [unreadCount, topItems, t]);

  return (
    <div role="status" aria-live="polite" className="visually-hidden">
      {message}
    </div>
  );
}

/** Notifications panel (right drawer / full-screen sheet on mobile). */
export default function InboxPanel({ open, onClose }) {
  const { t, locale } = useTranslation();
  const { topItems, unreadCount, loading, error, markRead, clearAll } = useInbox();
  const [confirmClear, setConfirmClear] = useState(false);
  const formatter = new Intl.DateTimeFormat(locale === "pl" ? "pl-PL" : "en-GB", {
    dateStyle: "short",
    timeStyle: "short",
  });

  const markAll = () => {
    topItems.filter((item) => !item.isRead).forEach((item) => markRead(item));
  };

  return (
    <>
      <Drawer
        side="right"
        open={open && !confirmClear}
        onClose={onClose}
        title={t("shell.inbox.title", "Notifications")}
        className="inbox-panel"
        footer={
          topItems.length > 0 ? (
            <>
              {unreadCount > 0 && (
                <Button variant="ghost" size="sm" onClick={markAll}>
                  {t("shell.inbox.markAll", "Mark all as read")}
                </Button>
              )}
              <Button variant="danger-ghost" size="sm" onClick={() => setConfirmClear(true)}>
                {t("shell.inbox.clearAll", "Clear all")}
              </Button>
            </>
          ) : null
        }
      >
        <div id={INBOX_PANEL_ID}>
          {loading ? (
            <ListSkeleton rows={3} />
          ) : error ? (
            <p className="inbox-panel__error">{error}</p>
          ) : topItems.length === 0 ? (
            <EmptyState variant="compact" as="h3" title={t("shell.inbox.empty", "Nothing new.")} />
          ) : (
            <ul className="inbox-panel__list">
              {topItems.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`inbox-panel__item${item.isRead ? "" : " is-unread"}`}
                    onClick={() => markRead(item)}
                    aria-describedby={`inbox-time-${item.id}`}
                  >
                    <span className="inbox-panel__title">
                      {!item.isRead && <span className="visually-hidden">{t("shell.inbox.unread", "Unread")}: </span>}
                      {item.title}
                    </span>
                    <span className="inbox-panel__body">{item.body}</span>
                    <span className="inbox-panel__time" id={`inbox-time-${item.id}`}>
                      {item.createdAt ? formatter.format(new Date(item.createdAt)) : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Drawer>
      <ConfirmDialog
        open={confirmClear}
        title={t("shell.inbox.clearAll.title", "Clear all notifications?")}
        message={t("shell.inbox.clearAll.body", "Notifications will be permanently removed.")}
        confirmLabel={t("shell.inbox.clearAll", "Clear all")}
        onCancel={() => setConfirmClear(false)}
        onConfirm={async () => {
          await clearAll();
          setConfirmClear(false);
        }}
      />
    </>
  );
}
