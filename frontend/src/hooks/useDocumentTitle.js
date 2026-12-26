import { useEffect } from "react";

export const APP_NAME = "MyDashboard";

/** "{Page} · {Instance} · MyDashboard" — empty parts are skipped (WCAG 2.4.2). */
export function formatDocumentTitle(page, instanceName) {
  return [page, instanceName, APP_NAME].filter(Boolean).join(" · ");
}

export function useDocumentTitle(page, instanceName) {
  useEffect(() => {
    document.title = formatDocumentTitle(page, instanceName);
  }, [page, instanceName]);
}
