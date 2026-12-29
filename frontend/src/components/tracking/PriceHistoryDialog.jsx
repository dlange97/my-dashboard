import React from "react";
import { useQuery } from "@tanstack/react-query";
import api from "../../api/api";
import { queryKeys } from "../../api/queryClient";
import { useTranslation } from "../../context/TranslationContext";
import { Dialog, ListSkeleton, QueryBoundary } from "../ui";
import { formatPrice, formatWhen } from "../../utils/tracking";

export default function PriceHistoryDialog({ item, instanceId, onClose }) {
  const { t, locale } = useTranslation();
  const trackable = item.priceTrackable !== false;
  const prices = useQuery({
    queryKey: queryKeys.trackingPrices(instanceId, item.id, item.priceChangedAt),
    queryFn: () => api.getTrackingPrices(item.id, instanceId),
    enabled: trackable,
  });
  const line = (price, currency, when) => <><strong>{formatPrice(locale, price, currency)}</strong> <span className="tracking-card__meta">{when}</span></>;

  return (
    <Dialog open onClose={onClose} title={t("tracking.price.history", "Price history")} description={item.title}>
      {!trackable ? (
        <p>{t("tracking.price.untrackable", "Price changes cannot be tracked for this source.")}</p>
      ) : (
        <QueryBoundary query={prices} loading={<ListSkeleton rows={2} />}>
          {({ items }) => (
            <>
              {items.length === 0 && <p>{line(item.price, item.currency, t("tracking.price.none", "no change recorded"))}</p>}
              <ol className="tracking-list">
                {items.map((point) => <li key={`${point.seenAt}:${point.price}`}>{line(point.price, point.currency, formatWhen(locale, point.seenAt))}</li>)}
              </ol>
              <p className="tracking-card__meta">{t("tracking.price.history.hint", "Prices read during checks, not the full history of the listing.")}</p>
            </>
          )}
        </QueryBoundary>
      )}
      <p className="tracking-card__meta">{t("tracking.readByMachine", "Data read automatically. Check it at the source.")}</p>
    </Dialog>
  );
}
