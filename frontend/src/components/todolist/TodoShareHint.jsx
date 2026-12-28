import React, { useState } from "react";
import api from "../../api/api";
import { asList } from "../../api/lists";
import { useTranslation } from "../../context/TranslationContext";
import { Button, useConfirm, useToast } from "../ui";

/** People of the task who do not see the attached list yet. Attaching never shares: this is the explicit step. */
export const missingPeople = (todo, sharedWith, me) =>
  [todo.ownerId, ...(todo.sharedWithUserIds ?? [])].filter((id) => id && id !== me && !(sharedWith ?? []).includes(id));

const nameOf = (user) => [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim() || user?.email || "";

/**
 * Sharing gives lasting access and the recipients are chosen by whoever shared the task, so it names them and says
 * what they get before anything is sent. Every recipient is tried; the answer says who got it and who did not.
 *
 * `scope(names)` is the confirmation text, `shareOne(userId)` shares with one person, `directory()` lists the accounts.
 */
export default function TodoShareHint({ people, scope, shareOne, onShared, directory = () => api.getShareableUsers({ page: 1, perPage: 50 }) }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [confirmDialog, confirm] = useConfirm();
  const [busy, setBusy] = useState(false);

  const share = async () => {
    setBusy(true);
    try {
      let users;
      try {
        users = asList(await directory());
      } catch {
        toast.error(t("todo.links.namesError", "Couldn't check who would get access. Nothing was shared."));
        return;
      }
      const recipients = people.map((id) => ({
        id,
        name: nameOf(users.find((user) => String(user.id) === String(id))) || t("todo.links.unknownPerson", "Unknown user"),
      }));
      const names = (list) => list.map((person) => person.name).join(", ");
      const agreed = await confirm({
        title: t("todo.links.confirmTitle", "Share with these people?"),
        message: scope(names(recipients)),
        confirmLabel: t("todo.links.confirmShare", "Share"),
        variant: "primary",
      });
      if (!agreed) return;

      const done = [];
      const failed = [];
      for (const person of recipients) {
        try {
          await shareOne(person.id);
          done.push(person);
        } catch {
          failed.push(person);
        }
      }
      if (done.length) {
        try {
          await onShared?.();
        } catch {
          // the share is stored; the view catches up with the next sync
        }
      }
      if (!failed.length) toast.success(t("todo.links.sharedWith", "Shared with: {names}.", { names: names(done) }));
      else if (done.length) {
        toast.error(t("todo.links.sharedPartly", "Shared with: {done}. Not shared with: {failed}.", { done: names(done), failed: names(failed) }));
      } else toast.error(t("todo.links.sharedNobody", "Not shared with: {names}.", { names: names(failed) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="todo-links__head">
      <p className="todo-links__meta">{t("todo.links.notShared", "Not everyone on this task can see it.")}</p>
      <Button variant="secondary" size="sm" onClick={share} loading={busy}>
        {t("todo.links.shareWithThem", "Share it with them")}
      </Button>
      {confirmDialog}
    </div>
  );
}
