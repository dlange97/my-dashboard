import React from "react";
import { Link } from "react-router-dom";
import { Alert } from "../ui";
import { useAuth } from "../../context/AuthContext";
import { useTranslation } from "../../context/TranslationContext";
import { earliestRetry, formatWhen, INTEGRATIONS_MANAGE, PROVIDER_STATES, seesKeyReasons, TRACKING_MANAGE } from "../../utils/tracking";

/** Says when a check cannot run: switched off, no key, or every key used up (which one, why, until when). */
export default function KeysNotice({ meta }) {
  const { t, locale } = useTranslation();
  const { hasPermission } = useAuth();
  if (!meta) return null;
  if (!meta.enabled) {
    if (!hasPermission(TRACKING_MANAGE)) {
      return <Alert variant="warning">{t("tracking.off.viewer", "Tracking is switched off now. An administrator can switch it on.")}</Alert>;
    }
    return (
      <Alert variant="warning" title={t("tracking.error.disabled", "Tracking is switched off on the server.")}>
        {t("tracking.off.topic", "Nothing is being checked. The results below come from earlier checks.")}{" "}
        <Link to="/tracking">{t("tracking.off.how", "How to switch it on")}</Link>
      </Alert>
    );
  }
  if (meta.providers.some((p) => p.state === "ready")) return null;
  const configured = meta.providers.filter((p) => p.configured);
  const link = hasPermission(INTEGRATIONS_MANAGE) && <Link to="/settings/ai-integrations">{t("tracking.openKeys", "Open AI integrations")}</Link>;
  if (configured.length === 0) {
    return (
      <Alert variant="warning">
        {t("tracking.noKeys", "No search key yet. An administrator can add Gemini, Tavily, Exa, Brave, ChatGPT or Claude.")} {link}
      </Alert>
    );
  }
  if (!seesKeyReasons(hasPermission)) {
    return <Alert variant="warning" live="polite">{t("tracking.exhausted", "All keys have reached their limits or are unavailable.")}</Alert>;
  }
  const next = earliestRetry(configured);
  return (
    <Alert
      variant="warning"
      live="polite"
      title={
        next
          ? t("tracking.limits.title", "The limits are used up. Next chance: {when}.", { when: formatWhen(locale, next) })
          : t("tracking.exhausted", "All keys have reached their limits or are unavailable.")
      }
    >
      <ul className="tracking-reasons">
        {configured.map((p) => (
          <li key={p.provider}>
            <strong>{p.label}</strong>: {t(...PROVIDER_STATES[p.state])}
            {p.retryAt && ` · ${t("tracking.retryAt", "try again {when}", { when: formatWhen(locale, p.retryAt) })}`}
          </li>
        ))}
      </ul>
      {link}
    </Alert>
  );
}
