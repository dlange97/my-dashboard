import React from "react";
import { Link } from "react-router-dom";
import { Badge } from "../ui";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import { formatWhen, INTEGRATIONS_MANAGE, KEY_NOT_READY, PROVIDER_STATES, seesKeyReasons } from "../../utils/tracking";

/** State of the keys, the free calls used (null for people who do not manage them) and the money of the month. */
export default function KeysPanel({ meta }) {
  const { t, locale } = useTranslation();
  const { hasPermission } = useAuth();
  const keys = meta?.providers.filter((p) => p.configured) ?? [];
  if (keys.length === 0) return null;
  const usd = (value) => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
  const money = { spent: usd(meta.budget.spentUsd), limit: usd(meta.budget.limitUsd) };
  const { today } = meta;

  return (
    <details className="tracking-card tracking-keys">
      <summary>{t("tracking.keys.summary", "Keys and limits: {ready} ready, {spent} of {limit} USD spent", { ready: keys.filter((p) => p.state === "ready").length, ...money })}</summary>
      <ol className="tracking-list">
        {keys.map((p) => (
          <li key={p.provider} className="tracking-keys__row">
            <strong>{p.label}</strong>
            <Badge variant={p.state === "ready" ? "success" : "warning"}>{t(...(p.state === "ready" || seesKeyReasons(hasPermission) ? PROVIDER_STATES[p.state] : KEY_NOT_READY))}</Badge>
            {p.quota && (
              <span className="tracking-card__meta">
                {t(p.quota.period === "day" ? "tracking.quota.day" : "tracking.quota.month", p.quota.period === "day" ? "today {used} of {limit} calls" : "this month {used} of {limit} calls", { used: p.quota.used, limit: p.quota.limit })}
              </span>
            )}
            {p.state !== "ready" && p.retryAt && <span className="tracking-card__meta">{t("tracking.until", "until {when}", { when: formatWhen(locale, p.retryAt) })}</span>}
          </li>
        ))}
      </ol>
      {today && (
        <p className="tracking-card__meta">
          {t("tracking.today", "Checks today: yours by hand {mine} of {mineLimit}, household {all} of {allLimit}. The count starts again {when}.", {
            mine: today.mine, mineLimit: today.mineLimit, all: today.household, allLimit: today.householdLimit, when: formatWhen(locale, today.resetsAt),
          })}
        </p>
      )}
      {hasPermission(INTEGRATIONS_MANAGE) && <Link className="tracking-card__source" to="/settings/ai-integrations">{t("tracking.keys.change", "Change the order and the limit")}</Link>}
    </details>
  );
}
