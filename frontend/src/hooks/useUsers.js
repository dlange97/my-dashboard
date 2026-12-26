import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "../api/api";
import { useAuth } from "../context/AuthContext";

export const USERS_PER_PAGE = 20;

/** K3 envelope or legacy array → { items, pagination }. */
function normalizePage(data, page) {
  if (Array.isArray(data)) {
    return { items: data, pagination: { page, perPage: data.length, total: data.length, totalPages: 1 } };
  }
  const items = Array.isArray(data?.items) ? data.items : [];
  const p = data?.pagination ?? {};
  return {
    items,
    pagination: {
      page: Number(p.page ?? page),
      perPage: Number(p.perPage ?? USERS_PER_PAGE),
      total: Number(p.total ?? items.length),
      totalPages: Math.max(1, Number(p.totalPages ?? 1)),
    },
  };
}

/**
 * @typedef {import("../api/api").ApiUserListItem} ApiUserListItem
 * @typedef {import("../api/api").ApiPagination} ApiPagination
 * @param {{ page?: number, search?: string, role?: string, status?: string }} filters
 * @returns {import("@tanstack/react-query").UseQueryResult<{ items: ApiUserListItem[], pagination: ApiPagination }>}
 */
export function useUsersQuery({ page = 1, search = "", role = "", status = "" }) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["users", user?.instanceId ?? null, { page, search, role, status }],
    queryFn: async () => normalizePage(await api.getUsers({ page, perPage: USERS_PER_PAGE, search, role, status }), page),
    enabled: Boolean(user?.instanceId),
    placeholderData: keepPreviousData,
  });
}

export function useUserQuery(userId) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["users", user?.instanceId ?? null, "detail", String(userId)],
    queryFn: () => api.getUserById(userId),
    enabled: Boolean(user?.instanceId && userId),
  });
}

/** Create (invite) / update / deactivate; each invalidates the users cache. */
export function useUserMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["users"] });
  const create = useMutation({ mutationFn: (payload) => api.createUser(payload), onSuccess: invalidate });
  const update = useMutation({ mutationFn: ({ id, payload }) => api.updateUser(id, payload), onSuccess: invalidate });
  const deactivate = useMutation({ mutationFn: (id) => api.deleteUser(id), onSuccess: invalidate });
  const resend = useMutation({ mutationFn: (id) => api.resendInvite(id) });
  return { create, update, deactivate, resend };
}

/** Pending access requests (banner on the users page); `enabled` = users.create or users.assign_roles. */
export function useAccessRequestCount(enabled) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["access-requests-count", user?.instanceId ?? null],
    queryFn: async () => Number((await api.getAccessRequestCount())?.pending ?? 0) || 0,
    enabled: Boolean(enabled && user?.instanceId),
    staleTime: 60_000,
    retry: false,
  });
}

/** Role slugs offered in forms (GET /auth/settings/access → roles). */
export function useRoleOptions(enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["access-settings", user?.instanceId ?? null],
    queryFn: () => api.getAccessSettings(),
    enabled: Boolean(enabled && user?.instanceId),
    select: (data) => {
      if (Array.isArray(data?.roleDefinitions) && data.roleDefinitions.length) {
        return data.roleDefinitions.map((role) => ({ value: role.slug, label: role.name, permissions: role.permissions }));
      }
      return (Array.isArray(data?.roles) && data.roles.length ? data.roles : ["ROLE_USER"]).map((slug) => ({ value: slug, label: slug }));
    },
  });
}
