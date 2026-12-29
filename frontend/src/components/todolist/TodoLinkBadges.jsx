import React from "react";
import { useShoppingListsQuery } from "../../api/queries";
import { useChecklistsPolling, useOptionalChecklists } from "../../checklists/ChecklistsContext";
import { progress, runItemsOf } from "../../checklists/model";
import { countsOf, useRunsInProgressQuery } from "../../checklists/useRunsInProgress";
import { useTranslation } from "../../context/TranslationContext";
import { progressOf } from "../../hooks/useShopping";
import { asList } from "../../api/lists";
import { VisuallyHidden } from "../ui";

/** Quiet markers next to the title; part of the button that opens the task, so nothing extra to press. */
export default function TodoLinkBadges({ todo }) {
  const { t } = useTranslation();
  return (
    <>
      {todo.hasShoppingList && (
        <span className="todo-row__badge">
          <span aria-hidden="true">🛒 </span>
          <VisuallyHidden>{t("todo.links.shopping", "Shopping list")} </VisuallyHidden>
          {todo.shoppingListId != null && <ShoppingCount id={todo.shoppingListId} />}
        </span>
      )}
      {todo.hasChecklistRun && (
        <span className="todo-row__badge">
          <span aria-hidden="true">☑ </span>
          <VisuallyHidden>{t("todo.links.checklist", "Checklist")} </VisuallyHidden>
          {todo.checklistRunId && <RunCount id={todo.checklistRunId} />}
        </span>
      )}
    </>
  );
}

function ShoppingCount({ id }) {
  const query = useShoppingListsQuery();
  const list = asList(query.data).find((entry) => String(entry.id) === String(id));
  if (!list) return null;
  const { bought, total } = progressOf(list);
  return `${bought}/${total}`;
}

/** From the local copy when there is one (kept fresh by the cheap incremental sync), otherwise over REST. */
function RunCount({ id }) {
  const checklists = useOptionalChecklists();
  const local = Boolean(checklists?.downloaded);
  useChecklistsPolling(local);
  const query = useRunsInProgressQuery(Boolean(checklists?.ready && !local));
  if (checklists?.state.run.has(id)) {
    const { done, total } = progress(runItemsOf(checklists.state, id));
    return `${done}/${total}`;
  }
  const run = local ? null : query.data?.items?.find((entry) => entry.id === id);
  if (!run) return null;
  const { done, total } = countsOf(run);
  return `${done}/${total}`;
}
