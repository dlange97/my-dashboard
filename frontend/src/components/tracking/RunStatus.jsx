import React, { useEffect, useState } from "react";
import { Alert } from "../ui";
import { useTranslation } from "../../context/TranslationContext";
import { isActiveRun, outcomeText, RUN_ERRORS } from "../../utils/tracking";

const LONG_QUEUE_MS = 2 * 60 * 1000;

/** True once a check has been waiting for the worker for over 2 minutes. */
function useLongQueued(run) {
  const until = run?.status === "queued" ? Date.parse(run.createdAt) + LONG_QUEUE_MS : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === null) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, until - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [until]);
  return until !== null && Math.max(now, 0) >= until;
}

/** Why a check failed: a sentence for its code and what each key answered. */
export function RunReasons({ run, meta }) {
  const { t } = useTranslation();
  return (
    <>
      {RUN_ERRORS[run.errorCode] && <p>{t(...RUN_ERRORS[run.errorCode])}</p>}
      {run.attempts.length > 0 && (
        <ul className="tracking-reasons">
          {run.attempts.map((a) => (
            <li key={a.provider}>
              <strong>{meta?.providers.find((p) => p.provider === a.provider)?.label ?? a.provider}</strong>: {t(...outcomeText(a.outcome))}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** State of the last check above the results; earlier results stay available. */
export default function RunStatus({ run, meta, canManage }) {
  const { t } = useTranslation();
  const waiting = useLongQueued(run);
  if (waiting) {
    return (
      <Alert variant="warning" live="polite" title={t("tracking.queued.long", "The check has been waiting for over 2 minutes.")}>
        {canManage
          ? t("tracking.queued.manage", "See whether the tracking-worker container is running.")
          : t("tracking.queued.viewer", "Tell an administrator.")}{" "}
        {t("tracking.queued.end", "If nothing happens, it is marked as failed after 10 to 25 minutes.")}
      </Alert>
    );
  }
  if (isActiveRun(run)) {
    return (
      <p role="status" className="tracking-running">
        {t("tracking.running", "Searching the web… You can leave, the result will be saved.")}
      </p>
    );
  }
  if (run?.status !== "failed") return null;
  return (
    <Alert variant="error" live="polite" title={t("tracking.runFailed", "The last check failed. Earlier results are unchanged.")}>
      <RunReasons run={run} meta={meta} />
    </Alert>
  );
}
