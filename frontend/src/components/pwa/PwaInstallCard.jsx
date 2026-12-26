import React, { useId } from "react";
import { useTranslation } from "../../context/TranslationContext";
import Button from "../ui/Button";
import { usePwaInstall } from "../../pwa/usePwa";
import { installController } from "../../pwa/install";
import "./pwa.css";

/**
 * UX 2.7: "Install MyDashboard" card for the checklist index (F7b). `eligible` = the engagement rule of the
 * screen (one completed run or checklists opened on 2 different days). Shown once; "Not now" hides it for
 * 30 days, the third time for good. iOS Safari gets the manual "Share → Add to Home Screen" hint.
 */
export default function PwaInstallCard({ eligible = true, controller = installController() }) {
  const { t } = useTranslation();
  const titleId = useId();
  const { mode, shouldShowCard, install, dismiss } = usePwaInstall(controller);
  if (!eligible || !shouldShowCard) return null;

  return (
    <section className="pwa-install-card card" aria-labelledby={titleId}>
      <h2 id={titleId} className="pwa-install-card__title">
        {t("pwa.install.title", "Install MyDashboard")}
      </h2>
      <p className="pwa-install-card__body">{t("pwa.install.body", "Open checklists in one click, even offline.")}</p>
      {mode === "ios" && <p className="pwa-install-card__hint">{t("pwa.install.ios", "Tap Share, then \"Add to Home Screen\".")}</p>}
      <div className="pwa-install-card__actions">
        {mode === "native" && <Button onClick={install}>{t("pwa.install.cta", "Install")}</Button>}
        <Button variant="ghost" onClick={dismiss}>
          {t("pwa.install.later", "Not now")}
        </Button>
      </div>
    </section>
  );
}
