import React from "react";
import { Link } from "react-router-dom";
import { asList } from "../../api/lists";
import { useShoppingListsQuery } from "../../api/queries";
import { ShoppingIcon } from "../icons/FeatureIcons";
import { useTranslation } from "../../context/TranslationContext";
import { EmptyState } from "../ui";
import DashboardTile from "./DashboardTile";

const SHOWN = 4;

function isBought(product) {
  return Boolean(product?.bought ?? product?.isBought ?? product?.checked ?? product?.done);
}

export default function ShoppingSummary({ frame }) {
  const { t } = useTranslation();
  const query = useShoppingListsQuery();
  const lists = asList(query.data).filter((list) => list.status !== "archived");

  return (
    <DashboardTile
      frame={{ ...frame, errorTitle: t("dashboard.tile.shopping.error", "Couldn't load shopping lists.") }}
      title={t("shopping.title", "Shopping Lists")}
      icon={<ShoppingIcon size={18} />}
      count={query.data === undefined ? undefined : lists.length}
      link={{ to: "/shopping", label: t("dashboard.tile.shopping.all", "All lists") }}
      query={query}
      isEmpty={() => lists.length === 0}
      empty={
        <EmptyState
          variant="compact"
          as="h3"
          title={t("shopping.empty", "No shopping lists yet.")}
        />
      }
    >
      {() => (
        <ul className="dash-list">
          {lists.slice(0, SHOWN).map((list) => {
            const products = Array.isArray(list.products) ? list.products : [];
            const bought = products.filter(isBought).length;
            return (
              <li key={list.id} className="dash-list__item">
                <Link to={`/shopping/${list.id}`} className="dash-list__link">
                  {list.name}
                </Link>
                <span className="dash-list__meta">
                  {products.length > 0 && (
                    <progress
                      className="dash-progress"
                      max={products.length}
                      value={bought}
                      aria-label={t("dashboard.tile.shopping.progress", "{name}: bought", { name: list.name })}
                    />
                  )}
                  {t("dashboard.tile.shopping.count", "{bought}/{total}", {
                    bought,
                    total: products.length,
                  })}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </DashboardTile>
  );
}
