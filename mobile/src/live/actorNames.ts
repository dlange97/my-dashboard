// K30: the envelope carries only `actorId`; the name comes from GET /auth/users/options with this user's own
// authorization, cached in memory per instance. Unknown actor (not among the first 100): no name.
import api from "../api/api";

const cache = new Map<string, Promise<Map<string, string>>>();

export function actorName(instanceId: string, actorId: string): Promise<string | null> {
  let names = cache.get(instanceId);
  if (!names) {
    names = api.getShareableUsers({ page: 1, perPage: 100 }).then((data) => {
      const out = new Map<string, string>();
      for (const user of Array.isArray(data) ? data : (data?.items ?? [])) {
        const name = [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.email;
        if (name) out.set(user.id, name);
      }
      return out;
    });
    names.catch(() => cache.delete(instanceId));
    cache.set(instanceId, names);
  }
  return names.then((map) => map.get(actorId) ?? null).catch(() => null);
}

export function clearActorNames(): void {
  cache.clear();
}
