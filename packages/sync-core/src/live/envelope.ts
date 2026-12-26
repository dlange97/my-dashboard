// Client-side validation of a live update envelope (SR-L15, SR-L16, SR-L41). The event is only a hint: nothing
// from it is rendered or written into a cache; it names what to refetch through the authenticated API.
import { utf8Length } from "../batch";

/** E1–E13 (backend `LiveEvent`). E14/E15 do not exist (K34, K35). */
export const LIVE_EVENTS = Object.freeze([
  "ResourceCreated", // E1
  "ResourceUpdated", // E2 (resourceId null = bulk: refetch the view)
  "ResourceDeleted", // E3
  "ResourceRestored", // E4
  "ResourceAccessGranted", // E5
  "ResourceAccessRevoked", // E6
  "ChecklistFeedAdvanced", // E7
  "InboxChanged", // E8
  "ProfileChanged", // E9
  "PermissionsChanged", // E10
  "MembershipChanged", // E11
  "UserDeactivated", // E12
  "InstanceDirectoryChanged", // E13
] as const);
export type LiveEventName = (typeof LIVE_EVENTS)[number];

/** Backend `LiveEnvelope::RESOURCE_TYPES`. */
export const LIVE_RESOURCE_TYPES = Object.freeze([
  "todo",
  "note",
  "shopping-list",
  "checklist",
  "event",
  "map-point",
  "route",
  "inbox",
  "profile",
  "permissions",
  "membership",
  "account",
  "users",
  "access-requests",
] as const);
export type LiveResourceType = (typeof LIVE_RESOURCE_TYPES)[number];

export interface LiveEnvelope {
  v: 1;
  eventId: string;
  event: LiveEventName;
  resourceType: LiveResourceType;
  resourceId: string | null;
  version: number | null;
  instanceId: string | null;
  actorId: string | null;
  occurredAt: string;
  unreadCount?: number;
  originId?: string;
}

export type EnvelopeCheck = { ok: true; envelope: LiveEnvelope } | { ok: false; reason: string };

/** SR-L41: anything larger is dropped before parsing (the server sends at most 512 B). */
export const MAX_ENVELOPE_BYTES = 1024;
/** Backend `LiveTopic::ID_PATTERN`. */
export const LIVE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** Backend `LiveEnvelope::ORIGIN_PATTERN` (SR-L16). */
export const ORIGIN_ID_RE = /^[A-Za-z0-9-]{8,36}$/;
const UUID_ANY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OCCURRED_AT_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
const KEYS = new Set(["v", "eventId", "event", "resourceType", "resourceId", "version", "instanceId", "actorId", "occurredAt", "unreadCount", "originId"]);
const REQUIRED = ["v", "eventId", "event", "resourceType", "resourceId", "version", "instanceId", "actorId", "occurredAt"];
const ACTOR_EVENTS = new Set<string>(["ResourceCreated", "ResourceUpdated", "ResourceDeleted", "ResourceRestored", "ResourceAccessGranted"]);
const EVENTS = new Set<string>(LIVE_EVENTS);
const TYPES = new Set<string>(LIVE_RESOURCE_TYPES);

const nullableId = (value: unknown): boolean => value === null || (typeof value === "string" && LIVE_ID_RE.test(value));

/**
 * Parses and checks the `data:` of one hub update. Never throws: a malformed, oversized or unknown event is
 * `{ ok: false, reason }` (counted by the caller, the stream goes on). The result is a fresh frozen object
 * with only the allowlisted fields.
 */
