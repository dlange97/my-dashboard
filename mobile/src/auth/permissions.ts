export function decodeJwtClaims(token: string | null): Record<string, unknown> | null {
  if (!token) return null;

  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;

    const payload = parts[1];
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = `${base64}${'='.repeat((4 - (base64.length % 4)) % 4)}`;
    const json = atob(padded);
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function hasPermission(
  user: { permissions?: string[] } | null,
  permission: string | undefined,
): boolean {
  if (!permission) return true;
  const permissions = user?.permissions ?? [];
  return permissions.includes(permission);
}

export function hasAnyPermission(
  user: { permissions?: string[] } | null,
  permissionList: string[] = [],
): boolean {
  const permissions = user?.permissions ?? [];
  return permissionList.some((p) => permissions.includes(p));
}

/**
 * W6 (SEC-01): roles the actor may grant = ROLE_USER plus roles whose
 * permissions are a subset of the actor's. Entries without a permission list
 * are kept; nothing is filtered when the actor's permissions are unknown
 * (the server is the authority and answers 403).
 */
export function assignableRoleSlugs(
  roles: Array<{ slug: string; permissions?: string[] }>,
  actorPermissions: string[] | undefined | null,
): string[] {
  if (!Array.isArray(actorPermissions)) return roles.map((r) => r.slug);
  const own = new Set(actorPermissions);
  return roles
    .filter(
      (r) =>
        r.slug === 'ROLE_USER' ||
        !Array.isArray(r.permissions) ||
        r.permissions.every((p) => own.has(p)),
    )
    .map((r) => r.slug);
}

/** Read-only access to the settings area (roles, templates). */
export const SETTINGS_VIEW = 'settings.view';
/** Create/update/delete roles and notification templates (ROLE_ADMIN only). */
export const SETTINGS_MANAGE = 'settings.manage';

/**
 * W6 (SEC-02): platform operator. Needed to write global resources (roles,
 * JWT session, admin translations, notification templates) and for the
 * security log. Never derived from a role name; the server enforces it too.
 */
export const PLATFORM_MANAGE = 'platform.manage';
/** W6: reserved for the upcoming integrations area (no UI yet). */
export const INTEGRATIONS_MANAGE = 'integrations.manage';

/** K7: notes have their own permissions (no longer `dashboard.view`). */
export const NOTES_VIEW = 'notes.view';
export const NOTES_MANAGE = 'notes.manage';
/** K7: Wish Search (web only for now). */
export const WISH_VIEW = 'wish.view';
/** K8: viewing lists and ticking products off. */
export const SHOPPING_VIEW = 'shopping.view';
/** Creating, renaming, sharing and deleting lists and products. */
export const SHOPPING_MANAGE = 'shopping.manage';
