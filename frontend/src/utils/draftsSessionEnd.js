import { sessionEndAction } from "@mydashboard/sync-core";
import { REFRESH_EXPIRES_KEY, isDesktopApp } from "../offline/offlineData";

/**
 * L0WF-01 (SR-C36, F7a): may unsaved drafts stay in this tab's sessionStorage after a forced logout?
 * The same policy as the offline data (`sessionEndAction`), with `persistentAllowed: true` because a
 * draft is one tab's sessionStorage (gone with the tab), not a durable store: kept only on a plain end
 * (refresh_expired, refresh_missing that really is the cookie's expiry, network trouble). Security codes
 * (revoked, reused, account_inactive, invalid, client_type_mismatch), no code and unknown codes: wipe.
 *
 * `refreshExpiresAt` must be read BEFORE the offline layer handles the end (it clears the stored value);
 * the tab that saw the code passes it to the other tabs with the code.
 */
export function readRefreshExpiresAt(storage = typeof localStorage === "undefined" ? null : localStorage) {
  try {
    const raw = storage?.getItem(REFRESH_EXPIRES_KEY) ?? null;
    const value = raw === null ? NaN : Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export function draftsSurviveSessionEnd(code, { refreshExpiresAt = null, now = Date.now(), clientType } = {}) {
  const action = sessionEndAction(typeof code === "string" && code ? code : null, {
    persistentAllowed: true,
    clientType: clientType ?? (isDesktopApp() ? "token" : "web"),
    refreshExpiresAt: typeof refreshExpiresAt === "number" && Number.isFinite(refreshExpiresAt) ? refreshExpiresAt : null,
    now,
  });
  return action !== "wipe_all";
}
