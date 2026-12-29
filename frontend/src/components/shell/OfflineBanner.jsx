import React, { useEffect, useRef, useState } from "react";
import api, { onConnectivityChange } from "../../api/api";
import { useTranslation } from "../../context/TranslationContext";
import { Alert } from "../ui/Feedback";
import { offlineData } from "../../offline/offlineData";

const BACKOFF_MS = [2000, 4000, 8000, 16000, 30000];

/**
 * "You're offline. Retrying…" (UX 2.3). Shown when the API layer reports a
 * network failure (also during a token refresh — no logout in that case).
 * Retries GET /auth/me with backoff; success hides the banner, a failed
 * refresh still ends in the regular session-expired flow.
 */
export default function OfflineBanner({ userId = null, offlineStore = offlineData() }) {
  const { t } = useTranslation();
  const [offline, setOffline] = useState(
    typeof navigator !== "undefined" && navigator.onLine === false,
  );
  const attempt = useRef(0);

  useEffect(() => {
    const stop = onConnectivityChange((isOnline) => setOffline(!isOnline));
    const goOffline = () => setOffline(true);
    window.addEventListener("offline", goOffline);
    return () => {
      stop();
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  useEffect(() => {
    if (!offline) {
      attempt.current = 0;
      return undefined;
    }
    let timer = null;
    const retry = () => {
      api.me().catch(() => {
        // still offline or another error: try again later
      });
      attempt.current = Math.min(attempt.current + 1, BACKOFF_MS.length - 1);
      timer = setTimeout(retry, BACKOFF_MS[attempt.current]);
    };
    timer = setTimeout(retry, BACKOFF_MS[0]);
    const onOnline = () => {
      clearTimeout(timer);
      retry();
    };
    window.addEventListener("online", onOnline);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", onOnline);
    };
  }, [offline]);

  // U3 F13: without "this is my device" unsent changes live only in this tab: say so while offline.
  const memoryOnly = offline && (offlineStore.pendingInMemory?.(userId) ?? 0) > 0;

  return (
    <div className="offline-banner" role="status" aria-live="polite">
      {offline && (
        <Alert variant="warning">
          {memoryOnly
            ? t("offline.banner.memoryOnly", "You're offline. Keep this tab open until your changes are sent.")
            : t("auth.offline", "You're offline. Retrying…")}
        </Alert>
      )}
    </div>
  );
}
