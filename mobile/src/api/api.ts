import axios, {
  AxiosError,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from "axios";
import type {
  AccessSettingsResponse,
  CheckoutResponse,
  LoginResponse,
  User,
  TodoItem,
  ShoppingList,
  ShoppingListProduct,
  TrashResource,
  AppEvent,
  MapRoute,
  MapPoint,
  Note,
  InboxResponse,
  InboxNotification,
  RoleDefinition,
  JwtSessionSetting,
  JwtSessionSettingPayload,
  NotificationTemplate,
  NotificationTemplateUpdatePayload,
  TranslationEntry,
  PaginatedResponse,
  ShareableUser,
  Instance,
  UserMutationResponse,
} from "../types";
import {
  ApiError,
  NETWORK_ERROR_MESSAGE,
  isInstanceSelectionError,
  parseApiError,
} from "./errors";
import type {
  GeocodeReverseResponse,
  GeocodeSearchResponse,
  ProductUpdatePayload,
  RequestAccessPayload,
  ShoppingCategoryKey,
  SuggestCategoryResponse,
  UserStatus,
} from "./contract";
import Constants from "expo-constants";
import {
  getSession,
  hydrateSession,
  noteRefreshFailure,
  refreshPaused,
  sessionEpoch,
  sessionUserId,
  setTokens,
} from "./session";
import { CLIENT_ORIGIN_HEADER, clientOriginId, sendsClientOrigin } from "../live/originId";

export { ApiError, API_CODES } from "./errors";

/** POST /auth/live/token for `X-Client-Type: mobile`. */
export interface LiveTokenResponse {
  hubUrl: string;
  expiresAt: string;
  topics: string[];
  token?: string;
}

// Base URL is configurable via env; set EXPO_PUBLIC_API_URL in .env
const API_BASE = (process.env.EXPO_PUBLIC_API_URL ?? "").replace(/\/$/, "");

/** The API origin and prefix; the live hub lives under it (SR-L43). */
export function apiBaseUrl(): string {
  return API_BASE;
}

export const CLIENT_TYPE_HEADER = "X-Client-Type";
export const CLIENT_VERSION_HEADER = "X-Client-Version";
/** MAJOR.MINOR.PATCH of this build (app.json `version`); lets the server answer 426 client_outdated. */
export const APP_VERSION: string = (() => {
  const version = Constants.expoConfig?.version;
  return typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version) ? version : "0.0.0";
})();
/** Code of the ApiError thrown (nothing sent) when a scoped request no longer matches the session (C37). */
export const SCOPE_CHANGED = "scope_changed";

/**
 * C37: the user and instance a request is about. The request is refused before it is sent when the access
 * token was issued to another user, or (`requireActive`) when the active instance is no longer this one.
 * `X-Instance-Id` is always the scope's instance, never the stored one.
 */
export interface RequestScope {
  userId: string;
  instanceId: string;
  /** Screens (trash, share) require the active instance; the sync engine may send another scope's queue. */
  requireActive?: boolean;
}
export const REFRESH_PATH = "/auth/token/refresh";
const NO_REFRESH_PATHS = ["/auth/login", REFRESH_PATH, "/auth/logout"];

type RetriableConfig = InternalAxiosRequestConfig & {
  _retried?: boolean;
  expectScope?: RequestScope;
  /** L3-02: the session the request was sent in. */
  sessionEpoch?: number;
};

const client = axios.create({
  baseURL: API_BASE,
  headers: {
    "Content-Type": "application/json",
    // Tells auth-service to return tokens in the body (contract K1).
    [CLIENT_TYPE_HEADER]: "mobile",
    [CLIENT_VERSION_HEADER]: APP_VERSION,
  },
  timeout: 15000,
});

// ── Request interceptor: attach auth headers from memory ────────────────

