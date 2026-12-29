// External links on the desktop (D0 3.5, SR-C43). The web view never navigates away (Rust blocks it) and never
// opens a window; links to another origin go to `open_external`, which checks them against the Rust allowlist
// and opens them in the system browser. Links inside the app (same origin) are left to the router.

/** Absolute URL of an anchor or a window.open target that leaves the app, or null. */
export function externalUrl(href, location) {
  if (typeof href !== "string" || href === "") return null;
  let url;
  try {
    url = new URL(href, location.href);
  } catch {
    return null;
  }
  return url.origin === location.origin ? null : url.href;
}

/**
 * @param {{ invoke: (command: string, args?: object) => Promise<any>, document: Document, window: Window }} deps
 * @returns {() => void} uninstall (tests)
 */
export function installExternalLinks({ invoke, document: doc, window: win }) {
  const open = (url) => {
    invoke("open_external", { url }).catch(() => {
      // Not on the allowlist or not openable: nothing happens (no navigation, no window).
    });
  };

  const onClick = (event) => {
    if (event.defaultPrevented) return;
    if (event.type === "auxclick" && event.button !== 1) return;
    const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!anchor) return;
    const url = externalUrl(anchor.getAttribute("href"), win.location);
    if (url === null) return;
    event.preventDefault();
    open(url);
  };

  // Capture phase: before React handlers, so a foreign link can never start a navigation.
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("auxclick", onClick, true);

  const originalOpen = win.open;
  win.open = (target) => {
    const url = externalUrl(typeof target === "string" ? target : String(target ?? ""), win.location);
    if (url !== null) open(url);
    return null;
  };

  return () => {
    doc.removeEventListener("click", onClick, true);
    doc.removeEventListener("auxclick", onClick, true);
    win.open = originalOpen;
  };
}
