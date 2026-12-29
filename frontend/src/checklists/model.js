// Checklists, local-first view model (C0 4.2, UX 1.3-1.6). Pure functions, no React, no I/O.
//
// The store keeps SERVER records (sync-core applies the change feed into StoragePort records). What the user
// sees is those records with the queued operations replayed on top (optimistic UI): a rejected or conflicting
// op leaves the queue and the view falls back to the server state by itself, nothing to roll back.
// Every text is plain text (C30): rendered as React text, never as HTML.
import { uuidv7 } from "@mydashboard/sync-core";

// ── ranking (positions) ─────────────────────────────────────────────

/** Server rule: /^[0-9A-Za-z]{1,64}$/. ASCII order, so a plain string compare sorts like the keys. */
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = ALPHABET.length;

const digit = (key, i) => {
  if (i >= key.length) return -1;
  const d = ALPHABET.indexOf(key[i]);
  return d < 0 ? 0 : d;
};

/** A key strictly between `before` and `after` (either may be null). Never longer than needed. */
export function rankBetween(before = null, after = null) {
  const lo = before ?? "";
  let hiBound = after !== null && after !== undefined; // the upper key still constrains this digit
  let out = "";
  for (let i = 0; i < 63; i += 1) {
    const l = Math.max(digit(lo, i), 0);
    const h = hiBound ? digit(after, i) : BASE;
    const high = h < 0 ? BASE : h;
    if (high - l > 1) return out + ALPHABET[Math.floor((l + high) / 2)];
    out += ALPHABET[l];
    if (high - l === 1) hiBound = false; // out is now below `after`; the next digit only has to exceed `lo`
  }
  return out + ALPHABET[BASE - 1];
}

/** `n` increasing keys after `last` (bulk add, paste). */
export function ranksAfter(last, n) {
  const keys = [];
  let previous = last ?? null;
  for (let i = 0; i < n; i += 1) {
    previous = rankBetween(previous, null);
    keys.push(previous);
  }
  return keys;
}

const byPosition = (a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1);

// ── state ───────────────────────────────────────────────────────────

const TYPES = ["template", "section", "item", "run", "run_item"];
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function emptyState() {
  return {
    template: new Map(),
    section: new Map(),
    item: new Map(),
    run: new Map(),
    run_item: new Map(),
    /** entityId -> number of queued ops touching it (UX 2.1 "not synced" marker). */
    pending: new Map(),
    /** template or run id -> queued ops under it. */
    pendingRoot: new Map(),
  };
}

const bump = (map, key) => key && map.set(key, (map.get(key) ?? 0) + 1);
const patch = (map, id, values) => {
  const current = map.get(id);
  if (current) map.set(id, { ...current, ...values });
};

