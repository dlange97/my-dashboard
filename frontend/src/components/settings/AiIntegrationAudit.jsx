import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import api from "../../api/api";
import { queryKeys } from "../../api/queryClient";
import { useTranslation } from "../../context/TranslationContext";
import { AI_PROVIDERS, formatDateSafe } from "../../utils/aiIntegrations";
import { Button, EmptyState, ListSkeleton, QueryBoundary } from "../ui";

const PER_PAGE = 20;

const ACTION_FALLBACKS = {
  created: "Key added",
  key_replaced: "Key replaced",
  enabled: "Enabled",
  disabled: "Disabled",
  model_changed: "Model changed",
  deleted: "Key deleted",
};

/**
 * Audit trail of the AI integration changes (integrations.manage only): who,
 * which provider, what, when. The server never sends a key; the list shows
 * the actor id as plain text.
 */
export default function AiIntegrationAudit({ instanceId }) {
  const { t, locale } = useTranslation();
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: queryKeys.aiIntegrationAudit(instanceId, page),
    queryFn: () => api.getAiIntegrationAudit({ page, perPage: PER_PAGE }, instanceId),
    enabled: Boolean(instanceId),
    placeholderData: (previous) => previous,
  });
  const boundaryQuery = { ...query, isLoading: query.isLoading || (!query.data && !query.error) };
  const formatter = new Intl.DateTimeFormat(locale === "pl" ? "pl-PL" : "en-GB", { dateStyle: "short", timeStyle: "medium" });
  const providerName = (id) => AI_PROVIDERS.find((p) => p.id === id)?.name ?? id;
  const actionLabel = (action) => t(`aiIntegrations.audit.action.${action}`, ACTION_FALLBACKS[action] ?? action);

  return (
    <section className="ai-audit" aria-labelledby="ai-audit-title">
      <h3 id="ai-audit-title" className="ai-audit__title">
        {t("aiIntegrations.audit.title", "Change history")}
      </h3>
      <p className="ai-audit__description">
        {t("aiIntegrations.audit.description", "Who changed which integration and when. Keys are never recorded. Entries are kept for 12 months.")}
      </p>
      <QueryBoundary query={boundaryQuery} loading={<ListSkeleton rows={3} />} errorVariant="compact">
        {(data) => {
          const rows = Array.isArray(data) ? data : (data?.items ?? []);
          const totalPages = Array.isArray(data) ? 1 : (data?.pagination?.totalPages ?? 1);
          if (rows.length === 0) {
            return <EmptyState variant="compact" as="p" title={t("aiIntegrations.audit.empty", "No changes recorded yet.")} />;
          }
          return (
            <>
              <div className="table-scroll">
                <table className="ai-audit__table">
                  <caption className="visually-hidden">{t("aiIntegrations.audit.title", "Change history")}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t("aiIntegrations.audit.when", "When")}</th>
                      <th scope="col">{t("aiIntegrations.audit.who", "Who")}</th>
                      <th scope="col">{t("aiIntegrations.audit.provider", "Provider")}</th>
                      <th scope="col">{t("aiIntegrations.audit.action", "Action")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id}>
                        <td>{formatDateSafe(formatter, row.occurredAt)}</td>
                        <td className="ai-audit__mono">{row.actorUserId || t("aiIntegrations.audit.system", "system")}</td>
                        <td>{providerName(row.provider)}</td>
                        <td>{actionLabel(row.action)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {totalPages > 1 && (
                <nav className="ai-audit__pager" aria-label={t("aiIntegrations.audit.pagination", "Change history pages")}>
                  <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    {t("common.previous", "Previous")}
                  </Button>
                  <span aria-live="polite">
                    {t("aiIntegrations.audit.page", "Page {page} of {total}", { page, total: totalPages })}
                  </span>
                  <Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                    {t("common.next", "Next")}
                  </Button>
                </nav>
              )}
            </>
          );
        }}
      </QueryBoundary>
    </section>
  );
}
