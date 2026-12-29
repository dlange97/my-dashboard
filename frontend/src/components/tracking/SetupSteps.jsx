import React from "react";
import { Link } from "react-router-dom";
import { Button, useToast } from "../ui";
import { useTranslation } from "../../context/TranslationContext";

/** SR-ZA07: constants only, never joined with data. They must match docs/deploy.md. */
const SERVICES = "dashboard-php dashboard-scheduler tracking-worker";
const PLACES = [
  { id: "local", label: ["tracking.setup.here", "This computer"], file: ".env", command: `docker compose up -d ${SERVICES}` },
  {
    id: "prod",
    label: ["tracking.setup.prod", "Production server"],
    file: ".env.prod",
    command: `docker compose -f docker-compose.yml -f docker-compose.prod.yml --env-file .env.prod up -d ${SERVICES}`,
  },
];

function Step({ number, done, title, children }) {
  const { t } = useTranslation();
  return (
    <li className="tracking-step">
      <span className={`tracking-step__mark${done ? " tracking-step__mark--done" : ""}`} aria-hidden="true">{done ? "✓" : number}</span>
      <div className="tracking-step__body">
        <h3 className="tracking-card__title">
          {title} <span className="visually-hidden">({done ? t("tracking.setup.done", "done") : t("tracking.setup.todo", "to do")})</span>
        </h3>
        {children}
      </div>
    </li>
  );
}

/** What is left to do before anything is checked. Only for tracking.manage. */
export default function SetupSteps({ meta, topicCount, canManageKeys, onRecheck, checking, onNewTopic }) {
  const { t } = useTranslation();
  const toast = useToast();
  const hasKey = meta.providers.some((p) => p.configured && p.enabled);
  const left = 1 + (hasKey ? 0 : 1) + (topicCount ? 0 : 1);

  const copy = async (command) => {
    try {
      await navigator.clipboard.writeText(command);
      toast.success(t("tracking.setup.copied", "Command copied."));
    } catch {
      toast.error(t("tracking.setup.copyFailed", "Couldn't copy. Select the command and copy it by hand."));
    }
  };

  return (
    <section className="tracking-card tracking-setup" aria-labelledby="tracking-setup-title">
      <h2 id="tracking-setup-title" className="tracking-detail__title">{t("tracking.setup.title", "Set up tracking")}</h2>
      <p className="tracking-card__meta">{t("tracking.setup.left", "Nothing is being checked now. Steps left: {count}.", { count: left })}</p>
      <ol className="tracking-steps">
        <Step number={1} done={false} title={t("tracking.setup.server", "Switch tracking on, on the server")}>
          <p className="tracking-card__meta">{t("tracking.setup.server.body", "This cannot be done in the app. On the computer that runs MyDashboard:")}</p>
          {PLACES.map(({ id, label, file, command }) => {
            const lines = (
              <>
                <p>{t("tracking.setup.server.env", "In the file {file} set {value}", { file, value: "TRACKING_ENABLED=1" })}</p>
                <p>{t("tracking.setup.server.restart", "Restart the containers:")}</p>
                <code className="tracking-command">{command}</code>
                <Button variant="secondary" onClick={() => copy(command)}>{t("tracking.setup.copy", "Copy command")}</Button>
              </>
            );
            return id === "local" ? (
              <div key={id} className="tracking-step__body"><strong>{t(...label)}</strong>{lines}</div>
            ) : (
              <details key={id}><summary>{t(...label)}</summary><div className="tracking-step__body">{lines}</div></details>
            );
          })}
          <Button onClick={onRecheck} loading={checking}>{t("tracking.setup.recheck", "Check again")}</Button>
        </Step>
        <Step number={2} done={hasKey} title={t("tracking.setup.key", "Add a search key")}>
          {!hasKey && (
            <p className="tracking-card__meta">
              {t("tracking.setup.key.body", "You can do it now. One is enough, for example a free Tavily key.")}{" "}
              {canManageKeys && <Link to="/settings/ai-integrations">{t("tracking.openKeys", "Open AI integrations")}</Link>}
            </p>
          )}
        </Step>
        <Step number={3} done={topicCount > 0} title={t("tracking.setup.topic", "Describe what you look for")}>
          {topicCount === 0 && <Button variant="secondary" onClick={onNewTopic}>{t("tracking.newTopic", "New topic")}</Button>}
        </Step>
      </ol>
    </section>
  );
}
