import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import Dialog from "./Dialog";
import Button from "./Button";
import { Input } from "./Input";
import "./share-user-modal.css";

function displayName(user, unknown) {
  const first = String(user?.firstName ?? "").trim();
  const last = String(user?.lastName ?? "").trim();
  if (first || last) {
    return `${first} ${last}`.trim();
  }
  return user?.email ?? unknown;
}

/** Pick a user to share an item with (Dialog md, radio list with search). */
export default function ShareUserModal({
  title,
  isOpen,
  loading = false,
  users = [],
  currentUserId = null,
  alreadySharedUserIds = [],
  search,
  onSearchChange,
  onClose,
  onConfirm,
}) {
  const { t } = useTranslation();
  const [selectedUserId, setSelectedUserId] = useState("");

  useEffect(() => {
    if (!isOpen) {
      setSelectedUserId("");
    }
  }, [isOpen]);

  const selectedUser = useMemo(
    () =>
      users.find((user) => String(user.id) === String(selectedUserId)) ?? null,
    [users, selectedUserId],
  );

  return (
    <Dialog
      open={Boolean(isOpen)}
      onClose={onClose}
      title={title ?? t("common.share", "Share")}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel", "Cancel")}
          </Button>
          <Button
            disabled={!selectedUser}
            onClick={() => selectedUser && onConfirm?.(selectedUser)}
          >
            {t("common.share", "Share")}
          </Button>
        </>
      }
    >
      <Input
        type="search"
        aria-label={t("share.search", "Search users by name or e-mail")}
        placeholder={t("share.search", "Search users by name or e-mail")}
        value={search}
        onChange={(event) => onSearchChange?.(event.target.value)}
      />

      <fieldset className="share-modal-list">
        <legend className="visually-hidden">{t("share.pickUser", "User")}</legend>
        {loading ? (
          <p className="share-modal-empty" role="status">
            {t("share.loading", "Loading users…")}
          </p>
        ) : users.length === 0 ? (
          <p className="share-modal-empty">
            {t("share.empty", "No users to share with.")}
          </p>
        ) : (
          users.map((user) => {
            const isSelf = String(user.id) === String(currentUserId ?? "");
            const isAlreadyShared = alreadySharedUserIds.includes(user.id);
            const disabled = isSelf || isAlreadyShared;

            return (
              <label
                key={user.id}
                className={`share-modal-user-row${disabled ? " is-disabled" : ""}`}
              >
                <input
                  type="radio"
                  name="share-user"
                  disabled={disabled}
                  checked={selectedUserId === user.id}
                  onChange={() => setSelectedUserId(user.id)}
                />
                <span className="share-modal-user-meta">
                  <strong>{displayName(user, t("share.unknownUser", "Unknown user"))}</strong>
                  <small>{user.email}</small>
                </span>
                {isSelf && <span className="share-modal-pill">{t("share.you", "You")}</span>}
                {!isSelf && isAlreadyShared && (
                  <span className="share-modal-pill">{t("share.alreadyShared", "Shared")}</span>
                )}
              </label>
            );
          })
        )}
      </fieldset>
    </Dialog>
  );
}