/** Replays one queued op on the state (the same rules the server applies when nothing conflicts). */
function applyOp(state, op, me) {
  const p = isObject(op.payload) ? op.payload : {};
  const id = op.entityId;
  const at = op.clientAt || null;
  switch (op.type) {
    case "template.create": {
      // The server already has it (the result was lost, or the feed came first): its expanded records win.
      if (state.template.has(id)) break;
      state.template.set(id, {
        id,
        title: p.title ?? "",
        description: p.description ?? null,
        ownerUserId: me,
        version: null,
        deletedAt: null,
        participants: [],
        shareCount: 0,
        createdAt: at,
        updatedAt: at,
      });
      for (const s of Array.isArray(p.sections) ? p.sections : []) state.section.set(s.id, { ...s, templateId: id });
      for (const it of Array.isArray(p.items) ? p.items : []) {
        state.item.set(it.id, { required: true, note: null, sectionId: null, ...it, templateId: id });
      }
      break;
    }
    case "template.update":
      patch(state.template, id, { ...p, updatedAt: at });
      break;
    case "template.delete":
      patch(state.template, id, { deletedAt: at ?? "pending", deletedByUserId: me });
      break;
    case "section.create":
      state.section.set(id, { id, ...p });
      break;
    case "section.update":
    case "section.move":
      patch(state.section, id, p);
      break;
    case "section.delete":
      state.section.delete(id);
      for (const item of [...state.item.values()]) if (item.sectionId === id) state.item.delete(item.id); // server cascades
      break;
    case "item.create":
      state.item.set(id, { id, required: true, note: null, sectionId: null, ...p });
      break;
    case "item.update":
    case "item.move":
      patch(state.item, id, p);
      break;
    case "item.delete":
      state.item.delete(id);
      break;
    case "run.start": {
      // SR-C8: the server builds the snapshot itself (it may hold more items than the client sent); once the run is in
      // the feed, its run items come from there only and the client snapshot is never laid over them.
      if (state.run.has(id)) break;
      const template = state.template.get(p.templateId);
      state.run.set(id, {
        id,
        templateId: p.templateId,
        templateTitle: template?.title ?? "",
        templateOwnerUserId: template?.ownerUserId ?? null,
        templateVersionAtStart: p.templateVersionAtStart ?? null,
        title: p.title ?? template?.title ?? "",
        status: "in_progress",
        startedByUserId: me,
        startedAt: at,
        clientStartedAt: at,
        snapshotSource: "client",
        deletedAt: null,
      });
      for (const it of Array.isArray(p.items) ? p.items : []) {
        state.run_item.set(it.id, { required: true, note: null, ...it, runId: id, adHoc: false, state: it.state ?? "unchecked" });
      }
      break;
    }
    case "run.update":
      patch(state.run, id, p);
      break;
    case "run.complete":
      patch(state.run, id, { status: "completed", completedByUserId: me, completedAt: at });
      break;
    case "run.abandon":
      patch(state.run, id, { status: "abandoned", completedByUserId: me, completedAt: at });
      break;
    case "run.reopen":
      patch(state.run, id, { status: "in_progress", completedByUserId: null, completedAt: null });
      break;
    case "run.delete":
      patch(state.run, id, { deletedAt: at ?? "pending", deletedByUserId: me });
      break;
    case "run_item.set_state":
      patch(state.run_item, id, { state: p.state, stateChangedByUserId: me, stateChangedAt: null, clientStateChangedAt: at });
      break;
    case "run_item.create":
      state.run_item.set(id, { id, required: true, note: null, sectionId: null, ...p, adHoc: true, state: "unchecked" });
      break;
    case "run_item.update":
      patch(state.run_item, id, p);
      break;
    case "run_item.delete":
      state.run_item.delete(id);
      break;
    default:
      break;
  }
}

/**
 * @param {{ id: string, entityType: string, data: unknown }[]} records server records of the scope
 * @param {{ type: string, entityId: string, payload?: object, rootId?: string, clientAt?: string }[]} ops queued
 * @param {string} me signed-in user id
 */
export function buildState(records, ops, me) {
  const state = emptyState();
  for (const record of records ?? []) {
    if (!TYPES.includes(record?.entityType) || !isObject(record.data)) continue;
    state[record.entityType].set(record.id, { ...record.data, id: record.id, version: record.version ?? record.data.version });
  }
  for (const op of ops ?? []) {
    applyOp(state, op, me);
    bump(state.pending, op.entityId);
    bump(state.pendingRoot, op.rootId);
  }
  return state;
}

// ── selectors ───────────────────────────────────────────────────────

const alive = (record) => record && !record.deletedAt;

export function templates(state) {
  return [...state.template.values()].filter(alive);
}

export function sectionsOf(state, templateId) {
  return [...state.section.values()].filter((s) => s.templateId === templateId).sort(byPosition);
}

export function itemsOf(state, templateId) {
  return [...state.item.values()].filter((i) => i.templateId === templateId).sort(byPosition);
}

/** Sections in order, each with its items; items without a (known) section come last ("No section"). */
export function groupedItems(state, templateId) {
  const sections = sectionsOf(state, templateId);
  const items = itemsOf(state, templateId);
  const known = new Set(sections.map((s) => s.id));
  const groups = sections.map((section) => ({ section, items: items.filter((i) => i.sectionId === section.id) }));
  const loose = items.filter((i) => !i.sectionId || !known.has(i.sectionId));
  return { groups, loose };
}

