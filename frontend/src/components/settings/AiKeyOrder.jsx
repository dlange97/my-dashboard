import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../../api/api";
import { queryKeys } from "../../api/queryClient";
import { useTranslation } from "../../context/TranslationContext";
import { Alert, Badge, Button, Checkbox, Field, Input, ListSkeleton, QueryBoundary, Switch } from "../ui";
import { formatWhen, PROVIDER_STATES } from "../../utils/tracking";

/**
 * The order in which the keys are tried (first = first used), with the state of each, a switch that takes a key out of
 * the queue without deleting it, and the monthly money limit of the paid keys. integrations.manage only.
 */
export default function AiKeyOrder({ instanceId }) {
  const { t, locale } = useTranslation();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [limit, setLimit] = useState(null);
  const [announcement, setAnnouncement] = useState("");
  const key = queryKeys.trackingSettings(instanceId);
  const query = useQuery({ queryKey: key, queryFn: () => api.getTrackingSettings(instanceId) });

  const act = async (work) => {
    setBusy(true);
    setFailed(false);
    try {
      await work();
    } catch {
      setFailed(true);
    } finally {
      await client.invalidateQueries({ queryKey: queryKeys.tracking(instanceId) });
      await client.invalidateQueries({ queryKey: queryKeys.aiIntegrations(instanceId) });
      setBusy(false);
    }
  };

  // `billedProviders` is sent only when it changes; the server keeps it otherwise.
  const save = (providers, monthlyLimitUsd, extra) =>
    act(() => api.saveTrackingSettings({ providerOrder: providers.map((p) => p.provider), monthlyLimitUsd, ...extra }, instanceId));

  const setBilled = (data, provider, billed) => {
    const list = data.providers.filter((p) => p.billable && (p.provider === provider ? billed : p.paid)).map((p) => p.provider);
    save(data.providers, data.budget.limitUsd, { billedProviders: list });
  };

  const move = (data, index, step) => {
    const target = index + step;
    if (busy || target < 0 || target >= data.providers.length) return;
    const providers = [...data.providers];
    [providers[index], providers[target]] = [providers[target], providers[index]];
    client.setQueryData(key, { ...data, providers });
    setAnnouncement(t("tracking.order.moved", "{name} is now number {n}.", { name: providers[target].label, n: target + 1 }));
    save(providers, data.budget.limitUsd);
  };

  return (
    <section className="ai-order" aria-labelledby="ai-order-title">
      <h3 id="ai-order-title">{t("tracking.order.title", "Order of the keys")}</h3>
      <p>{t("tracking.order.intro", "Tracking tries the keys from the top. When one does not answer or its limit is used up, the next one is used.")}</p>
      <p>{t("tracking.order.billing", "Keys marked free must belong to accounts without billing. If an account can charge you, mark it, so that its calls count against the monthly limit. Brave always needs a payment card, so it always counts.")}</p>
      {failed && <Alert variant="error" live="assertive">{t("tracking.order.failed", "Not saved. Try again.")}</Alert>}
      <p className="visually-hidden" role="status">{announcement}</p>
      <QueryBoundary query={query} loading={<ListSkeleton rows={3} />}>
        {(data) => (
          <>
            <ol className="ai-order__list">
              {data.providers.map((p, index) => (
                <li key={p.provider} className="ai-order__item">
                  <span className="ai-order__position" aria-hidden="true">{index + 1}.</span>
                  <span className="ai-order__info">
                    <strong>{p.label}</strong>
                    <span className="ai-order__state">
                      <Badge variant={p.paid ? "warning" : "neutral"}>{p.paid ? t("tracking.paid", "paid") : t("tracking.free", "free")}</Badge>
                      <span>
                        {t(...PROVIDER_STATES[p.state])}
                        {p.retryAt && ` · ${t("tracking.until", "until {when}", { when: formatWhen(locale, p.retryAt) })}`}
                      </span>
                    </span>
                    {p.configured && (
                      <Switch
                        label={t("tracking.order.use", "Use {name}", { name: p.label })}
                        checked={p.enabled}
                        disabled={busy}
                        onChange={(event) => {
                          const enabled = event.target.checked;
                          act(() => api.saveAiIntegration(p.provider, { enabled }, instanceId));
                        }}
                      />
                    )}
                    {p.configured && p.billable && (
                      <Checkbox
                        label={t("tracking.order.billed", "{name}: the account has billing on (count calls against the limit)", { name: p.label })}
                        checked={p.paid}
                        disabled={busy}
                        onChange={(event) => setBilled(data, p.provider, event.target.checked)}
                      />
                    )}
                  </span>
                  <span className="ai-order__buttons">
                    <Button variant="secondary" aria-disabled={index === 0} aria-label={t("tracking.order.up", "Move {name} up", { name: p.label })} onClick={() => move(data, index, -1)}>↑</Button>
                    <Button variant="secondary" aria-disabled={index === data.providers.length - 1} aria-label={t("tracking.order.down", "Move {name} down", { name: p.label })} onClick={() => move(data, index, 1)}>↓</Button>
                  </span>
                </li>
              ))}
            </ol>
            <form
              className="ai-order__limit"
              onSubmit={(event) => {
                event.preventDefault();
                const value = Number(String(limit ?? data.budget.limitUsd).replace(",", "."));
                if (Number.isFinite(value) && value >= 0 && value <= data.maxLimitUsd) save(data.providers, value);
                else setFailed(true);
              }}
            >
              <Field label={t("tracking.order.limit", "Monthly limit for paid keys (USD)")} hint={t("tracking.order.spent", "Used this month: {spent} USD (estimate). Set a limit at the provider too.", { spent: (data.budget.spentUsd + data.budget.reservedUsd).toFixed(2) })}>
                <Input inputMode="decimal" value={limit ?? String(data.budget.limitUsd)} onChange={(event) => setLimit(event.target.value)} />
              </Field>
              <Button type="submit" variant="secondary" loading={busy}>{t("tracking.order.saveLimit", "Save limit")}</Button>
            </form>
          </>
        )}
      </QueryBoundary>
    </section>
  );
}
