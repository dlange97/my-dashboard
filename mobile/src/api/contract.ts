/**
 * Types generated from the backend OpenAPI specs (`npm run gen:api`, files in
 * ./generated). Only DTOs whose shape the client sends or reads directly are
 * re-exported here; the screens keep their own view models in ../types.
 */
import type { components as AuthSchemas, operations as AuthOperations } from "./generated/auth";
import type { components as DashboardSchemas } from "./generated/dashboard";
import type { components as EventsSchemas } from "./generated/events";

export type ProblemDetails = AuthSchemas["schemas"]["Problem"];
export type ApiViolation = AuthSchemas["schemas"]["Violation"];

/** POST /auth/request-access (K9: `subdomain` is required on mobile, no host subdomain). */
export type RequestAccessPayload = AuthSchemas["schemas"]["RequestAccessInput"];
/** PATCH /dashboard/shopping-lists/{listId}/products/{productId} */
export type ProductUpdatePayload = DashboardSchemas["schemas"]["ProductUpdateInput"];

/** Category keys of a shopping product (single source of truth: the OpenAPI enum). */
export type ShoppingCategoryKey = NonNullable<DashboardSchemas["schemas"]["ProductView"]["category"]>;
/** POST /dashboard/shopping-lists/suggest-category (needs shopping.manage). */
export type SuggestCategoryResponse = DashboardSchemas["schemas"]["SuggestCategoryView"];

/** Account status as served by `/auth/users` (also the `?status=` filter). */
export type UserStatus = NonNullable<
  NonNullable<AuthOperations["get_auth_manage_users_list"]["parameters"]["query"]>["status"]
>;

/** GET /events/geocode/search and /reverse (G1 proxy, needs events.manage). */
export type GeocodeItem = EventsSchemas["schemas"]["GeocodeItemView"];
export type GeocodeSearchResponse = EventsSchemas["schemas"]["GeocodeSearchView"];
export type GeocodeReverseResponse = EventsSchemas["schemas"]["GeocodeReverseView"];
