import React from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "../../context/TranslationContext";
import { EmptyState, Segmented } from "../ui";
import { formatDue } from "../../utils/dueDate";
import { progressOf } from "../../hooks/useShopping";

const FILTERS = ["active", "archived", "all"];

function matches(list, filter) {
  const status = list.status || "active";
  return filter === "all" || status === filter;
}

/** Index of lists: links to /shopping/:id, aria-current on the open one. */
export default function ShoppingListsIndex({ lists, filter, onFilterChange, selectedId, emptyAction }) {
  const { t, locale } = useTranslation();
  const counts = Object.fromEntries(FILTERS.map((f) => [f, lists.filter((list) => matches(list, f)).length]));
  const visible = lists.filter((list) => matches(list, filter));

  return (
    <div className="shopping-index">
      <Segmented
        label={t("shopping.filter.label", "Show lists")}
        value={filter}
        onChange={onFilterChange}
        options={[
          { value: "active", label: t("shopping.filter.active", "Active"), count: counts.active },
          { value: "archived", label: t("shopping.filter.archived", "Archive"), count: counts.archived },
          { value: "all", label: t("shopping.filter.all", "All"), count: counts.all },
        ]}
      />
      {visible.length === 0 ? (
        filter === "archived" ? (
          <EmptyState variant="compact" title={t("shopping.empty.archived", "The archive is empty.")} />
        ) : (
          <EmptyState
            title={t("shopping.empty.title", "No shopping lists")}
            body={t("shopping.empty.body", "Create a list and share it with your household.")}
            action={emptyAction}
          />
        )
      ) : (
        <ul className="shopping-index__list">
          {visible.map((list) => {
            const { bought, total } = progressOf(list);
            const due = formatDue(list.dueDate, t, locale === "en" ? "en-GB" : "pl-PL");
            const current = String(list.id) === String(selectedId);
            return (
              <li key={list.id}>
                <Link
                  to={`/shopping/${list.id}`}
                  className={`shopping-index__item${current ? " is-current" : ""}`}
                  aria-current={current ? "page" : undefined}
                >
                  <span className="shopping-index__name">{list.name}</span>
                  <span className="shopping-index__progress">
                    {t("shopping.progress.short", "{bought}/{total}", { bought, total })}
                  </span>
                  <span className="shopping-index__meta">
                    {due ?? t("shopping.noDue", "no due date")}
                    {list.status === "archived" && ` · ${t("shopping.archived", "Archived")}`}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
