// L0: pure mapping { entityType, id } -> live-bus keys, for the future push client.
import { LIVE, resourcesFor, resourcesForAll } from "../../live/invalidate";

describe("resourcesFor", () => {
  it("maps each known entity to the data that shows it", () => {
    expect(resourcesFor({ entityType: "todo", id: "t1" })).toEqual([LIVE.todos]);
    expect(resourcesFor({ entityType: "shopping_list", id: 7 })).toEqual([LIVE.shoppingLists, "shopping.list:7"]);
    expect(resourcesFor({ entityType: "shopping_product", id: "p1" })).toEqual([LIVE.shoppingLists]);
    expect(resourcesFor({ entityType: "event", id: "e1" })).toEqual([LIVE.events]);
    expect(resourcesFor({ entityType: "map_point", id: "m1" })).toEqual([LIVE.mapPoints]);
    expect(resourcesFor({ entityType: "route", id: "r1" })).toEqual([LIVE.mapRoutes]);
    expect(resourcesFor({ entityType: "note", id: 3 })).toEqual([LIVE.notes, "note:3", LIVE.notesTrash]);
    expect(resourcesFor({ entityType: "notification", id: "n1" })).toEqual([LIVE.inbox]);
    expect(resourcesFor({ entityType: "user", id: "u1" })).toEqual([LIVE.users]);
  });

  it("sends every checklist entity to the sync engine, not to per-entity refetches", () => {
    for (const type of ["template", "section", "item", "run", "run_item", "checklist_run"]) {
      expect(resourcesFor({ entityType: type, id: "0190a000-0000-7000-8000-000000000001" })).toEqual([LIVE.checklists]);
    }
  });

  it("ignores unknown types and never puts an unsafe id into a key", () => {
    expect(resourcesFor({ entityType: "secrets", id: "x" })).toEqual([]);
    expect(resourcesFor({ entityType: "", id: "x" })).toEqual([]);
    expect(resourcesFor({ entityType: undefined as unknown as string })).toEqual([]);
    expect(resourcesFor({ entityType: "note", id: "../../etc" })).toEqual([LIVE.notes, LIVE.notesTrash]);
    expect(resourcesFor({ entityType: "shopping_list", id: "a:b" })).toEqual([LIVE.shoppingLists]);
    expect(resourcesFor({ entityType: "NOTE", id: null })).toEqual([LIVE.notes, LIVE.notesTrash]);
  });

  it("merges a batch without duplicates", () => {
    expect(resourcesForAll([{ entityType: "todo" }, { entityType: "todo", id: "2" }, { entityType: "event" }])).toEqual([LIVE.todos, LIVE.events]);
  });
});