export async function attachSessionHeaders(
  config: InternalAxiosRequestConfig,
): Promise<InternalAxiosRequestConfig> {
  // SecureStore is read once; afterwards this resolves from memory.
  const { accessToken, instanceId } = await hydrateSession();
  (config as RetriableConfig).sessionEpoch = sessionEpoch();
  config.headers[CLIENT_TYPE_HEADER] = "mobile";
  // SR-L16: our own writes carry this process's random id, so their echo is recognised (AC-8).
  if (sendsClientOrigin(config.method, config.url)) {
    config.headers[CLIENT_ORIGIN_HEADER] = clientOriginId();
  }
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  const scope = (config as RetriableConfig).expectScope;
  if (scope) {
    // Checked again on the retry after a refresh: the session may have changed meanwhile.
    const tokenUser = sessionUserId();
    if (
      !scope.userId ||
      !scope.instanceId ||
      tokenUser !== scope.userId ||
      (scope.requireActive && instanceId !== scope.instanceId)
    ) {
      throw new ApiError({ status: 0, code: SCOPE_CHANGED, message: "The session changed." });
    }
    config.headers["X-Instance-Id"] = scope.instanceId;
    return config;
  }
  if (instanceId) {
    config.headers["X-Instance-Id"] = instanceId;
  }
  return config;
}

client.interceptors.request.use(attachSessionHeaders);

// ── Session expiry callback (set by AuthContext) ────────────────────────

let onSessionExpired: (() => void) | null = null;

export function setOnSessionExpired(cb: (() => void) | null) {
  onSessionExpired = cb;
}

function notifySessionExpired() {
  onSessionExpired?.();
}

function pathOf(url: string | undefined): string {
  return (url ?? "").replace(API_BASE, "").split("?")[0];
}

// ── Single-flight refresh (contract K1) ─────────────────────────────────

/**
 * ok        - a new access token was stored;
 * rejected  - the server answered 401 to the refresh token, or there is none: the
 *             session is really over (same rule as the web client);
 * transient - anything else (network error, timeout, any other status, e.g. a 403
 *             or 404 from a proxy or a bad deployment): tokens are kept, retry later.
 *             Also the answer to a refresh whose session ended while it was in flight.
 */
export type RefreshOutcome = "ok" | "rejected" | "transient";

/** One request per session epoch: a new session never waits for the old one's refresh. */
let refreshInFlight: { epoch: number; promise: Promise<RefreshOutcome> } | null = null;

function isRejection(error: unknown): boolean {
  // L3-01: ending the session wipes unsent offline changes, so only 401 counts.
  return (error as AxiosError)?.response?.status === 401;
}

async function runRefresh(epoch: number): Promise<RefreshOutcome> {
  const { refreshToken } = await hydrateSession();
  if (epoch !== sessionEpoch()) return "transient";
  if (!refreshToken) return "rejected";
  // L2W-02: after a transient failure the next refresh waits (backoff / Retry-After); nothing is wiped.
  if (refreshPaused()) return "transient";
  try {
    const resp = await client.post<LoginResponse>(REFRESH_PATH, {
      refresh_token: refreshToken,
    });
    // L3-02: signed out (or in again) meanwhile: the answer belongs to nobody now.
    if (epoch !== sessionEpoch()) return "transient";
    const token = resp?.data?.token;
    if (!token) return "transient";
    await setTokens(token, resp.data.refresh_token ?? refreshToken);
    return "ok";
  } catch (error) {
    if (epoch !== sessionEpoch()) return "transient";
    if (isRejection(error)) return "rejected";
    const headers = (error as AxiosError)?.response?.headers as Record<string, unknown> | undefined;
    noteRefreshFailure(headers?.["retry-after"]);
    return "transient";
  }
}

/**
 * POST /auth/token/refresh with `{ refresh_token }`. Concurrent callers share
 * one request. The session is dropped by callers only on "rejected"; a flaky
 * network or a 5xx must not end it.
 */
export function refreshSessionOutcome(): Promise<RefreshOutcome> {
  const epoch = sessionEpoch();
  if (refreshInFlight?.epoch !== epoch) {
    const run = { epoch, promise: runRefresh(epoch) };
    refreshInFlight = run;
    const release = () => {
      if (refreshInFlight === run) refreshInFlight = null;
    };
    run.promise.then(release, release);
  }
  return refreshInFlight.promise;
}

/** Boolean form: true only when a new access token was stored. */
export async function refreshSession(): Promise<boolean> {
  return (await refreshSessionOutcome()) === "ok";
}

let onRateLimited: ((retryAfter: unknown) => void) | null = null;

/** Set by the live updates: a 429 on a read pauses their refetches. */
export function setOnRateLimited(cb: ((retryAfter: unknown) => void) | null) {
  onRateLimited = cb;
}