export function runsOf(state, templateId) {
  return [...state.run.values()].filter((r) => alive(r) && r.templateId === templateId).sort((a, b) => String(b.startedAt ?? "").localeCompare(String(a.startedAt ?? "")));
}

export function runsInProgress(state) {
  return [...state.run.values()]
    .filter((r) => alive(r) && r.status === "in_progress")
    .sort((a, b) => String(b.startedAt ?? "").localeCompare(String(a.startedAt ?? "")));
}

export function runItemsOf(state, runId) {
  return [...state.run_item.values()].filter((i) => i.runId === runId).sort(byPosition);
}

/** Groups run items by their copied section (snapshot), in order of first appearance. */
export function groupedRunItems(items) {
  const groups = [];
  const index = new Map();
  for (const item of items) {
    const key = item.sectionId ?? "";
    if (!index.has(key)) {
      index.set(key, groups.length);
      groups.push({ id: key || null, title: item.sectionTitle ?? null, items: [] });
    }
    groups[index.get(key)].items.push(item);
  }
  return groups;
}

/** UX 1.5: "done" = checked or skipped; required counts only required items. */
export function progress(items) {
  const total = items.length;
  const done = items.filter((i) => i.state === "checked" || i.state === "skipped").length;
  const required = items.filter((i) => i.required !== false);
  const reqDone = required.filter((i) => i.state === "checked" || i.state === "skipped").length;
  const missing = required.filter((i) => i.state === "unchecked");
  return { total, done, checked: items.filter((i) => i.state === "checked").length, skipped: items.filter((i) => i.state === "skipped").length, reqTotal: required.length, reqDone, missing };
}

export function lastRunOf(state, templateId) {
  return runsOf(state, templateId)[0] ?? null;
}

// ── operations (EnqueueInput of sync-core) ──────────────────────────

// Client-generated ids (C0 2.1): UUID v7 from the time + Web Crypto (never Math.random).
const newId = () => uuidv7(Date.now(), globalThis.crypto);

