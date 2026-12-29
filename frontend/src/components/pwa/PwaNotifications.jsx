import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "../../context/TranslationContext";
import { useToast } from "../ui/Toast";
import ConfirmDialog from "../ui/ConfirmDialog";
import { usePwaUpdate } from "../../pwa/usePwa";
import { installController } from "../../pwa/install";
import { serviceWorkerController } from "../../pwa/serviceWorker";
import { flushDrafts } from "../../utils/drafts";
import { hasUnsavedChanges } from "../../utils/unsavedChanges";
import { useOptionalAuth } from "../../context/AuthContext";
import { offlineData } from "../../offline/offlineData";
import { useTrustedDevice } from "../../offline/useTrustedDevice";
import TrustedDeviceDialog from "../offline/TrustedDeviceDialog";

/**
 * App-wide PWA notices (UX 2.7, 2.8):
 * - new version waiting: a toast that never times out, "Refresh"; never an automatic reload. With unsaved
 *   edits the user decides first (stay or discard); drafts and the before-update hooks run before reloading;
 * - installed: "MyDashboard installed." toast.
 */
export default function PwaNotifications({ controller = serviceWorkerController(), install = installController(), offline = offlineData() }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { updateAvailable, applyUpdate } = usePwaUpdate(controller);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const toastShown = useRef(false);
  const userId = useOptionalAuth()?.user?.id ?? null;
  const trusted = useTrustedDevice(userId, offline);
  const [trustedOpen, setTrustedOpen] = useState(false);

  const reload = useCallback(() => {
    flushDrafts();
    if (hasUnsavedChanges()) setConfirmOpen(true);
    else applyUpdate();
  }, [applyUpdate]);

  const showUpdateToast = useCallback(() => {
    toastShown.current = true;
    toast.show({
      message: t("pwa.update.available", "A new version is available."),
      variant: "info",
      duration: null,
      action: { label: t("pwa.update.reload", "Refresh"), onClick: reload },
    });
  }, [toast, t, reload]);

  useEffect(() => {
    if (updateAvailable && !toastShown.current) showUpdateToast();
  }, [updateAvailable, showUpdateToast]);

  // U3 F16: installed without "this is my device": the app would not work offline, so offer the consent.
  useEffect(
    () =>
      install.onInstalled(() => {
        const needsTrusted = userId && offline.durableSupported && !offline.isTrustedDevice(userId);
        if (!needsTrusted) {
          toast.success(t("pwa.installed", "MyDashboard installed."));
          return;
        }
        toast.show({
          message: t("pwa.installed.needsTrusted", 'MyDashboard installed. To use it offline, turn on "This is my device".'),
          variant: "info",
          action: { label: t("pwa.installed.needsTrustedCta", "Turn on…"), onClick: () => setTrustedOpen(true) },
        });
      }),
    [install, toast, t, userId, offline],
  );

  return (
    <>
      <TrustedDeviceDialog
        open={trustedOpen}
        onEnable={trusted.enable}
        onCancel={() => setTrustedOpen(false)}
        onDone={() => {
          setTrustedOpen(false);
          toast.success(t("device.enabled.done", "Turned on. Checklists will be saved on this device."));
        }}
      />
      <ConfirmDialog
        open={confirmOpen}
        title={t("pwa.update.unsaved.title", "You have unsaved changes")}
        message={t("pwa.update.unsaved.body", "Refreshing now discards unsaved changes. You can save them first.")}
        cancelLabel={t("pwa.update.unsaved.stay", "Stay")}
        confirmLabel={t("pwa.update.unsaved.reload", "Discard and refresh")}
        onCancel={() => {
          setConfirmOpen(false);
          showUpdateToast(); // the update stays one click away
        }}
        onConfirm={() => applyUpdate()}
      />
    </>
  );
}
