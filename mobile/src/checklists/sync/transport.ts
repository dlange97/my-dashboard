// Mobile TransportPort of @mydashboard/sync-core over the app's single API client (api.ts): JWT, single-flight
// refresh and problem+json mapping stay there. This file only maps outcomes to the transport kinds of C0 4.5.
// Mirrors frontend/src/offline/syncTransport.js (candidate for sharing: the mapping is platform-free).
import type { ChangesPage, Scope, SyncRequest, SyncResponse, TransportFailure, TransportPort } from "@mydashboard/sync-core";
import { SCOPE_CHANGED, checklistsApi, type RequestScope } from "../../api/api";

type Client = Pick<typeof checklistsApi, "sync" | "changes">;

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function validPage(data: unknown): data is ChangesPage {
  return isObject(data) && Array.isArray(data.changes) && typeof data.hasMore === "boolean";
}

let minClientVersion: string | null = null;
/** Last `minClientVersion` of a 426 (the "update the app" banner reads it). */
export const lastMinClientVersion = () => minClientVersion;

/** ApiError (or anything thrown) -> TransportFailure. */
export function toTransportFailure(error: unknown): TransportFailure {
  const e = error as { status?: number; code?: string | null; retryAfter?: number | null; body?: Record<string, unknown> | null } | null;
  const status = e?.status;
  const code = e?.code ?? null;
  if (code === SCOPE_CHANGED) return { ok: false, kind: "scope_changed" };
  if (status === 0 || status === undefined) return { ok: false, kind: "transient" };
  if (status === 401) return { ok: false, kind: "unauthorized", code: null };
  if (status === 403) {
    return code === "instance_access_denied" ? { ok: false, kind: "instance_forbidden" } : { ok: false, kind: "module_forbidden" };
  }
  if (status === 426 || code === "client_outdated") {
    const minVersion = typeof e?.body?.minClientVersion === "string" ? e.body.minClientVersion : null;
    if (minVersion) minClientVersion = minVersion;
    return { ok: false, kind: "client_outdated", minVersion };
  }
  if (status === 413 || status === 422) return { ok: false, kind: "too_large" };
  // Every 429 (also `sync_in_progress`, C-backend-fix2): the engine waits Retry-After and sends the SAME batch.
  if (status === 429) return { ok: false, kind: "rate_limited", retryAfter: e?.retryAfter ?? null };
  return { ok: false, kind: "transient" }; // 5xx, 404 of an endpoint not deployed yet, anything else
}

const requestScope = (scope: Scope): RequestScope => ({ userId: scope.userId, instanceId: scope.instanceId });

export function createMobileTransport(client: Client = checklistsApi): TransportPort {
  return {
    async push(scope: Scope, request: SyncRequest) {
      try {
        const data = await client.sync(requestScope(scope), request);
        if (!validPage(data) || !Array.isArray((data as unknown as SyncResponse).results)) return { ok: false, kind: "transient" };
        return { ok: true, data: data as unknown as SyncResponse };
      } catch (error) {
        return toTransportFailure(error);
      }
    },
    async pull(scope: Scope, cursor: string | null, limit: number) {
      try {
        const data = await client.changes(requestScope(scope), cursor, limit);
        if (!validPage(data)) return { ok: false, kind: "transient" };
        return { ok: true, data };
      } catch (error) {
        return toTransportFailure(error);
      }
    },
  };
}