export const ops = {
  /**
   * `lines` (plain texts) or `items` ({ text, note?, required?, sectionKey? }) with `sections` ({ key, title }).
   * Items without a section come first, as in the snapshot the server builds for a run.
   */
  createTemplate({ title, description, lines = [], sections = [], items: entries }) {
    const id = newId();
    const sectionPositions = ranksAfter(null, sections.length);
    const sectionIds = new Map(sections.map((s) => [s.key, newId()]));
    const source = entries ?? lines.map((text) => ({ text }));
    const positions = ranksAfter(null, source.length);
    const items = source.map((entry, i) => {
      const item = { id: newId(), text: entry.text, required: entry.required !== false, position: positions[i] };
      if (entry.note) item.note = entry.note;
      if (sectionIds.has(entry.sectionKey)) item.sectionId = sectionIds.get(entry.sectionKey);
      return item;
    });
    const payload = { title, items };
    if (sections.length) payload.sections = sections.map((s, i) => ({ id: sectionIds.get(s.key), title: s.title, position: sectionPositions[i] }));
    if (description) payload.description = description;
    return { id, input: { type: "template.create", entityId: id, payload, rootId: id } };
  },
  updateTemplate(template, values) {
    const expected = Object.fromEntries(Object.keys(values).map((k) => [k, template[k] ?? null]));
    return { type: "template.update", entityId: template.id, payload: values, expected, rootId: template.id };
  },
  trashTemplate(template) {
    return { type: "template.delete", entityId: template.id, payload: {}, rootId: template.id };
  },
  createSection(templateId, title, position) {
    const id = newId();
    return { id, input: { type: "section.create", entityId: id, payload: { templateId, title, position }, rootId: templateId } };
  },
  renameSection(section, title) {
    return { type: "section.update", entityId: section.id, payload: { title }, expected: { title: section.title }, rootId: section.templateId };
  },
  moveSection(section, position) {
    return { type: "section.move", entityId: section.id, payload: { position }, rootId: section.templateId };
  },
  deleteSection(section) {
    return { type: "section.delete", entityId: section.id, payload: {}, rootId: section.templateId };
  },
  createItem(templateId, { text, sectionId = null, position, required = true, note }) {
    const id = newId();
    const payload = { templateId, text, required, position };
    if (sectionId) payload.sectionId = sectionId;
    if (note) payload.note = note;
    return { id, input: { type: "item.create", entityId: id, payload, rootId: templateId } };
  },
  updateItem(item, values) {
    const expected = Object.fromEntries(Object.keys(values).map((k) => [k, item[k] ?? null]));
    return { type: "item.update", entityId: item.id, payload: values, expected, rootId: item.templateId };
  },
  moveItem(item, position, sectionId) {
    const payload = { position };
    if (sectionId !== undefined) payload.sectionId = sectionId;
    return { type: "item.move", entityId: item.id, payload, rootId: item.templateId };
  },
  deleteItem(item) {
    return { type: "item.delete", entityId: item.id, payload: {}, rootId: item.templateId };
  },
  /** Snapshot from the local copy (C0 2.2); the server rebuilds it when the version is current (SR-C8). */
  startRun(state, template, title) {
    const id = newId();
    const { groups, loose } = groupedItems(state, template.id);
    // same order as the server's snapshot: items without a section first, then the sections
    const ordered = [...loose.map((item) => ({ item, section: null })), ...groups.flatMap((g) => g.items.map((item) => ({ item, section: g.section })))];
    const positions = ranksAfter(null, ordered.length);
    const items = ordered.map(({ item, section }, i) => {
      const entry = { id: newId(), sourceItemId: item.id, text: item.text, required: item.required !== false, position: positions[i] };
      if (section) {
        entry.sectionId = section.id;
        entry.sectionTitle = section.title;
      }
      if (item.note) entry.note = item.note;
      return entry;
    });
    const payload = { templateId: template.id, templateVersionAtStart: template.version ?? 1, items };
    if (title) payload.title = title;
    return { id, input: { type: "run.start", entityId: id, payload, rootId: template.id } };
  },
  setItemState(run, item, next) {
    return { type: "run_item.set_state", entityId: item.id, payload: { state: next }, expected: { state: item.state }, rootId: run.templateId ?? run.id };
  },
  completeRun(run) {
    return { type: "run.complete", entityId: run.id, payload: {}, expected: { status: "in_progress" }, rootId: run.templateId ?? run.id };
  },
  abandonRun(run) {
    return { type: "run.abandon", entityId: run.id, payload: {}, expected: { status: "in_progress" }, rootId: run.templateId ?? run.id };
  },
  reopenRun(run) {
    return { type: "run.reopen", entityId: run.id, payload: {}, expected: { status: run.status }, rootId: run.templateId ?? run.id };
  },
  renameRun(run, title) {
    return { type: "run.update", entityId: run.id, payload: { title }, expected: { title: run.title }, rootId: run.templateId ?? run.id };
  },
  trashRun(run) {
    return { type: "run.delete", entityId: run.id, payload: {}, rootId: run.templateId ?? run.id };
  },
  addAdHocItem(run, { text, position }) {
    const id = newId();
    return { id, input: { type: "run_item.create", entityId: id, payload: { runId: run.id, text, required: true, position }, rootId: run.templateId ?? run.id } };
  },
  deleteAdHocItem(run, item) {
    return { type: "run_item.delete", entityId: item.id, payload: {}, rootId: run.templateId ?? run.id };
  },
};

// ── input rules (C0 2.8; the server checks again) ───────────────────

export const LIMITS = Object.freeze({ title: 200, description: 2000, sectionTitle: 100, itemText: 500, itemNote: 1000, items: 500, sections: 30, adHoc: 100 });

/** "- ", "* ", "• " and "[ ] " / "[x] " that a list copied from notes carries in front of each line. */
const LIST_MARKER = /^(?:[-*+•](?:\s+|$))?(?:\[[ xX]?\](?:\s+|$))?/;

/** Plain text, one item per non-empty line (paste), without the list markers. */
export function splitLines(text) {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim().replace(LIST_MARKER, "").trim())
    .filter(Boolean);
}
