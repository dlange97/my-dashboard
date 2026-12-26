// Live envelope → what the app does (L3, mobile twin of frontend/src/live/liveEvents.js). The envelope is only a
// hint (SR-L39, SR-L41): every action is a refetch through the authenticated API, a sync or a session check.
import type { LiveEnvelope } from "@mydashboard/sync-core";
import { LIVE, resourcesFor } from "./invalidate";
import type { Known } from "./liveBus";

/** Envelope `resourceType` → entity type of invalidate.ts. */
const ENTITY_OF: Partial<Record<LiveEnvelope["resourceType"], string>> = {
  todo: "todo",
  note: "note",
  "shopping-list": "shopping_list",
  event: "event",
  "map-point": "map_point",
  route: "route",
  users: "user",
  // the pending-requests banner lives on the user list screen
  "access-requests": "user",
};

const RESOURCE_EVENTS = new Set([
  "ResourceCreated",
  "ResourceUpdated",
  "ResourceDeleted",
  "ResourceRestored",
  "ResourceAccessGranted",
  "ResourceAccessRevoked",
]);
/** AC-8: the version a screen already shows can make these redundant. Access changes never. */
const VERSION_SKIPPABLE = new Set(["ResourceCreated", "ResourceUpdated", "ResourceRestored"]);
const ACTOR_EVENTS = new Set(["ResourceCreated", "ResourceUpdated", "ResourceRestored"]);

export interface LiveActor {
  resourceType: string;
  resourceId: string;
  actorId: string;
}

export type LivePlan =
  | { kind: "ignore"; reason: string }
  | { kind: "invalidate"; keys: string[]; actor?: LiveActor }
  | { kind: "inbox"; unreadCount: number | null }
  | { kind: "profile" | "permissions" | "membership" | "deactivated" };

export interface PlanContext {
  activeInstanceId: string | null;
  isOwn: (envelope: LiveEnvelope) => boolean;
  /** What every mounted listener of `keys` shows for `id` (liveBus.peekLive). */
  peek: (keys: string[], id: string) => Known[];
}

export function planEnvelope(envelope: LiveEnvelope, { activeInstanceId, isOwn, peek }: PlanContext): LivePlan {
  const { event } = envelope;
  // Account-wide events (E9–E12) carry no instance.
  if (event === "ProfileChanged") return { kind: "profile" };
  if (event === "PermissionsChanged") return { kind: "permissions" };
  if (event === "MembershipChanged") return { kind: "membership" };
  if (event === "UserDeactivated") return { kind: "deactivated" };

  // SR-L38: another instance never refetches what is on screen.
  if (!activeInstanceId || envelope.instanceId !== activeInstanceId) return { kind: "ignore", reason: "other_instance" };
  if (event === "ChecklistFeedAdvanced") return { kind: "invalidate", keys: [LIVE.checklists] };
  if (event === "InboxChanged") return { kind: "inbox", unreadCount: envelope.unreadCount ?? null };

  const entityType = ENTITY_OF[envelope.resourceType];
  if (!entityType) return { kind: "ignore", reason: "unknown_resource" };
  const directory = envelope.resourceType === "users" || envelope.resourceType === "access-requests";
  if (event === "InstanceDirectoryChanged" ? !directory : !RESOURCE_EVENTS.has(event) || directory) {
    return { kind: "ignore", reason: "unknown_event" };
  }

  const keys = resourcesFor({ entityType, id: envelope.resourceId });
  if (keys.length === 0) return { kind: "ignore", reason: "no_keys" };

  // Every screen holds its own copy here (no shared cache): skip only when ALL mounted ones are up to date.
  // That also covers the echo of our own write (AC-8) without leaving the other screens behind.
  const { resourceId, version } = envelope;
  const own = isOwn(envelope);
  if (resourceId !== null) {
    const known = () => peek(keys, resourceId);
    if (version !== null && VERSION_SKIPPABLE.has(event)) {
      const shown = known();
      if (shown.length > 0 && shown.every((value) => typeof value === "number" && value >= version)) {
        return { kind: "ignore", reason: "known_version" };
      }
    } else if (own && event === "ResourceDeleted") {
      const shown = known();
      if (shown.length > 0 && shown.every((value) => value === "absent")) return { kind: "ignore", reason: "own" };
    }
  }

  if (!own && ACTOR_EVENTS.has(event) && envelope.actorId && resourceId) {
    return { kind: "invalidate", keys, actor: { resourceType: envelope.resourceType, resourceId, actorId: envelope.actorId } };
  }
  return { kind: "invalidate", keys };
}