// ── Instance selection lost (contract K4) ───────────────────────────────

let onInstanceInvalid: (() => void) | null = null;

/**
 * Called when the API answers 403 `instance_access_denied`, 400
 * `instance_required` or 401 `instance_membership_missing`. AuthContext reloads the
 * membership and sends the user to the instance picker.
 */
export function setOnInstanceInvalid(cb: (() => void) | null) {
  onInstanceInvalid = cb;
}

function bearerOf(config: InternalAxiosRequestConfig): string | null {
  const header = config.headers?.Authorization;
  return typeof header === "string" && header.startsWith("Bearer ")
    ? header.slice(7)
    : null;
}

/**
 * 401 → one shared refresh → retry the request once. When the refresh fails
 * or the retry is still 401, the session-expired callback fires.
 * K4 instance errors (403/400) notify AuthContext and are rethrown.
 */
export async function handleResponseError(error: unknown): Promise<AxiosResponse> {
  const axiosError = error as AxiosError;
  const config = axiosError?.config as RetriableConfig | undefined;
  const status = axiosError?.response?.status;

  // L2W-04: a rate-limited read pauses the live refetches for its Retry-After.
  if (status === 429 && config?.method?.toLowerCase() === "get") {
    onRateLimited?.((axiosError.response?.headers as Record<string, unknown> | undefined)?.["retry-after"]);
  }

  // K4/F1b: 403 instance_access_denied, 400 instance_required and (a token
  // without an instance) 401 instance_membership_missing. A refresh cannot fix
  // the 401 variant, so it is handled before the refresh branch.
  if (
    (status === 403 || status === 400 || status === 401) &&
    isInstanceSelectionError(status, axiosError.response?.data)
  ) {
    // A scoped (sync) request about ANOTHER instance must not send the active session to the picker:
    // the sync engine handles that instance itself (wipe of that scope only).
    const scope = config?.expectScope;
    if (!scope || scope.instanceId === getSession().instanceId) onInstanceInvalid?.();
    throw error;
  }

  if (
    status !== 401 ||
    !config ||
    NO_REFRESH_PATHS.includes(pathOf(config.url))
  ) {
    throw error;
  }
  // L3-02: a late 401 of an ended session must not end or borrow the current one.
  const epoch = config.sessionEpoch ?? sessionEpoch();
  if (epoch !== sessionEpoch()) {
    throw error;
  }
  if (config._retried) {
    notifySessionExpired();
    throw error;
  }

  // The refresh token is single-use (no grace period, reuse revokes the whole
  // family). A request that was sent with an access token that has already
  // been replaced by a finished refresh is retried with the new one instead
  // of starting a second refresh.
  const sentWith = bearerOf(config);
  const current = getSession().accessToken;
  const alreadyRefreshed =
    refreshInFlight?.epoch !== epoch && !!current && !!sentWith && sentWith !== current;

  const outcome: RefreshOutcome = alreadyRefreshed ? "ok" : await refreshSessionOutcome();
  if (epoch !== sessionEpoch()) {
    throw error;
  }
  if (outcome === "transient") {
    // Keep the session: this request fails now, a later one can refresh again.
    throw error;
  }
  if (outcome !== "ok") {
    notifySessionExpired();
    throw error;
  }

  config._retried = true;
  const { accessToken } = getSession();
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return client.request(config);
}

client.interceptors.response.use((resp) => resp, handleResponseError);

/** K6: base path per soft-deletable resource. */
export const TRASH_PATHS: Record<TrashResource, string> = {
  notes: "/dashboard/notes",
  todos: "/dashboard/todos",
  shoppingLists: "/dashboard/shopping-lists",
  events: "/events",
};

// ── Helpers ─────────────────────────────────────────────────────────────

function extractData<T>(resp: { data: T }): T {
  return resp.data;
}

