// Web TransportPort of @mydashboard/sync-core over the app's single API client (api.js): JWT cookies,
// single-flight refresh and problem+json mapping stay there. This file only maps outcomes to the
// transport kinds of C0 4.5. The service worker plays no part (SR-C31).
import api, { INSTANCE_CHANGED, REFRESH_EXPIRED, REFRESH_OK, renewSession } from "../api/api";
import { noteMinClientVersion } from "../pwa/clientVersion";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function validPage(data) {
  return isObject(data) && Array.isArray(data.changes) && typeof data.hasMore === "boolean";
}

/** ApiError (or anything thrown) -> TransportFailure. */
export function toTransportFailure(error) {
  const status = error?.status;
  const code = error?.code ?? null;
  if (code === INSTANCE_CHANGED) return { ok: false, kind: "scope_changed" };
  if (status === 0 || status === undefined) return { ok: false, kind: "transient" };
  if (status === 401) return { ok: false, kind: "unauthorized", code: null };
  if (status === 403) return code === "instance_access_denied" ? { ok: false, kind: "instance_forbidden" } : { ok: false, kind: "module_forbidden" };
  if (status === 426 || code === "client_outdated") {
    const minVersion = typeof error?.body?.minClientVersion === "string" ? error.body.minClientVersion : null;
    if (minVersion) noteMinClientVersion(minVersion);
    return { ok: false, kind: "client_outdated", minVersion };
  }
  if (status === 413 || status === 422) return { ok: false, kind: "too_large" };
  if (status === 429) return { ok: false, kind: "rate_limited", retryAfter: error?.retryAfter ?? null };
  return { ok: false, kind: "transient" }; // 5xx, 404 of a not yet deployed endpoint, anything else
}

/**
 * A 403 for the module may only mean an access token with old permissions: renew the session once and repeat.
 * Only a second 403 reaches the engine (which then drops the local copy, C0 4.4).
 */
function withRenewal(call, renew) {
  // without a renewal the call passes through as it is (no extra promise step)
  if (!renew) return call();
  return call().catch(async (error) => {
    if (toTransportFailure(error).kind !== "module_forbidden") throw error;
    const outcome = await renew();
    if (outcome === REFRESH_OK) return call();
    // no renewal possible: keep the queue and the copy, the session handling (or a retry) decides
    throw Object.assign(new Error("session not renewed"), { status: outcome === REFRESH_EXPIRED ? 401 : 0 });
  });
}

/**
 * @param {{ client?: { checklistsSync: Function, checklistsChanges: Function }, renew?: Function|null }} [deps]
 * @returns {import("@mydashboard/sync-core").TransportPort}
 */
export function createWebTransport({ client = api, renew = client === api ? renewSession : null } = {}) {
  return {
    async push(scope, request) {
      try {
        const data = await withRenewal(() => client.checklistsSync(scope.instanceId, request), renew);
        if (!validPage(data) || !Array.isArray(data.results)) return { ok: false, kind: "transient" };
        return { ok: true, data };
      } catch (error) {
        return toTransportFailure(error);
      }
    },
    async pull(scope, cursor, limit) {
      try {
        const data = await withRenewal(() => client.checklistsChanges(scope.instanceId, cursor, limit), renew);
        if (!validPage(data)) return { ok: false, kind: "transient" };
        return { ok: true, data };
      } catch (error) {
        return toTransportFailure(error);
      }
    },
  };
}
