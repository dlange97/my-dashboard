// Minimum client version (SR-C32, UX 2.8 / A5).
//
// Proposed contract (to be implemented by the backend, C-backend):
// - every API response MAY carry `X-Min-Client-Version: MAJOR.MINOR.PATCH` (one global value per deployment,
//   e.g. from an env variable at the gateway or in shared-bundle); CORS must expose it for the desktop origin;
// - the client compares it with its own build version (`VITE_APP_VERSION`, from package.json or APP_VERSION);
// - `POST /dashboard/checklists/sync` and `GET /dashboard/checklists/changes` additionally answer an older
//   client with `426 Upgrade Required`, problem+json `{ code: "client_outdated", minClientVersion }`,
//   based on the request header `X-Client-Version` sent by the sync transport;
// - an outdated client pauses sync (queue kept), shows a non-dismissable banner and asks the SW for an update.
// Malformed values are ignored: only a well-formed version can stop the sync, and only upwards.

export const MIN_CLIENT_VERSION_HEADER = "X-Min-Client-Version";
export const CLIENT_VERSION_HEADER = "X-Client-Version";
export const APP_VERSION = import.meta.env.VITE_APP_VERSION || "0.0.0";

const VERSION_RE = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/;

export function parseVersion(value) {
  const match = VERSION_RE.exec(String(value ?? "").trim());
  return match ? match.slice(1, 4).map(Number) : null;
}

/** -1 / 0 / 1; null when either side is not a MAJOR.MINOR.PATCH version. */
export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

let required = null;
const listeners = new Set();

/** Current requirement seen from the server, or null. */
export function requiredClientVersion() {
  return required;
}

export function isClientOutdated(own = APP_VERSION) {
  return required !== null && compareVersions(own, required) === -1;
}

/** Subscribe to "the server requires a newer client": listener(minVersion). Returns unsubscribe. */
export function onClientOutdated(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Called by the API layer with the header value of every response (and by the sync transport for 426).
 * The requirement only ratchets up within a page lifetime: a later response without the header (or with
 * a lower value) does not lift the pause; a reload into the new version does.
 */
export function noteMinClientVersion(value, own = APP_VERSION) {
  if (value === null || value === undefined || value === "") return;
  if (!parseVersion(value)) return;
  if (required !== null && compareVersions(value, required) !== 1) return;
  required = String(value).trim();
  if (compareVersions(own, required) === -1) {
    listeners.forEach((listener) => {
      try {
        listener(required);
      } catch {
        // a faulty listener must not break the request chain
      }
    });
  }
}

/** Test helper. */
export function resetClientVersionState() {
  required = null;
  listeners.clear();
}
