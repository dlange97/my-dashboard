import { describe, it, expect } from "vitest";
import { buildState, groupedItems, ops, progress, rankBetween, ranksAfter, runItemsOf, splitLines, templates } from "../checklists/model";
import { syncSummary } from "../components/checklists/syncSummary";
import { attentionText } from "../components/checklists/attentionText";
import { shareErrorText } from "../components/checklists/ShareChecklistDialog";

const t = (key, fallback, params) => String(fallback ?? key).replace(/\{(\w+)\}/g, (_, k) => (params?.[k] ?? `{${k}}`));
const RANK = /^[0-9A-Za-z]{1,64}$/;

describe("checklists model: positions", () => {
  it("rankBetween sorts between neighbours and keeps the server format", () => {
    const cases = [[null, null], ["a", null], [null, "a"], ["a", "b"], ["a", "a1"], ["a1", "a2"], ["0", "1"], ["zz", null], ["V", "W"]];
    for (const [lo, hi] of cases) {
      const key = rankBetween(lo, hi);
      expect(key).toMatch(RANK);
      if (lo !== null) expect(key > lo).toBe(true);
      if (hi !== null) expect(key < hi).toBe(true);
    }
  });

  it("ranksAfter gives increasing keys (bulk paste)", () => {
    const keys = ranksAfter(null, 120);
    expect([...keys].sort()).toEqual(keys);
    expect(new Set(keys).size).toBe(120);
    keys.forEach((key) => expect(key).toMatch(RANK));
  });

  it("splitLines drops empty lines and trims", () => {
    expect(splitLines("  Passport \n\n\r\nTickets\n  ")).toEqual(["Passport", "Tickets"]);
  });
});

describe("checklists model: server records + queued ops", () => {
  const records = [
    { id: "t1", entityType: "template", version: 3, data: { title: "Trip", ownerUserId: "u1", deletedAt: null } },
    { id: "s1", entityType: "section", data: { templateId: "t1", title: "Documents", position: "a" } },
    { id: "i1", entityType: "item", data: { templateId: "t1", sectionId: "s1", text: "Passport", required: true, position: "a" } },
    { id: "i2", entityType: "item", data: { templateId: "t1", sectionId: null, text: "Snacks", required: false, position: "b" } },
    { id: "r1", entityType: "run", data: { templateId: "t1", title: "Trip", status: "in_progress" } },
    { id: "ri1", entityType: "run_item", data: { runId: "r1", text: "Passport", required: true, position: "a", state: "unchecked" } },
    { id: "ri2", entityType: "run_item", data: { runId: "r1", text: "Snacks", required: false, position: "b", state: "unchecked" } },
    { id: "x", entityType: "unknown", data: {} },
  ];

  it("ignores unknown entity types and groups items by section", () => {
    const state = buildState(records, [], "u1");
    expect(templates(state).map((t1) => t1.title)).toEqual(["Trip"]);
    const { groups, loose } = groupedItems(state, "t1");
    expect(groups.map((g) => g.items.map((i) => i.text))).toEqual([["Passport"]]);
    expect(loose.map((i) => i.text)).toEqual(["Snacks"]);
  });

  it("replays queued ops on top (optimistic) and counts them per root", () => {
    const base = buildState(records, [], "u1");
    const run = base.run.get("r1");
    const tick = { ...ops.setItemState(run, base.run_item.get("ri1"), "checked"), opId: "o1" };
    const rename = { ...ops.updateItem(base.item.get("i1"), { text: "Passport + visa" }), opId: "o2" };
    const state = buildState(records, [tick, rename], "u1");
    expect(state.run_item.get("ri1").state).toBe("checked");
    expect(state.item.get("i1").text).toBe("Passport + visa");
    expect(state.pending.get("ri1")).toBe(1);
    expect(state.pendingRoot.get("t1")).toBe(2);
    expect(rename.expected).toEqual({ text: "Passport" });
    expect(tick.expected).toEqual({ state: "unchecked" });
  });

  it("section.delete removes its items locally, like the server cascade", () => {
    const base = buildState(records, [], "u1");
    const state = buildState(records, [ops.deleteSection(base.section.get("s1"))], "u1");
    expect(state.item.has("i1")).toBe(false);
    expect(state.item.has("i2")).toBe(true);
  });

  it("progress counts required items and lists the missing ones", () => {
    const state = buildState(records, [ops.setItemState({ id: "r1", templateId: "t1" }, { id: "ri2", state: "unchecked" }, "skipped")], "u1");
    const p = progress(runItemsOf(state, "r1"));
    expect(p).toMatchObject({ total: 2, done: 1, skipped: 1, reqTotal: 1, reqDone: 0 });
    expect(p.missing.map((i) => i.id)).toEqual(["ri1"]);
  });

  it("startRun snapshots the local items in order with their source ids", () => {
    const state = buildState(records, [], "u1");
    const { input } = ops.startRun(state, state.template.get("t1"));
    expect(input.payload.templateVersionAtStart).toBe(3);
    // items without a section first, as in the snapshot the server builds
    expect(input.payload.items.map((i) => [i.sourceItemId, i.sectionTitle ?? null])).toEqual([["i2", null], ["i1", "Documents"]]);
    expect(input.rootId).toBe("t1");
  });
});

