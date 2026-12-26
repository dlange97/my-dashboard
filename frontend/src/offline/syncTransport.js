// Web TransportPort of @mydashboard/sync-core over the app's single API client (api.js): JWT cookies,
// single-flight refresh and problem+json mapping stay there. This file only maps outcomes to the
// transport kinds of C0 4.5. The service worker plays no part (SR-C31).
import api, { INSTANCE_CHANGED } from "../api/api";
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
 * @param {{ client?: { checklistsSync: Function, checklistsChanges: Function } }} [deps]
 * @returns {import("@mydashboard/sync-core").TransportPort}
 */
export function createWebTransport({ client = api } = {}) {
  return {
    async push(scope, request) {
      try {
        const data = await client.checklistsSync(scope.instanceId, request);
        if (!validPage(data) || !Array.isArray(data.results)) return { ok: false, kind: "transient" };
        return { ok: true, data };
      } catch (error) {
        return toTransportFailure(error);
      }
    },
    async pull(scope, cursor, limit) {
      try {
        const data = await client.checklistsChanges(scope.instanceId, cursor, limit);
        if (!validPage(data)) return { ok: false, kind: "transient" };
        return { ok: true, data };
      } catch (error) {
        return toTransportFailure(error);
      }
    },
  };
}
