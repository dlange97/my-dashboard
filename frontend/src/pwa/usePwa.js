import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { installController } from "./install";
import { serviceWorkerController } from "./serviceWorker";
import { isClientOutdated, onClientOutdated } from "./clientVersion";

/** { updateAvailable, applyUpdate } of the app's service worker. */
export function usePwaUpdate(controller = serviceWorkerController()) {
  const updateAvailable = useSyncExternalStore(
    (onChange) => controller.subscribe(onChange),
    () => controller.updateAvailable,
  );
  const applyUpdate = useCallback(() => controller.applyUpdate(), [controller]);
  return { updateAvailable, applyUpdate };
}

/** True once the server asked for a newer client (X-Min-Client-Version / 426 client_outdated). */
export function useClientOutdated() {
  const [outdated, setOutdated] = useState(isClientOutdated);
  useEffect(() => onClientOutdated(() => setOutdated(true)), []);
  return outdated;
}

/** Install prompt state for the card and the account menu entry. */
export function usePwaInstall(controller = installController()) {
  const [, force] = useState(0);
  useEffect(() => controller.subscribe(() => force((n) => n + 1)), [controller]);
  return {
    mode: controller.mode(),
    canInstall: controller.canInstall(),
    shouldShowCard: controller.shouldShowCard(),
    install: controller.install,
    dismiss: controller.dismiss,
  };
}
