import React from "react";
import { Link } from "react-router-dom";
import { Alert } from "../ui";
import { useTranslation } from "../../context/TranslationContext";
import { formatWhen, PROVIDER_STATES } from "../../utils/tracking";

/** Says when a check cannot run: switched off, no key, or every key used up (which one, why, until when). */
export default function KeysNotice({ meta }) {
  const { t, locale } = useTranslation();
  if (!meta) return null;
  if (!meta.enabled) {
    return <Alert variant="warning">{t("tracking.error.disabled", "Tracking is switched off on the server.")}</Alert>;
  }
  if (meta.providers.some((p) => p.state === "ready")) return null;
  const configured = meta.providers.filter((p) => p.configured);
  const link = <Link to="/settings/ai-integrations">{t("tracking.openKeys", "Open AI integrations")}</Link>;
  if (configured.length === 0) {
    return (
      <Alert variant="warning">
        {t("tracking.noKeys", "No search key yet. An administrator can add Gemini, Tavily, Exa, Brave, ChatGPT or Claude.")} {link}
      </Alert>
    );
  }
  return (
    <Alert variant="warning" live="polite" title={t("tracking.exhausted", "All keys have reached their limits or are unavailable.")}>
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
