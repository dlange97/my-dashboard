import React, { useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "../../context/TranslationContext";
import Button from "../ui/Button";
import { useToast } from "../ui/Toast";
import { offlineData } from "../../offline/offlineData";
import { createOfflineCardSnooze } from "../../offline/offlineCard";
import { useTrustedDevice } from "../../offline/useTrustedDevice";
import { installController, isStandalone } from "../../pwa/install";
import { usePwaInstall } from "../../pwa/usePwa";
import TrustedDeviceDialog from "./TrustedDeviceDialog";
import "../pwa/pwa.css";

const defaultSnooze = () => createOfflineCardSnooze({ storage: typeof window !== "undefined" ? window.localStorage : undefined });

/**
 * U3 D-1 / F12: "Work offline" card of the checklist index (mounted with the checklist screens, F7b). Replaces
 * the PWA card of U2 and leads through both steps in order:
 *   A: consent ("This is my device…" opens the shared dialog), when the browser can store securely and the
 *      engagement rule of UX 2.7 holds (`eligible`), or the app already runs installed;
 *   B: install (texts pwa.install.*), once consent is on and installing is possible.
 * The card disappears when both are done or impossible. Hidden on the desktop app.
 */
export default function OfflineWorkCard({
  userId,
  eligible = false,
  compact = false,
  offline = offlineData(),
  install = installController(),
  snooze = defaultSnooze(),
  storage,
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const titleId = useId();
  const titleRef = useRef(null);
  const device = useTrustedDevice(userId, offline, storage ? { storage } : undefined);
  const pwa = usePwaInstall(install);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [, rerender] = useState(0);
  const standalone = isStandalone(typeof window !== "undefined" ? window : undefined);

  if (import.meta.env.VITE_PLATFORM === "desktop" || !device.supported || !userId) return null;

  const stepA = !device.enabled && (eligible || standalone) && !snooze.hidden();
  const stepB = device.enabled && pwa.shouldShowCard && !standalone;
  if (!stepA && !stepB && !dialogOpen) return null;
  // compact: one quiet strip under the content (not the global .card, whose sizes are meant for tiles)
  const className = compact ? "pwa-install-card pwa-install-card--compact" : "pwa-install-card card";

  if (stepB) {
    return (
      <section className={className} aria-labelledby={titleId}>
        <h2 id={titleId} ref={titleRef} tabIndex={-1} className="pwa-install-card__title">
          {t("pwa.install.title", "Install MyDashboard")}
        </h2>
        <p className="pwa-install-card__body">{t("pwa.install.body", "Open checklists in one click, even offline.")}</p>
        {pwa.mode === "ios" && <p className="pwa-install-card__hint">{t("pwa.install.ios", 'Tap Share, then "Add to Home Screen".')}</p>}
        <div className="pwa-install-card__actions">
          {pwa.mode === "native" && <Button onClick={pwa.install}>{t("pwa.install.cta", "Install")}</Button>}
          <Button variant="ghost" onClick={pwa.dismiss}>
            {t("pwa.install.later", "Not now")}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section className={className} aria-labelledby={titleId}>
      <h2 id={titleId} ref={titleRef} tabIndex={-1} className="pwa-install-card__title">
        {t("checklists.offlineCard.title", "Use checklists offline")}
      </h2>
      <p className="pwa-install-card__body">
        {t("checklists.offlineCard.body", "On your own computer, you can save checklists in this browser so they work without a connection.")}
      </p>
      <div className="pwa-install-card__actions">
        <Button onClick={() => setDialogOpen(true)}>{t("checklists.offlineCard.cta", "This is my device…")}</Button>
        <Button
          variant="ghost"
          onClick={() => {
            snooze.dismiss();
            rerender((n) => n + 1);
          }}
        >
          {t("checklists.offlineCard.later", "Not now")}
        </Button>
        <Link to="/device" className="pwa-install-card__more">
          {t("checklists.offlineCard.more", "More about this device")}
        </Link>
      </div>
      <TrustedDeviceDialog
        open={dialogOpen}
        onEnable={device.enable}
        onCancel={() => setDialogOpen(false)}
        onDone={() => {
          setDialogOpen(false);
          toast.success(t("device.enabled.done", "Turned on. Checklists will be saved on this device."));
          requestAnimationFrame?.(() => titleRef.current?.focus());
        }}
      />
    </section>
  );
}
