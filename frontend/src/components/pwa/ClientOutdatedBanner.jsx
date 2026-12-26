import React from "react";
import { useTranslation } from "../../context/TranslationContext";
import { Alert } from "../ui/Feedback";
import Button from "../ui/Button";
import { useClientOutdated } from "../../pwa/usePwa";
import { serviceWorkerController } from "../../pwa/serviceWorker";

/**
 * UX 2.8: the server requires a newer client (X-Min-Client-Version). Warning banner without a close button;
 * sync is paused, local work goes on. "Refresh" activates a waiting SW (or looks for one) and reloads.
 */
export default function ClientOutdatedBanner({ controller = serviceWorkerController() }) {
  const { t } = useTranslation();
  const outdated = useClientOutdated();
  if (!outdated) return null;

  const refresh = async () => {
    await controller.checkForUpdate();
    await controller.applyUpdate();
  };

  return (
    <Alert
      variant="warning"
      live="polite"
      className="client-outdated-banner"
      action={
        <Button size="sm" variant="secondary" onClick={refresh}>
          {t("pwa.update.reload", "Refresh")}
        </Button>
      }
    >
      {t(
        "checklists.errors.clientOutdated",
        "This version of the app is out of date. Refresh to keep syncing. Your changes are safe on this device.",
      )}
    </Alert>
  );
}