export function parseLiveEnvelope(data: unknown): EnvelopeCheck {
  if (typeof data !== "string") return { ok: false, reason: "not_text" };
  if (data.length > MAX_ENVELOPE_BYTES || utf8Length(data) > MAX_ENVELOPE_BYTES) return { ok: false, reason: "too_large" };
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    return { ok: false, reason: "not_json" };
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, reason: "not_object" };
  const value = raw as Record<string, unknown>;
  for (const key of Object.keys(value)) if (!KEYS.has(key)) return { ok: false, reason: "unknown_field" };
  for (const key of REQUIRED) if (!Object.prototype.hasOwnProperty.call(value, key)) return { ok: false, reason: `missing_${key}` };
  if (value.v !== 1) return { ok: false, reason: "v" };
  if (typeof value.eventId !== "string" || !UUID_ANY_RE.test(value.eventId)) return { ok: false, reason: "eventId" };
  if (typeof value.event !== "string" || !EVENTS.has(value.event)) return { ok: false, reason: "unknown_event" };
  if (typeof value.resourceType !== "string" || !TYPES.has(value.resourceType)) return { ok: false, reason: "unknown_resource_type" };
  for (const key of ["resourceId", "instanceId", "actorId"]) if (!nullableId(value[key])) return { ok: false, reason: key };
  const version = value.version;
  if (version !== null && !(typeof version === "number" && Number.isSafeInteger(version) && version >= 1)) return { ok: false, reason: "version" };
  if (value.actorId !== null && !ACTOR_EVENTS.has(value.event)) return { ok: false, reason: "actorId" };
  if (typeof value.occurredAt !== "string" || !OCCURRED_AT_RE.test(value.occurredAt)) return { ok: false, reason: "occurredAt" };
  const hasUnread = Object.prototype.hasOwnProperty.call(value, "unreadCount");
  if (hasUnread) {
    const unread = value.unreadCount;
    if (value.event !== "InboxChanged" || !(typeof unread === "number" && Number.isSafeInteger(unread) && unread >= 0)) {
      return { ok: false, reason: "unreadCount" };
    }
  }
  const hasOrigin = Object.prototype.hasOwnProperty.call(value, "originId");
  if (hasOrigin && !(typeof value.originId === "string" && ORIGIN_ID_RE.test(value.originId))) return { ok: false, reason: "originId" };

  const envelope: LiveEnvelope = {
    v: 1,
    eventId: (value.eventId as string).toLowerCase(),
    event: value.event as LiveEventName,
    resourceType: value.resourceType as LiveResourceType,
    resourceId: value.resourceId as string | null,
    version: version as number | null,
    instanceId: value.instanceId as string | null,
    actorId: value.actorId as string | null,
    occurredAt: value.occurredAt,
  };
  if (hasUnread) envelope.unreadCount = value.unreadCount as number;
  if (hasOrigin) envelope.originId = value.originId as string;
  return { ok: true, envelope: Object.freeze(envelope) };
}

/** Topics a subscriber token may carry (backend `LiveTopic`, SR-L01). Anything else is never subscribed. */
export const LIVE_TOPIC_RE = /^(?:\/u\/[A-Za-z0-9_-]{1,64}|\/i\/[A-Za-z0-9_-]{1,64}\/u\/[A-Za-z0-9_-]{1,64}|\/i\/[A-Za-z0-9_-]{1,64}\/perm\/(?:users\.view|access-requests))$/;
export const MAX_LIVE_TOPICS = 16;

/** Valid, distinct topics, at most 16, in the server's order. */
export function liveTopics(topics: unknown): string[] {
  if (!Array.isArray(topics)) return [];
  const out: string[] = [];
  for (const topic of topics) {
    if (typeof topic !== "string" || !LIVE_TOPIC_RE.test(topic) || out.includes(topic)) continue;
    out.push(topic);
    if (out.length === MAX_LIVE_TOPICS) break;
  }
  return out;
}

/** `match=<percent-encoded topic>&…` (SR-L01, SR-L25: nothing else in the query, never a token). */
export function hubQuery(topics: string[]): string {
  return topics.map((topic) => `match=${encodeURIComponent(topic)}`).join("&");
}

/** Remembers the last `capacity` event ids: the hub may replay events (D-L4 correction), each is applied once. */
export class RecentIds {
  private readonly order: string[] = [];
  private readonly seen = new Set<string>();

  constructor(private readonly capacity = 512) {}

  /** true the first time an id is seen, false for a repeat. */
  add(id: string): boolean {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    this.order.push(id);
    if (this.order.length > this.capacity) this.seen.delete(this.order.shift() as string);
    return true;
  }

  clear(): void {
    this.order.length = 0;
    this.seen.clear();
  }
}