/** Converts any failure into ApiError. Never exposes the API URL to the UI. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof AxiosError || (error as AxiosError)?.isAxiosError) {
    const axiosError = error as AxiosError;
    if (!axiosError.response) {
      return new ApiError({
        status: 0,
        code: "network_error",
        message: NETWORK_ERROR_MESSAGE,
      });
    }
    return parseApiError(
      axiosError.response.status,
      axiosError.response.data,
      axiosError.response.statusText,
      (axiosError.response.headers as Record<string, unknown> | undefined)?.["retry-after"],
    );
  }
  if (error instanceof Error) {
    return new ApiError({ status: 0, code: "unknown", message: error.message });
  }
  return new ApiError({ status: 0, code: "unknown", message: String(error) });
}

function extractError(error: unknown): never {
  throw toApiError(error);
}

async function get<T>(path: string, config?: { signal?: AbortSignal }): Promise<T> {
  return (config ? client.get<T>(path, config) : client.get<T>(path)).then(extractData).catch(extractError);
}

async function post<T>(path: string, body?: unknown, config?: { signal?: AbortSignal }): Promise<T> {
  return (config ? client.post<T>(path, body, config) : client.post<T>(path, body))
    .then(extractData)
    .catch(extractError);
}

/** C37: request bound to a user and an instance (see RequestScope). */
async function scoped<T>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  scope: RequestScope,
  body?: unknown,
): Promise<T> {
  const config = { method, url: path, data: body, expectScope: scope } as RetriableConfig;
  return client.request<T>(config).then(extractData).catch(extractError);
}

async function put<T>(path: string, body?: unknown): Promise<T> {
  return client.put<T>(path, body).then(extractData).catch(extractError);
}

async function patch<T>(path: string, body?: unknown): Promise<T> {
  return client.patch<T>(path, body).then(extractData).catch(extractError);
}

async function del<T = null>(path: string): Promise<T> {
  return client.delete<T>(path).then(extractData).catch(extractError);
}

export type PublicTranslationsResult =
  | { notModified: true }
  | { notModified?: false; data: Record<string, string>; etag: string | null };

/** GET /translation/public/{locale}: bare request, no JWT and no X-Instance-Id. */
export async function getPublicTranslations(
  locale: string,
  etag: string | null = null,
): Promise<PublicTranslationsResult | null> {
  try {
    const resp = await axios.get<Record<string, string>>(
      `${API_BASE}/translation/public/${encodeURIComponent(locale)}`,
      {
        headers: etag ? { "If-None-Match": etag } : {},
        timeout: 15000,
        validateStatus: (status) => (status >= 200 && status < 300) || status === 304,
      },
    );
    if (resp.status === 304) return { notModified: true };
    const data = resp.data;
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    const headers = resp.headers as Record<string, unknown> | undefined;
    const header = headers?.etag ?? (headers as { get?: (n: string) => unknown })?.get?.("etag");
    return { data, etag: typeof header === "string" ? header : null };
  } catch {
    return null;
  }
}

// ── Endpoints ───────────────────────────────────────────────────────────

