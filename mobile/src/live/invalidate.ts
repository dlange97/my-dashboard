// Pure mapping for the future push client (L0 -> L1): a change `{ entityType, id }` -> the live-bus keys of
// the data to refetch in the background. No transport, no side effects: the push client (Mercure, design and
// threat model pending) will only call `invalidateLive(resourcesFor(change))`.
//
// Rules:
// - unknown entity types map to nothing (a push never triggers arbitrary refetches);
// - ids are only used inside a key when they look like ids (no separators, bounded length);
// - checklists are not refetched per entity: their offline sync engine pulls the changes (`checklists`).

export const LIVE = {
  todos: "todos",
  shoppingLists: "shopping.lists",
  shoppingList: (id: string) => `shopping.list:${id}`,
  events: "events",
  mapPoints: "map.points",
  mapRoutes: "map.routes",
  notes: "notes",
  note: (id: string) => `note:${id}`,
  notesTrash: "notes.trash",
  inbox: "inbox",
  users: "users",
  checklists: "checklists",
} as const;

export interface LiveChange {
  entityType: string;
  id?: string | number | null;
}

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function safeId(id: LiveChange["id"]): string | null {
  if (typeof id === "number" && Number.isFinite(id)) return String(id);
  if (typeof id === "string" && ID_RE.test(id)) return id;
  return null;
}

const CHECKLIST_TYPES = new Set([
  "template",
  "section",
  "item",
  "run",
  "run_item",
  "checklist_template",
  "checklist_section",
  "checklist_item",
  "checklist_run",
  "checklist_run_item",
]);

/** Live-bus keys to refetch for one change. Deduplicated, stable order. */
export function resourcesFor(change: LiveChange): string[] {
  const type = typeof change?.entityType === "string" ? change.entityType.trim().toLowerCase() : "";
  const id = safeId(change?.id);
  if (CHECKLIST_TYPES.has(type)) return [LIVE.checklists];
  switch (type) {
    case "todo":
      return [LIVE.todos];
    case "shopping_list":
      return id ? [LIVE.shoppingLists, LIVE.shoppingList(id)] : [LIVE.shoppingLists];
    case "shopping_product":
    case "shopping_item":
      // the product does not name its list: every list view refetches (counts change too)
      return [LIVE.shoppingLists];
    case "event":
      return [LIVE.events];
    case "map_point":
      return [LIVE.mapPoints];
    case "route":
    case "map_route":
      return [LIVE.mapRoutes];
    case "note":
      return id ? [LIVE.notes, LIVE.note(id), LIVE.notesTrash] : [LIVE.notes, LIVE.notesTrash];
    case "notification":
    case "inbox_notification":
      return [LIVE.inbox];
    case "user":
      return [LIVE.users];
    default:
      return [];
  }
}

/** Several changes at once (a batch from the push client): the union of their keys. */
export function resourcesForAll(changes: readonly LiveChange[]): string[] {
  const out = new Set<string>();
  for (const change of changes) resourcesFor(change).forEach((key) => out.add(key));
  return [...out];
}
