// ── User & Auth ─────────────────────────────────────────────────────────

export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  roles: string[];
  status: string;
  language: string;
  dashboardLayout: Record<string, unknown> | null;
  permissions: string[];
  /** Set only when the user belongs to exactly one instance (K1/K4). */
  instanceId: string | null;
  /** Instance ids the user belongs to (K4); X-Instance-Id must be one of them. */
  instances?: string[];
}

/** GET /auth/my-instances */
export interface Instance {
  id: string;
  name: string;
  subdomain: string;
  /** Legacy name of `subdomain` (older auth-service builds). */
  slug?: string;
}

/**
 * POST /auth/login and POST /auth/token/refresh for `X-Client-Type: mobile`
 * (contract K1): `{ user, token, refresh_token }`.
 */
export interface LoginResponse {
  token: string;
  refresh_token?: string;
  user?: Partial<User>;
  /** ISO end of the refresh token (absolute session end), retention of the offline store. */
  refreshExpiresAt?: string;
  /** Legacy top-level copy of `user.instanceId`. */
  instanceId?: string | null;
}

/** POST /auth/checkout/{hash} */
export interface CheckoutResponse {
  message: string;
  instanceId: string;
  subdomain: string;
  token: string;
  refresh_token?: string;
  user?: Partial<User>;
}

/** POST /auth/users, PATCH /auth/users/{id} */
export interface UserMutationResponse {
  message: string;
  user: User;
  inviteRequested?: boolean;
  inviteReference?: string | null;
  inviteNotificationSent?: boolean;
}

/** GET /auth/settings/access */
export interface AccessSettingsResponse {
  roles: string[];
  permissions: string[];
  rolePermissions: Record<string, string[]>;
  roleDefinitions?: RoleDefinition[];
}

// ── Todos ───────────────────────────────────────────────────────────────

export interface TodoItem {
  id: string;
  text: string;
  done: boolean;
  dueDate: string | null;
  ownerId: string;
  createdBy?: string;
  createdAt: string;
  sharedWithUserIds?: string[];
  /** K6: set only on items returned by `?trash=1`. */
  deletedAt?: string | null;
}

// ── Shopping ────────────────────────────────────────────────────────────

/** Product as serialized by dashboard-service (`serializeProduct`). */
export interface ShoppingListProduct {
  id: string;
  name: string;
  qty: number | null;
  weight: string | null;
  /** A category key (see utils/shoppingCategories) or null; never trusted as free text. */
  category: string | null;
  /** K8: toggled with PATCH …/products/{id}/bought (needs shopping.view). */
  bought: boolean;
  position?: number;
}

export interface ShoppingList {
  id: string;
  name: string;
  status: string;
  ownerId: string;
  sharedWithUserIds?: string[];
  products: ShoppingListProduct[];
  /** Order of the category groups; null/absent = the default order. */
  categoryOrder?: string[] | null;
  createdAt: string;
  deletedAt?: string | null;
}

// ── Notes ───────────────────────────────────────────────────────────────

export interface Note {
  id: number;
  title: string;
  content: string;
  color?: string;
  ownerId: string;
  sharedWithUserIds?: string[];
  createdAt: string;
  updatedAt?: string;
  deletedAt?: string | null;
}

// ── Events ──────────────────────────────────────────────────────────────

export interface EventLocation {
  lat: number;
  lon: number;
  display_name?: string;
}

export interface AppEvent {
  id: string;
  title: string;
  description: string;
  startAt: string;
  endAt: string | null;
  location: EventLocation | null;
  ownerId: string;
  sharedWithUserIds?: string[];
  deletedAt?: string | null;
}

export interface MapRoute {
  id: string;
  name: string;
  eventId: string | null;
  color?: string;
  /** GeoJSON object as stored/returned by the backend (FeatureCollection or Feature with LineString geometry). */
  geoJson?: Record<string, unknown>;
  /** Legacy flat coordinate array — used in tests and older API versions. Falls back when geoJson is absent. */
  coordinates?: Array<{ lat: number; lng: number }>;
}

export interface MapPoint {
  id: string;
  name: string;
  description: string;
  lat: number;
  lon: number;
}

// ── Notifications ───────────────────────────────────────────────────────

export interface InboxNotification {
  id: string;
  type?: string;
  title: string;
  body: string;
  isRead?: boolean;
  payload?: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export interface InboxResponse {
  items: InboxNotification[];
  unreadCount: number;
}

// ── Roles & Settings ────────────────────────────────────────────────────

export interface RoleDefinition {
  id: string;
  name: string;
  slug: string;
  permissions: string[];
  isSystem: boolean;
  assignedUsersCount: number;
}

export interface JwtSessionSetting {
  id: number;
  name: string;
  ttlSeconds: number;
  ttlDays: number;
  createdAt?: string | null;
  updatedAt?: string | null;
}

/** Body of POST/PATCH /auth/settings/jwt-session — either ttlSeconds or ttlDays. */
export interface JwtSessionSettingPayload {
  name?: string;
  ttlSeconds?: number;
  ttlDays?: number;
}

export interface NotificationChannelConfig {
  enabled: boolean;
  title: string;
  body: string;
}

export interface NotificationTemplate {
  key: string;
  channels: {
    inbox: NotificationChannelConfig;
    email: NotificationChannelConfig;
    push: NotificationChannelConfig;
  };
  updatedAt?: string | null;
}

/** Flat body of PUT /notification/settings/template(s)/... */
export interface NotificationTemplateUpdatePayload {
  inboxEnabled: boolean;
  inboxTitle: string;
  inboxBody: string;
  emailEnabled: boolean;
  emailTitle: string;
  emailBody: string;
  pushEnabled: boolean;
  pushTitle: string;
  pushBody: string;
}

// ── Translations ────────────────────────────────────────────────────────

export interface TranslationEntry {
  translationKey: string;
  values: Record<string, string>;
}

// ── API Pagination ──────────────────────────────────────────────────────

export interface Pagination {
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
}

/** Paginated list shape (contract K3, already used by /auth/users). */
export interface PaginatedResponse<T> {
  items: T[];
  pagination: Pagination;
}

export interface ShareableUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
}

// ── Trash (K6) ──────────────────────────────────────────────────────────

/** Resources with soft delete: DELETE → trash, POST …/{id}/restore, GET …?trash=1. */
export type TrashResource = 'notes' | 'todos' | 'shoppingLists' | 'events';