export const api = {
  // ── Notes ─────────────────────────────────────────────────────────────

  getNotes: () => get<Note[]>("/dashboard/notes"),
  createNote: (payload: { title: string; content: string; color?: string }) =>
    post<Note>("/dashboard/notes", payload),
  updateNote: (
    id: number,
    payload: { title?: string; content?: string; color?: string },
  ) => patch<Note>(`/dashboard/notes/${id}`, payload),
  deleteNote: (id: number) => del(`/dashboard/notes/${id}`),
  shareNote: (id: number, userId: string) =>
    post<Note>(`/dashboard/notes/${id}/share`, { userId }),
  unshareNote: (id: number, userId: string) =>
    del(`/dashboard/notes/${id}/share/${encodeURIComponent(userId)}`),

  getLists: () => get<ShoppingList[]>("/dashboard/shopping-lists"),
  createList: (payload: { name: string }) =>
    post<ShoppingList>("/dashboard/shopping-lists", payload),
  updateList: (id: string, payload: { name: string }) =>
    put<ShoppingList>(`/dashboard/shopping-lists/${id}`, payload),
  updateListStatus: (id: string, status: string) =>
    patch<ShoppingList>(`/dashboard/shopping-lists/${id}/status`, { status }),
  deleteList: (id: string) => del(`/dashboard/shopping-lists/${id}`),
  shareList: (id: string, userId: string) =>
    post<ShoppingList>(`/dashboard/shopping-lists/${id}/share`, { userId }),
  unshareList: (id: string, userId: string) =>
    del(`/dashboard/shopping-lists/${id}/share/${encodeURIComponent(userId)}`),
  /** Returns the created product (201), not the list. */
  addProduct: (
    listId: string,
    product: {
      name: string;
      qty?: number;
      weight?: string | null;
      /** A category key or null (never an empty string); the server does not fill it in. */
      category?: ShoppingCategoryKey | null;
    },
  ) =>
    post<ShoppingListProduct>(`/dashboard/shopping-lists/${listId}/products`, product),
  /**
   * Category hint for a product name (needs shopping.manage; 60/min per user).
   * The name travels only in the body; pass a signal to cancel a superseded request.
   */
  suggestCategory: (name: string, signal?: AbortSignal) =>
    post<SuggestCategoryResponse>(
      "/dashboard/shopping-lists/suggest-category",
      { name },
      signal ? { signal } : undefined,
    ),
  /** PATCH semantics: only `categoryOrder` changes; null or [] resets the default order. */
  updateListCategoryOrder: (id: string, categoryOrder: ShoppingCategoryKey[] | null) =>
    patch<ShoppingList>(`/dashboard/shopping-lists/${id}`, { categoryOrder }),
  /** Partial update (PATCH semantics): only the sent fields change. */
  updateProduct: (listId: string, productId: string, payload: ProductUpdatePayload) =>
    patch<ShoppingListProduct>(
      `/dashboard/shopping-lists/${listId}/products/${productId}`,
      payload,
    ),
  removeProduct: (listId: string, productId: string) =>
    del(`/dashboard/shopping-lists/${listId}/products/${productId}`),
  /** K8: the only product mutation allowed with `shopping.view`. */
  setProductBought: (listId: string, productId: string, bought: boolean) =>
    patch<ShoppingListProduct>(
      `/dashboard/shopping-lists/${listId}/products/${productId}/bought`,
      { bought },
    ),

  // ── Trash (K6) ─────────────────────────────────────────────────────

  /** Items of the current user in the trash (30 days), K3 envelope. */
  getTrash: <T>(resource: TrashResource, page = 1, perPage = 50) =>
    get<PaginatedResponse<T>>(
      `${TRASH_PATHS[resource]}?trash=1&page=${page}&perPage=${perPage}`,
    ),
  /** 200 with the restored item; 404 when it is not in the trash. */
  restoreItem: <T>(resource: TrashResource, id: string | number) =>
    post<T>(`${TRASH_PATHS[resource]}/${id}/restore`),

  // ── Todos ───────────────────────────────────────────────────────────

  getTodos: () => get<TodoItem[]>("/dashboard/todos"),
  createTodo: (payload: { text: string; dueDate?: string | null }) =>
    post<TodoItem>("/dashboard/todos", payload),
  toggleTodo: (id: string) => patch<TodoItem>(`/dashboard/todos/${id}/toggle`),
  updateTodo: (id: string, payload: Partial<TodoItem>) =>
    patch<TodoItem>(`/dashboard/todos/${id}`, payload),
  deleteTodo: (id: string) => del(`/dashboard/todos/${id}`),
  shareTodo: (id: string, userId: string) =>
    post<TodoItem>(`/dashboard/todos/${id}/share`, { userId }),
  unshareTodo: (id: string, userId: string) =>
    del(`/dashboard/todos/${id}/share/${encodeURIComponent(userId)}`),

  // ── Events ──────────────────────────────────────────────────────────

  getEvents: () => get<AppEvent[]>("/events"),
  createEvent: (payload: Partial<AppEvent>) =>
    post<AppEvent>("/events", payload),
  updateEvent: (id: string, payload: Partial<AppEvent>) =>
    put<AppEvent>(`/events/${id}`, payload),
  deleteEvent: (id: string) => del(`/events/${id}`),
  shareEvent: (id: string, userId: string) =>
    post<AppEvent>(`/events/${id}/share`, { userId }),
  unshareEvent: (id: string, userId: string) =>
    del(`/events/${id}/share/${encodeURIComponent(userId)}`),

  // ── Geocoding (G1 proxy, needs events.manage) ─────────────────────

  /**
   * Address suggestions. `q` must already be normalised and at most 100
   * characters (see utils/geocoding); the text travels only to our server.
   * Pass a signal to cancel a superseded request.
   */
  geocodeSearch: (
    params: { q: string; lang?: "pl" | "en"; lat?: number; lon?: number },
    signal?: AbortSignal,
  ) => {
    const p = new URLSearchParams();
    p.set("q", params.q);
    if (params.lang) p.set("lang", params.lang);
    if (params.lat != null && params.lon != null) {
      p.set("lat", params.lat.toFixed(2));
      p.set("lon", params.lon.toFixed(2));
    }
    return get<GeocodeSearchResponse>(`/events/geocode/search?${p.toString()}`, signal ? { signal } : undefined);
  },
  /** Place at a point (`item: null` when nothing is near). */
  geocodeReverse: (params: { lat: number; lon: number; lang?: "pl" | "en" }, signal?: AbortSignal) => {
    const p = new URLSearchParams();
    p.set("lat", params.lat.toFixed(5));
    p.set("lon", params.lon.toFixed(5));
    if (params.lang) p.set("lang", params.lang);
    return get<GeocodeReverseResponse>(`/events/geocode/reverse?${p.toString()}`, signal ? { signal } : undefined);
  },

  // ── Routes ──────────────────────────────────────────────────────────

  getRoutes: () => get<MapRoute[]>("/events/routes"),
  getRoutesByEvent: (eventId: string) =>
    get<MapRoute[]>(`/events/routes/event/${eventId}`),
  createRoute: (payload: Partial<MapRoute>) =>
    post<MapRoute>("/events/routes", payload),
  updateRoute: (id: string, payload: Partial<MapRoute>) =>
    put<MapRoute>(`/events/routes/${id}`, payload),
  deleteRoute: (id: string) => del(`/events/routes/${id}`),

  // ── Map Points ──────────────────────────────────────────────────────

  getMapPoints: () => get<MapPoint[]>("/events/points"),
  createMapPoint: (payload: Partial<MapPoint>) =>
    post<MapPoint>("/events/points", payload),
  updateMapPoint: (id: string, payload: Partial<MapPoint>) =>
    patch<MapPoint>(`/events/points/${id}`, payload),
  deleteMapPoint: (id: string) => del(`/events/points/${id}`),

  // ── Auth ────────────────────────────────────────────────────────────

  login: (email: string, password: string) =>
    post<LoginResponse>("/auth/login", { email, password }),
  /** Revokes the refresh token server-side (contract K1). */
  logout: () => {
    const { refreshToken } = getSession();
    return post<null>(
      "/auth/logout",
      refreshToken ? { refresh_token: refreshToken } : undefined,
    );
  },
  register: (
    email: string,
    password: string,
    firstName: string,
    lastName: string,
  ) => post("/auth/register", { email, password, firstName, lastName }),
  /**
   * K9: always 202 (also for an unknown subdomain), so the caller must show a
   * neutral message. Mobile has no host subdomain, hence `subdomain` is sent.
   * 422 carries `violations[]` (email, subdomain).
   */
  requestAccess: (payload: RequestAccessPayload) =>
    post<{ message?: string }>("/auth/request-access", payload),
  me: () => get<{ user: User }>("/auth/me"),
  /** Hub subscriber token of a token client: in the body, kept in memory only (never stored or logged). */
  getLiveToken: () => post<LiveTokenResponse>("/auth/live/token"),

  // ── Users ───────────────────────────────────────────────────────────

  getUsers: (
    params: {
      page?: number;
      perPage?: number;
      search?: string;
      /** Server-side filters (W4); an unknown role/status is a 422. */
      role?: string;
      status?: UserStatus;
    } = {},
  ) => {
    const p = new URLSearchParams();
    p.set("page", String(params.page ?? 1));
    p.set("perPage", String(params.perPage ?? 10));
    if (params.role) p.set("role", params.role);
    if (params.status) p.set("status", params.status);
    if (params.search?.trim()) p.set("search", params.search.trim());
    return get<PaginatedResponse<User>>(`/auth/users?${p.toString()}`);
  },
  getShareableUsers: (
    params: { page?: number; perPage?: number; search?: string } = {},
  ) => {
    const p = new URLSearchParams();
    p.set("page", String(params.page ?? 1));
    p.set("perPage", String(params.perPage ?? 25));
    if (params.search?.trim()) p.set("search", params.search.trim());
    return get<PaginatedResponse<ShareableUser> | ShareableUser[]>(
      `/auth/users/options?${p.toString()}`,
    );
  },
  /** Share candidates of the scope's (active) instance (checklists). */
  getShareableUsersIn: (
    scope: RequestScope,
    params: { page?: number; perPage?: number; search?: string } = {},
  ) => {
    const p = new URLSearchParams();
    p.set("page", String(params.page ?? 1));
    p.set("perPage", String(params.perPage ?? 25));
    if (params.search?.trim()) p.set("search", params.search.trim());
    return scoped<PaginatedResponse<ShareableUser> | ShareableUser[]>(
      "GET",
      `/auth/users/options?${p.toString()}`,
      { ...scope, requireActive: true },
    );
  },
  getUserById: (userId: string) => get<User>(`/auth/users/${userId}`),
  createUser: (payload: Record<string, unknown>) =>
    post<UserMutationResponse>("/auth/users", payload),
  updateUser: (userId: string, payload: Record<string, unknown>) =>
    patch<UserMutationResponse>(`/auth/users/${userId}`, payload),
  deleteUser: (userId: string) => del(`/auth/users/${userId}`),
  /**
   * Issues the invitation again for a user with status `invited`.
   * 409 when the status differs, 429 after 3 per hour (see `retryAfter`).
   */
  resendInvite: (userId: string) =>
    post<{ message?: string; inviteReference?: string; inviteNotificationSent?: boolean }>(
      `/auth/users/${userId}/invite/resend`,
    ),
  /** `{ pending }` – needs users.create or users.assign_roles. */
  getAccessRequestCount: () =>
    get<{ pending: number }>("/auth/access-requests/count"),
  assignUserRole: (userId: string, role: string) =>
    patch(`/auth/users/${userId}/role`, { role }),

  // ── Access Settings ─────────────────────────────────────────────────

  getAccessSettings: () =>
    get<AccessSettingsResponse>("/auth/settings/access"),
  getJwtSessionSettings: () =>
    get<JwtSessionSetting[]>("/auth/settings/jwt-session"),
  getJwtSessionSetting: (id: number) =>
    get<JwtSessionSetting>(`/auth/settings/jwt-session/${id}`),
  createJwtSessionSetting: (payload: JwtSessionSettingPayload) =>
    post<JwtSessionSetting>("/auth/settings/jwt-session", payload),
  updateJwtSessionSetting: (id: number, payload: JwtSessionSettingPayload) =>
    patch<JwtSessionSetting>(`/auth/settings/jwt-session/${id}`, payload),
  deleteJwtSessionSetting: (id: number) =>
    del(`/auth/settings/jwt-session/${id}`),

  // ── Roles ───────────────────────────────────────────────────────────

  getRoles: () => get<RoleDefinition[]>("/auth/roles"),
  createRole: (payload: Partial<RoleDefinition>) =>
    post<RoleDefinition>("/auth/roles", payload),
  updateRole: (id: string, payload: Partial<RoleDefinition>) =>
    put<RoleDefinition>(`/auth/roles/${id}`, payload),
  deleteRole: (id: string) => del(`/auth/roles/${id}`),

  // ── Notifications ───────────────────────────────────────────────────

  getInboxNotifications: () => get<InboxResponse>("/notification/inbox"),
  clearInboxNotifications: () => del("/notification/inbox"),
  markInboxRead: (notificationId: string) =>
    patch<InboxNotification>(`/notification/inbox/${notificationId}/read`),
  getNotificationTemplate: () =>
    get<NotificationTemplate>("/notification/settings/template/request-access"),
  updateNotificationTemplate: (payload: NotificationTemplateUpdatePayload) =>
    put<NotificationTemplate>(
      "/notification/settings/template/request-access",
      payload,
    ),

  // ── Translations ────────────────────────────────────────────────────

  getTranslations: (locale = "en") =>
    get<Record<string, string>>(`/translation/translations?locale=${locale}`),
  /**
   * Public catalog for screens before login (no JWT, no instance): only
   * `auth.`, `common.`, `login.`, `setPassword.`, `checkout.` keys. Sends
   * `If-None-Match` when an ETag is known; resolves to `notModified` on 304
   * and to null on any failure (callers fall back to bundled text).
   */
  getPublicTranslations: getPublicTranslations,
  getAdminTranslations: () =>
    get<TranslationEntry[]>("/translation/admin/translations"),
  createTranslation: (payload: {
    key: string;
    values: Record<string, string>;
  }) => post<TranslationEntry>("/translation/admin/translations", payload),
  updateTranslation: (
    translationKey: string,
    payload: { values: Record<string, string> },
  ) =>
    put<TranslationEntry>(
      `/translation/admin/translations/${encodeURIComponent(translationKey)}`,
      payload,
    ),
  deleteTranslation: (translationKey: string) =>
    del(
      `/translation/admin/translations/${encodeURIComponent(translationKey)}`,
    ),

  // ── User profile ────────────────────────────────────────────────────

  updateMyLanguage: (language: string) => patch("/auth/me", { language }),
  updateMyDashboardLayout: (dashboardLayout: Record<string, unknown>) =>
    patch("/auth/me", { dashboardLayout }),

  // ── Instance management ─────────────────────────────────────────────

  resolveInstanceBySubdomain: (subdomain: string) =>
    get<Instance>(
      `/auth/instances/resolve?subdomain=${encodeURIComponent(subdomain)}`,
    ),
  getMyInstances: () => get<Instance[]>("/auth/my-instances"),

  // ── Push tokens (new for mobile) ────────────────────────────────────

  registerPushToken: (token: string, platform: "ios" | "android") =>
    post("/notification/push-tokens", { token, platform }),
  unregisterPushToken: (token: string) =>
    del(`/notification/push-tokens/${encodeURIComponent(token)}`),

  // ── Checkout ────────────────────────────────────────────────────────

  validateCheckout: (hash: string) =>
    get<{ valid: boolean; email?: string; reason?: string }>(
      `/auth/checkout/${hash}/validate`,
    ),
  completeCheckout: (hash: string, payload: Record<string, unknown>) =>
    post<CheckoutResponse>(`/auth/checkout/${hash}`, payload),

  // ── Invite / Set password ───────────────────────────────────────────

  validateInvite: (token: string) =>
    get<{ valid: boolean; email?: string; reason?: string }>(
      `/auth/invite/${encodeURIComponent(token)}/validate`,
    ),
  acceptInvite: (token: string, password: string) =>
    post(`/auth/invite/${encodeURIComponent(token)}`, { password }),
};

