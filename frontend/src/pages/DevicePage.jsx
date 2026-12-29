import React, { useEffect, useId, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import DisableTrustedDialog from "../components/offline/DisableTrustedDialog";
import TrustedDeviceDialog from "../components/offline/TrustedDeviceDialog";
import { Alert, Button, PageHeader, Switch } from "../components/ui";
import { useAuth } from "../context/AuthContext";
import { useTranslation } from "../context/TranslationContext";
import { isDesktopApp, offlineData } from "../offline/offlineData";
import { useTrustedDevice } from "../offline/useTrustedDevice";
import { installController, isStandalone } from "../pwa/install";
import { usePwaInstall } from "../pwa/usePwa";
import "../styles/device.css";

const BUSY_NOTICE_MS = 400;

/** U3 2.4: the "App" section: a steady state of the installation instead of a card that can be put off. */
function AppSection({ install, trusted, supported, onTurnOn }) {
  const { t } = useTranslation();
  const headingId = useId();
  const { mode, install: runInstall } = usePwaInstall(install);
  const standalone = isStandalone(typeof window !== "undefined" ? window : undefined);
  let body;
  if (standalone) body = <p className="device-page__text">{t("device.app.installed", "You're using the installed MyDashboard app.")}</p>;
  else if (mode === "native" || mode === "ios")
    body = (
      <>
        <p className="device-page__text">{t("device.app.installable", "Install MyDashboard to open checklists in one click.")}</p>
        {mode === "native" ? (
          <div>
            <Button onClick={runInstall}>{t("pwa.install.cta", "Install")}</Button>
          </div>
        ) : (
          <p className="device-page__text">{t("pwa.install.ios", 'Tap Share, then "Add to Home Screen".')}</p>
        )}
      </>
    );
  else body = <p className="device-page__text">{t("device.app.unsupported", "This browser can't install the app. MyDashboard works here as usual.")}</p>;

  return (
    <section className="device-page__section card" aria-labelledby={headingId}>
      <h2 id={headingId} className="device-page__heading">
        {t("device.app.heading", "App")}
      </h2>
      {body}
      {supported && !trusted && (
        <Alert variant="info">
          {t("device.app.needsTrusted", 'To use the app offline, also turn on "This is my device".')}{" "}
          <button type="button" className="device-page__link" onClick={onTurnOn}>
            {t("device.app.needsTrustedLink", "Turn on")}
          </button>
        </Alert>
      )}
    </section>
  );
}

/**
 * "This device" (S05, SR-C33, U3): the opt-in "this is my device" for durable, encrypted offline data and the
 * state of the app installation. Default off. The risk comes BEFORE the switch; the switch is described only
 * by its one-line state. Turning on asks for consent (shared dialog, focus on Cancel); turning off deletes at
 * once when nothing is unsent, otherwise asks (send and turn off / discard). One steady status region announces
 * the outcome.
 *
 * G7 / D1-07: not available in the desktop app (its offline data lives in Rust, D2): a direct visit goes to the
 * dashboard, the switch and IndexedDB are never offered there.
 */
export default function DevicePage(props) {
  if (isDesktopApp()) return <Navigate to="/" replace />;
  return <BrowserDevicePage {...props} />;
}

function BrowserDevicePage({ offline = offlineData(), install = installController(), storage }) {
  const { t, tn } = useTranslation();
  const { user } = useAuth();
  const headingId = useId();
  const stateId = useId();
  const switchRef = useRef(null);
  const device = useTrustedDevice(user?.id ?? null, offline, storage ? { storage } : undefined);
  const [dialog, setDialog] = useState(null); // null | "enable" | { kind: "disable", pending }
  const [counting, setCounting] = useState(false);
  const [showBusy, setShowBusy] = useState(false);
  const working = device.busy || counting;

  useEffect(() => {
    if (!working) {
      setShowBusy(false);
      return undefined;
    }
    const timer = setTimeout(() => setShowBusy(true), BUSY_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [working]);

  const focusSwitch = () => switchRef.current?.focus();

  const onToggle = async () => {
    if (working) return; // aria-disabled: the control keeps focus but ignores clicks (U3 4.1)
    device.clearError();
    if (!device.enabled) {
      setDialog("enable");
      return;
    }
    setCounting(true);
    const pending = await device.countPending();
    setCounting(false);
    if (pending === 0) {
      await device.disable().catch(() => {}); // O-5: nothing is lost, so no dialog
      focusSwitch();
      return;
    }
    setDialog({ kind: "disable", pending });
  };

  const closeDialog = () => {
    setDialog(null);
    requestAnimationFrame?.(focusSwitch);
  };

  let status = null;
  if (showBusy) status = t("device.trusted.busy", "Removing…");
  else if (device.otherTabOff) status = t("device.trusted.otherTab.off", "This setting was turned off in another tab. Checklists were removed from this device.");
  else if (device.lastReport?.kind === "enabled") status = t("device.enabled.done", "Turned on. Checklists will be saved on this device.");
  else if (device.lastReport?.kind === "disabled")
    status =
      device.lastReport.lostChanges > 0
        ? tn("device.disabled.lost", device.lastReport.lostChanges, {
            one: "Turned off and removed checklists from this device. {n} unsent change was lost.",
            other: "Turned off and removed checklists from this device. {n} unsent changes were lost.",
          })
        : t("device.disabled.done", "Turned off. Checklists were removed from this device.");

  return (
    <div className="device-page">
      <PageHeader
        title={t("device.title", "This device")}
        description={t("device.description", "Settings for this browser: working offline and installing the app.")}
      />

      <section className="device-page__section card" aria-labelledby={headingId} aria-busy={working || undefined}>
        <h2 id={headingId} className="device-page__heading">
          {t("device.offline.heading", "Working offline")}
        </h2>
        {device.supported ? (
          <>
            <Alert variant="warning" title={t("device.trusted.risk.title", "Only on a computer nobody else uses")}>
              {t(
                "device.trusted.risk",
                "Don't use this on a shared, public or borrowed computer. Anyone who opens MyDashboard in this browser profile can see your checklists without a password until you sign out. Encryption doesn't protect against someone using the same profile.",
              )}
            </Alert>
            {device.pendingVerification && (
              <Alert
                variant="info"
                action={
                  <Button variant="secondary" onClick={() => window.location.reload()}>
                    {t("device.trusted.otherTab.reload", "Refresh tab")}
                  </Button>
                }
              >
                {t("device.trusted.otherTab.on", "This setting was turned on in another tab. Refresh this tab so it saves checklists too.")}
              </Alert>
            )}
            <div className="device-page__control">
              <Switch
                ref={switchRef}
                label={t("device.trusted.label", "This is my device: save checklists in this browser")}
                checked={device.enabled}
                onChange={onToggle}
                aria-disabled={working || undefined}
                aria-describedby={stateId}
              />
              <p id={stateId} className="device-page__state">
                {device.enabled
                  ? t(
                      "device.trusted.on",
                      "On. Checklists and unsent changes are saved and encrypted in this browser, so they work offline. If your changes aren't synced for 30 days, they're removed the next time you open the app.",
                    )
                  : t("device.trusted.off", "Off. Checklists are kept in this tab only. When you close it, they're gone, along with any changes not sent yet.")}
              </p>
            </div>
            {device.persistDenied && (
              <Alert variant="warning">
                {t("device.trusted.persistDenied", "Your browser may remove this data when the disk is low on space. Send your changes whenever you're online.")}
              </Alert>
            )}
            <p className="device-page__text">{t("device.trusted.signOutNote", "Signing out always removes this data and turns this setting off.")}</p>
            <details className="device-page__tips">
              <summary>{t("device.trusted.tips.summary", "Sharing a computer safely")}</summary>
              <p>
                {t(
                  "device.trusted.tips.body",
                  "Give each person their own browser profile or computer account. Also turn on disk encryption (BitLocker on Windows, FileVault on macOS). When your session expires, unsent changes stay on this device for up to 30 days. Removed data may stay on the disk for a while; disk encryption protects it.",
                )}
              </p>
            </details>
          </>
        ) : (
          <Alert variant="info" title={t("device.trusted.unsupported.title", "This browser can't save checklists securely")}>
            {t(
              "device.trusted.unsupported",
              "Checklists stay in this tab only. To work offline, open MyDashboard in an up-to-date browser (Chrome, Edge, Firefox or Safari) in a regular, non-private window.",
            )}
          </Alert>
        )}
        {device.error && !dialog && (
          <Alert variant="error" live="assertive">
            {t("device.trusted.error", "The setting could not be changed. Try again.")}
          </Alert>
        )}
        <div role="status" className="device-page__status">
          {status && <Alert variant={device.otherTabOff || showBusy ? "info" : "success"}>{status}</Alert>}
        </div>
      </section>

      <AppSection
        install={install}
        trusted={device.enabled}
        supported={device.supported}
        onTurnOn={() => {
          switchRef.current?.scrollIntoView?.({ block: "center" });
          focusSwitch();
        }}
      />

      <TrustedDeviceDialog open={dialog === "enable"} onEnable={device.enable} onDone={closeDialog} onCancel={closeDialog} />

      <DisableTrustedDialog
        open={dialog?.kind === "disable"}
        pending={dialog?.pending ?? 0}
        online={device.online}
        canSend={device.canFlush}
        onDiscard={device.disable}
        onSend={device.flushAndDisable}
        onDone={closeDialog}
        onCancel={closeDialog}
      />
    </div>
  );
}
