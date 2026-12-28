import React from "react";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import { Button } from "../ui";

/** Something is attached that this user cannot see; only the task owner may remove it. */
export default function TodoLinkUnavailable({ todo, canManage, text, detachLabel, onDetach }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  return (
    <div className="todo-links__head">
      <p className="todo-links__meta">{text}</p>
      {canManage && todo.ownerId === user?.id && (
        <Button variant="ghost" size="sm" onClick={onDetach} aria-label={detachLabel}>
          {t("todo.links.detach", "Detach")}
        </Button>
      )}
    </div>
  );
}