// ── Checklists (C-backend): offline sync for an explicit scope (C37), the rest online-only REST ──
const enc = encodeURIComponent;
const CL = "/dashboard/checklists";

export const checklistsApi = {
  sync: (scope: RequestScope, payload: unknown) => scoped<unknown>("POST", `${CL}/sync`, scope, payload),
  changes: (scope: RequestScope, cursor: string | null, limit = 500) => {
    const p = new URLSearchParams({ limit: String(limit) });
    if (cursor !== null && cursor !== undefined) p.set("cursor", String(cursor));
    return scoped<unknown>("GET", `${CL}/changes?${p.toString()}`, scope);
  },
  templateTrash: (scope: RequestScope, page = 1, perPage = 50) =>
    scoped<unknown>("GET", `${CL}/templates?trash=1&page=${page}&perPage=${perPage}`, { ...scope, requireActive: true }),
  runTrash: (scope: RequestScope, page = 1, perPage = 50) =>
    scoped<unknown>("GET", `${CL}/runs?trash=1&page=${page}&perPage=${perPage}`, { ...scope, requireActive: true }),
  restoreTemplate: (scope: RequestScope, id: string) =>
    scoped<unknown>("POST", `${CL}/templates/${enc(id)}/restore`, { ...scope, requireActive: true }),
  restoreRun: (scope: RequestScope, id: string) =>
    scoped<unknown>("POST", `${CL}/runs/${enc(id)}/restore`, { ...scope, requireActive: true }),
  share: (scope: RequestScope, id: string, userId: string) =>
    scoped<unknown>("POST", `${CL}/templates/${enc(id)}/share`, { ...scope, requireActive: true }, { userId }),
  unshare: (scope: RequestScope, id: string, userId: string) =>
    scoped<unknown>("DELETE", `${CL}/templates/${enc(id)}/share/${enc(userId)}`, { ...scope, requireActive: true }),
};

export default api;
