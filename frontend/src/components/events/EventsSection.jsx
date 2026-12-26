import React, { useCallback, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import { useShareModal } from "../../hooks/useShareModal";
import { Button, NavTabs, PageHeader, useToast } from "../ui";
import ShareUserModal from "../ui/ShareUserModal";

/**
 * Shared header of the Events section: one <h1>, "Add event" only with
 * events.manage, and URL tabs List / Calendar (the map has its own menu item, F8).
 */
export function EventsSectionHeader({ onAdd, description }) {
  const { hasPermission } = useAuth();
  const { t } = useTranslation();
  const tabs = [
    { to: "/events", label: t("events.tab.list", "List") },
    { to: "/events/calendar", label: t("events.tab.calendar", "Calendar") },
  ];

  return (
    <PageHeader
      title={t("events.title", "Events")}
      description={description}
      actions={
        hasPermission("events.manage") && onAdd ? (
          <Button onClick={onAdd}>{t("events.add", "Add event")}</Button>
        ) : null
      }
    >
      <NavTabs label={t("events.sections", "Events views")} items={tabs} />
    </PageHeader>
  );
}

/** Share-with-user flow for events: returns [dialog, openShare]. */
export function useEventShare(share) {
  const { user } = useAuth();
  const { t } = useTranslation();
  const toast = useToast();
  const modal = useShareModal();
  const [busy, setBusy] = useState(false);
  const { shareTarget, closeShareModal } = modal;

  const confirmShare = useCallback(
    async (selectedUser) => {
      if (!shareTarget?.id || !selectedUser?.id) return;
      setBusy(true);
      try {
        await share(shareTarget, selectedUser.id);
        toast.success(t("events.shared", "Shared with {name}.", { name: [selectedUser.firstName, selectedUser.lastName].filter(Boolean).join(" ") || selectedUser.email || "" }));
        closeShareModal();
      } catch {
        toast.error(t("events.shareError", "Couldn't share the event."));
      } finally {
        setBusy(false);
      }
    },
    [share, shareTarget, closeShareModal, toast, t],
  );

  const dialog = (
    <ShareUserModal
      isOpen={Boolean(shareTarget)}
      title={t("events.shareTitle", "Share event")}
      loading={modal.shareUsersLoading || busy}
      users={modal.shareUsers}
      search={modal.shareSearch}
      onSearchChange={modal.setShareSearch}
      currentUserId={user?.id}
      alreadySharedUserIds={shareTarget?.sharedWithUserIds ?? []}
      onClose={closeShareModal}
      onConfirm={confirmShare}
    />
  );

  return [dialog, modal.openShareModal];
}
