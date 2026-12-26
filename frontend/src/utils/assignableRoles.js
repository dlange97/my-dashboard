export const DEFAULT_ROLE = "ROLE_USER";

/**
 * W6 (SEC-01): the server refuses to grant a role with more permissions than
 * the actor holds (403). The UI only offers the roles the actor can grant:
 * those whose `permissions` are a subset of the actor's. Options without a
 * `permissions` list (e.g. plain slugs) and the default role are always
 * kept, and nothing is filtered when the actor's permissions are unknown
 * (the server stays the authority and a 403 is mapped to a friendly text).
 */
export function assignableRoleOptions(options, actorPermissions) {
  const list = Array.isArray(options) ? options : [];
  if (!Array.isArray(actorPermissions)) return list;
  const own = new Set(actorPermissions);
  return list.filter(
    (option) =>
      option.value === DEFAULT_ROLE ||
      !Array.isArray(option.permissions) ||
      option.permissions.every((permission) => own.has(permission)),
  );
}