describe("sync summary (UX 2.1)", () => {
  it("maps the engine status to one state", () => {
    expect(syncSummary(null).kind).toBe("synced");
    expect(syncSummary({ state: "idle", pending: 2 }, { online: false }).kind).toBe("offline");
    expect(syncSummary({ state: "syncing", pending: 1 }).kind).toBe("syncing");
    expect(syncSummary({ state: "retrying", pending: 1, nextRetryAt: 10_500 }, { now: 1000 })).toMatchObject({ kind: "retrying", retryInS: 10 });
    expect(syncSummary({ state: "idle", pending: 0 }, { attention: 2 }).kind).toBe("attention");
    expect(syncSummary({ state: "idle", pending: 5000 }).kind).toBe("limit");
    expect(syncSummary({ state: "paused", reason: "client_outdated", pending: 1 }).kind).toBe("paused");
    expect(syncSummary({ state: "idle", reason: "deferred", pending: 3 })).toMatchObject({ kind: "retrying", retryInS: null }); // F7b3-03
  });
});

describe("attention texts (UX 2.3)", () => {
  it("describes known limits and falls back for an unknown limit or code", () => {
    expect(attentionText({ status: "rejected", code: "limit_exceeded", limit: "items", opType: "item.create" }, { t })).toMatch(/500 items/);
    expect(attentionText({ status: "rejected", code: "limit_exceeded", limit: "galaxies", opType: "item.create" }, { t })).toBe("Not saved: a limit was reached.");
    expect(attentionText({ status: "rejected", code: "brand_new_code", opType: "item.create" }, { t })).toBe("This change wasn't saved.");
    expect(attentionText({ status: "rejected", code: "dependency_failed", opType: "item.create" }, { t })).toMatch(/earlier change/);
  });

  it("conflicts show the server state and the user's version as text", () => {
    expect(attentionText({ status: "conflict", opType: "run_item.set_state", mine: "checked", currentState: "skipped" }, { t })).toBe(
      'Marked as Skipped meanwhile. Your "Done" wasn\'t saved.',
    );
    expect(attentionText({ status: "conflict", opType: "item.update", mine: "<img src=x onerror=alert(1)>" }, { t })).toContain("<img src=x");
  });
});

describe("share errors (C-backend)", () => {
  it("maps 422 share_target_invalid, the limit, 503, 429 and the network", () => {
    expect(shareErrorText({ status: 422, code: "share_target_invalid" }, t)).toMatch(/can't receive/);
    expect(shareErrorText({ status: 422, code: "limit_exceeded" }, t)).toMatch(/50 people/);
    expect(shareErrorText({ status: 503, code: "auth_unavailable" }, t)).toMatch(/Nothing was shared/);
    expect(shareErrorText({ status: 429 }, t)).toMatch(/Too many attempts/);
    expect(shareErrorText({ status: 0 }, t)).toBe("Needs a connection");
    expect(shareErrorText({ status: 500 }, t)).toBe("Couldn't share.");
  });
});
