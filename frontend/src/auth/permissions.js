export function decodeJwtClaims(token) {
  if (!token) return null;

  try {
    const [, payload] = token.split(".");
    if (!payload) return null;

    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = `${base64}${"=".repeat((4 - (base64.length % 4)) % 4)}`;
    const json = atob(padded);
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/** Read-only access to the settings area (roles, templates). */
export const SETTINGS_VIEW = "settings.view";
/** Create/update/delete roles and notification templates (ROLE_ADMIN only). */
export const SETTINGS_MANAGE = "settings.manage";

/**
 * W6 (SEC-02): platform operator. Needed to write global resources (roles,
 * JWT session, admin translations, notification templates) and to read or
 * clear the security log. Not tied to a role name: the UI relies on the
 * `permissions` claim only (the server enforces it anyway).
 */
export const PLATFORM_MANAGE = "platform.manage";
/** W8/F6: write/delete AI integration keys and read their audit trail (ROLE_ADMIN only). Status needs settings.view. */
export const INTEGRATIONS_MANAGE = "integrations.manage";

/** K7: dedicated module permissions (granted to all system roles in W2). */
export const NOTES_VIEW = "notes.view";
export const NOTES_MANAGE = "notes.manage";
export const WISH_VIEW = "wish.view";

function permissionsOf(user) {
  return Array.isArray(user?.permissions) ? user.permissions : [];
}

export function hasPermission(user, permission) {
  if (!permission) return true;
  return permissionsOf(user).includes(permission);
}

export function hasAnyPermission(user, permissionList = []) {
  const permissions = permissionsOf(user);
  return permissionList.some((permission) => permissions.includes(permission));
}

/** True when the user holds ROLE_ADMIN (security log is admin-only). */
export function isAdmin(user) {
  return Array.isArray(user?.roles) && user.roles.includes("ROLE_ADMIN");
}
