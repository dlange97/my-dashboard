// Checklists, local-first view model (C0 4.2, UX 1.3-1.6). Pure functions, no React, no I/O.
// TypeScript port of frontend/src/checklists/model.js (same rules; candidate for packages/: one source of truth).
//
// The store keeps SERVER records (sync-core applies the change feed into StoragePort records). What the user
// sees is those records with the queued operations replayed on top (optimistic UI): a rejected or conflicting
// op leaves the queue and the view falls back to the server state by itself, nothing to roll back.
// Every text is plain text (C30): rendered as <Text>, never as HTML.
import { uuidv7, type EnqueueInput, type LocalRecord, type QueuedOperation, type RandomPort } from "@mydashboard/sync-core";
import { nativeRandom } from "./sync/ports";

// ── types ───────────────────────────────────────────────────────────

export type ItemState = "unchecked" | "checked" | "skipped";
export type RunStatus = "in_progress" | "completed" | "abandoned";

export interface Participant {
  userId: string;
  displayName?: string | null;
  role?: string;
}

export interface Template {
  id: string;
  title: string;
  description?: string | null;
  ownerUserId: string | null;
  version?: number | null;
  deletedAt?: string | null;
  participants?: Participant[];
  shareCount?: number;
  sharedWithUserIds?: string[];
  createdAt?: string | null;
  updatedAt?: string | null;
  [key: string]: unknown;
}

export interface Section {
  id: string;
  templateId: string;
  title: string;
  position: string;
  [key: string]: unknown;
}

export interface Item {
  id: string;
  templateId: string;
  sectionId: string | null;
  text: string;
  note: string | null;
  required: boolean;
  position: string;
  [key: string]: unknown;
}

export interface Run {
  id: string;
  templateId: string;
  templateTitle?: string;
  title: string;
  status: RunStatus;
  startedByUserId?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  deletedAt?: string | null;
  templateVersionAtStart?: number | null;
  snapshotSource?: string;
  participants?: Participant[];
  [key: string]: unknown;
}

export interface RunItem {
  id: string;
  runId: string;
  text: string;
  note: string | null;
  required: boolean;
  position: string;
  state: ItemState;
  adHoc?: boolean;
  sectionId?: string | null;
  sectionTitle?: string | null;
  stateChangedByUserId?: string | null;
  [key: string]: unknown;
}

export interface ChecklistState {
  template: Map<string, Template>;
  section: Map<string, Section>;
  item: Map<string, Item>;
  run: Map<string, Run>;
  run_item: Map<string, RunItem>;
  /** entityId -> number of queued ops touching it (UX 2.1 "not synced" marker). */
  pending: Map<string, number>;
  /** template or run id -> queued ops under it. */
  pendingRoot: Map<string, number>;
}

type Entity = "template" | "section" | "item" | "run" | "run_item";
type Values = Record<string, unknown>;

// ── ranking (positions) ─────────────────────────────────────────────

/** Server rule: /^[0-9A-Za-z]{1,64}$/. ASCII order, so a plain string compare sorts like the keys. */
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = ALPHABET.length;

const digit = (key: string, i: number) => {
  if (i >= key.length) return -1;
  const d = ALPHABET.indexOf(key[i]);
  return d < 0 ? 0 : d;
};

/** A key strictly between `before` and `after` (either may be null). Never longer than needed. */
export function rankBetween(before: string | null = null, after: string | null = null): string {
  const lo = before ?? "";
  let hiBound = after !== null && after !== undefined;
  let out = "";
  for (let i = 0; i < 63; i += 1) {
    const l = Math.max(digit(lo, i), 0);
    const h = hiBound ? digit(after as string, i) : BASE;
    const high = h < 0 ? BASE : h;
    if (high - l > 1) return out + ALPHABET[Math.floor((l + high) / 2)];
    out += ALPHABET[l];
    if (high - l === 1) hiBound = false;
  }
  return out + ALPHABET[BASE - 1];
}

/** `n` increasing keys after `last` (bulk add, paste). */
export function ranksAfter(last: string | null, n: number): string[] {
  const keys: string[] = [];
  let previous = last ?? null;
  for (let i = 0; i < n; i += 1) {
    previous = rankBetween(previous, null);
    keys.push(previous);
  }
  return keys;
}

const byPosition = (a: { position: string; id: string }, b: { position: string; id: string }) =>
  a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1;

// ── state ───────────────────────────────────────────────────────────

const TYPES: readonly Entity[] = ["template", "section", "item", "run", "run_item"];
const isObject = (value: unknown): value is Values => value !== null && typeof value === "object" && !Array.isArray(value);

function emptyState(): ChecklistState {
  return { template: new Map(), section: new Map(), item: new Map(), run: new Map(), run_item: new Map(), pending: new Map(), pendingRoot: new Map() };
}

const bump = (map: Map<string, number>, key: string | undefined) => {
  if (key) map.set(key, (map.get(key) ?? 0) + 1);
};
function patch<T>(map: Map<string, T>, id: string, values: Values) {
  const current = map.get(id);
  if (current) map.set(id, { ...current, ...values });
}

const rec = <T,>(values: Values): T => values as unknown as T;

type OpLike = Pick<QueuedOperation, "type" | "entityId" | "payload"> & { rootId?: string; clientAt?: string };

/** Replays one queued op on the state (the same rules the server applies when nothing conflicts). */
function applyOp(state: ChecklistState, op: OpLike, me: string | null) {
  const p: Values = isObject(op.payload) ? op.payload : {};
  const id = op.entityId;
  const at = op.clientAt || null;
  switch (op.type) {
    case "template.create": {
      if (state.template.has(id)) break; // the server already has it: its expanded records win
      state.template.set(id, {
        id,
        title: String(p.title ?? ""),
        description: (p.description as string) ?? null,
        ownerUserId: me,
        version: null,
        deletedAt: null,
        participants: [],
        shareCount: 0,
        createdAt: at,
        updatedAt: at,
      });
      for (const s of Array.isArray(p.sections) ? (p.sections as Values[]) : []) state.section.set(String(s.id), rec<Section>({ ...s, templateId: id }));
      for (const it of Array.isArray(p.items) ? (p.items as Values[]) : []) {
        state.item.set(String(it.id), rec<Item>({ required: true, note: null, sectionId: null, ...it, templateId: id }));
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
      state.section.set(id, rec<Section>({ ...p, id }));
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
      state.item.set(id, rec<Item>({ required: true, note: null, sectionId: null, ...p, id }));
      break;
    case "item.update":
    case "item.move":
      patch(state.item, id, p);
      break;
    case "item.delete":
      state.item.delete(id);
      break;
    case "run.start": {
      // SR-C8: the server builds the snapshot itself (it may hold more or other items than the client sent); once the
      // run is in the feed, its run items come from there only and the client snapshot is never laid over them.
      if (state.run.has(id)) break;
      const template = state.template.get(String(p.templateId));
      state.run.set(id, {
        id,
        templateId: String(p.templateId),
        templateTitle: template?.title ?? "",
        templateOwnerUserId: template?.ownerUserId ?? null,
        templateVersionAtStart: (p.templateVersionAtStart as number) ?? null,
        title: String(p.title ?? template?.title ?? ""),
        status: "in_progress",
        startedByUserId: me,
        startedAt: at,
        clientStartedAt: at,
        snapshotSource: "client",
        deletedAt: null,
      });
      for (const it of Array.isArray(p.items) ? (p.items as Values[]) : []) {
        state.run_item.set(String(it.id), rec<RunItem>({ required: true, note: null, ...it, runId: id, adHoc: false, state: (it.state as ItemState) ?? "unchecked" }));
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
      state.run_item.set(id, rec<RunItem>({ required: true, note: null, sectionId: null, ...p, id, adHoc: true, state: "unchecked" }));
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

export function buildState(records: LocalRecord[] | null | undefined, ops: OpLike[] | null | undefined, me: string | null): ChecklistState {
  const state = emptyState();
  for (const record of records ?? []) {
    const type = record?.entityType as Entity;
    if (!TYPES.includes(type) || !isObject(record.data)) continue;
    (state[type] as Map<string, unknown>).set(record.id, { ...record.data, id: record.id, version: record.version ?? record.data.version });
  }
  for (const op of ops ?? []) {
    applyOp(state, op, me);
    bump(state.pending, op.entityId);
    bump(state.pendingRoot, op.rootId);
  }
  return state;
}

// ── selectors ───────────────────────────────────────────────────────

const alive = (record: { deletedAt?: string | null } | undefined) => Boolean(record && !record.deletedAt);
const byStartDesc = (a: Run, b: Run) => String(b.startedAt ?? "").localeCompare(String(a.startedAt ?? ""));

export function templates(state: ChecklistState): Template[] {
  return [...state.template.values()].filter(alive).sort((a, b) => a.title.localeCompare(b.title));
}

export function sectionsOf(state: ChecklistState, templateId: string): Section[] {
  return [...state.section.values()].filter((s) => s.templateId === templateId).sort(byPosition);
}

export function itemsOf(state: ChecklistState, templateId: string): Item[] {
  return [...state.item.values()].filter((i) => i.templateId === templateId).sort(byPosition);
}

/** Sections in order, each with its items; items without a (known) section come last ("No section"). */
export function groupedItems(state: ChecklistState, templateId: string): { groups: { section: Section; items: Item[] }[]; loose: Item[] } {
  const sections = sectionsOf(state, templateId);
  const items = itemsOf(state, templateId);
  const known = new Set(sections.map((s) => s.id));
  const groups = sections.map((section) => ({ section, items: items.filter((i) => i.sectionId === section.id) }));
  const loose = items.filter((i) => !i.sectionId || !known.has(i.sectionId));
  return { groups, loose };
}

export function runsOf(state: ChecklistState, templateId: string): Run[] {
  return [...state.run.values()].filter((r) => alive(r) && r.templateId === templateId).sort(byStartDesc);
}

export function runsInProgress(state: ChecklistState): Run[] {
  return [...state.run.values()].filter((r) => alive(r) && r.status === "in_progress").sort(byStartDesc);
}

export function runItemsOf(state: ChecklistState, runId: string): RunItem[] {
  return [...state.run_item.values()].filter((i) => i.runId === runId).sort(byPosition);
}

export interface RunGroup {
  id: string | null;
  title: string | null;
  items: RunItem[];
}

/** Groups run items by their copied section (snapshot), in order of first appearance. */
export function groupedRunItems(items: RunItem[]): RunGroup[] {
  const groups: RunGroup[] = [];
  const index = new Map<string, number>();
  for (const item of items) {
    const key = item.sectionId ?? "";
    if (!index.has(key)) {
      index.set(key, groups.length);
      groups.push({ id: key || null, title: item.sectionTitle ?? null, items: [] });
    }
    groups[index.get(key) as number].items.push(item);
  }
  return groups;
}

export interface Progress {
  total: number;
  done: number;
  checked: number;
  skipped: number;
  reqTotal: number;
  reqDone: number;
  missing: RunItem[];
}

const isDone = (i: RunItem) => i.state === "checked" || i.state === "skipped";

/** UX 1.5: "done" = checked or skipped; required counts only required items. */
export function progress(items: RunItem[]): Progress {
  const required = items.filter((i) => i.required !== false);
  return {
    total: items.length,
    done: items.filter(isDone).length,
    checked: items.filter((i) => i.state === "checked").length,
    skipped: items.filter((i) => i.state === "skipped").length,
    reqTotal: required.length,
    reqDone: required.filter(isDone).length,
    missing: required.filter((i) => i.state === "unchecked"),
  };
}

export function lastRunOf(state: ChecklistState, templateId: string): Run | null {
  return runsOf(state, templateId)[0] ?? null;
}

// ── operations (EnqueueInput of sync-core) ──────────────────────────

let random: RandomPort = nativeRandom;
/** Tests: deterministic ids. */
export function __setRandomForTests(next: RandomPort): void {
  random = next;
}

// Client-generated ids (C0 2.1): UUID v7 from the time + the OS CSPRNG (never Math.random).
const newId = () => uuidv7(Date.now(), random);

const expectedOf = (record: Values, values: Values) => Object.fromEntries(Object.keys(values).map((k) => [k, record[k] ?? null]));
const runRoot = (run: Run) => run.templateId ?? run.id;

export const ops = {
  createTemplate({ title, description, lines }: { title: string; description?: string | null; lines: string[] }) {
    const id = newId();
    const positions = ranksAfter(null, lines.length);
    const items = lines.map((text, i) => ({ id: newId(), text, required: true, position: positions[i] }));
    const payload: Values = { title, items };
    if (description) payload.description = description;
    return { id, input: { type: "template.create", entityId: id, payload, rootId: id } as EnqueueInput };
  },
  updateTemplate(template: Template, values: Values): EnqueueInput {
    return { type: "template.update", entityId: template.id, payload: values, expected: expectedOf(template, values), rootId: template.id };
  },
  trashTemplate(template: Template): EnqueueInput {
    return { type: "template.delete", entityId: template.id, payload: {}, rootId: template.id };
  },
  createSection(templateId: string, title: string, position: string) {
    const id = newId();
    return { id, input: { type: "section.create", entityId: id, payload: { templateId, title, position }, rootId: templateId } as EnqueueInput };
  },
  renameSection(section: Section, title: string): EnqueueInput {
    return { type: "section.update", entityId: section.id, payload: { title }, expected: { title: section.title }, rootId: section.templateId };
  },
  deleteSection(section: Section): EnqueueInput {
    return { type: "section.delete", entityId: section.id, payload: {}, rootId: section.templateId };
  },
  createItem(templateId: string, { text, sectionId = null, position, required = true, note }: { text: string; sectionId?: string | null; position: string; required?: boolean; note?: string | null }) {
    const id = newId();
    const payload: Values = { templateId, text, required, position };
    if (sectionId) payload.sectionId = sectionId;
    if (note) payload.note = note;
    return { id, input: { type: "item.create", entityId: id, payload, rootId: templateId } as EnqueueInput };
  },
  updateItem(item: Item, values: Values): EnqueueInput {
    return { type: "item.update", entityId: item.id, payload: values, expected: expectedOf(item, values), rootId: item.templateId };
  },
  moveItem(item: Item, position: string, sectionId?: string | null): EnqueueInput {
    const payload: Values = { position };
    if (sectionId !== undefined) payload.sectionId = sectionId;
    return { type: "item.move", entityId: item.id, payload, rootId: item.templateId };
  },
  deleteItem(item: Item): EnqueueInput {
    return { type: "item.delete", entityId: item.id, payload: {}, rootId: item.templateId };
  },
  /** Snapshot from the local copy (C0 2.2); the server rebuilds it when the version is current (SR-C8). */
  startRun(state: ChecklistState, template: Template, title?: string) {
    const id = newId();
    const { groups, loose } = groupedItems(state, template.id);
    const ordered = [
      ...groups.flatMap((g) => g.items.map((item) => ({ item, section: g.section as Section | null }))),
      ...loose.map((item) => ({ item, section: null as Section | null })),
    ];
    const positions = ranksAfter(null, ordered.length);
    const items = ordered.map(({ item, section }, i) => {
      const entry: Values = { id: newId(), sourceItemId: item.id, text: item.text, required: item.required !== false, position: positions[i] };
      if (section) {
        entry.sectionId = section.id;
        entry.sectionTitle = section.title;
      }
      if (item.note) entry.note = item.note;
      return entry;
    });
    const payload: Values = { templateId: template.id, templateVersionAtStart: template.version ?? 1, items };
    if (title) payload.title = title;
    return { id, input: { type: "run.start", entityId: id, payload, rootId: template.id } as EnqueueInput };
  },
  setItemState(run: Run, item: RunItem, next: ItemState): EnqueueInput {
    return { type: "run_item.set_state", entityId: item.id, payload: { state: next }, expected: { state: item.state }, rootId: runRoot(run) };
  },
  completeRun(run: Run): EnqueueInput {
    return { type: "run.complete", entityId: run.id, payload: {}, expected: { status: "in_progress" }, rootId: runRoot(run) };
  },
  abandonRun(run: Run): EnqueueInput {
    return { type: "run.abandon", entityId: run.id, payload: {}, expected: { status: "in_progress" }, rootId: runRoot(run) };
  },
  reopenRun(run: Run): EnqueueInput {
    return { type: "run.reopen", entityId: run.id, payload: {}, expected: { status: run.status }, rootId: runRoot(run) };
  },
  renameRun(run: Run, title: string): EnqueueInput {
    return { type: "run.update", entityId: run.id, payload: { title }, expected: { title: run.title }, rootId: runRoot(run) };
  },
  trashRun(run: Run): EnqueueInput {
    return { type: "run.delete", entityId: run.id, payload: {}, rootId: runRoot(run) };
  },
  addAdHocItem(run: Run, { text, position }: { text: string; position: string }) {
    const id = newId();
    return { id, input: { type: "run_item.create", entityId: id, payload: { runId: run.id, text, required: true, position }, rootId: runRoot(run) } as EnqueueInput };
  },
  deleteAdHocItem(run: Run, item: RunItem): EnqueueInput {
    return { type: "run_item.delete", entityId: item.id, payload: {}, rootId: runRoot(run) };
  },
};

// ── input rules (C0 2.8; the server checks again) ───────────────────

export const LIMITS = Object.freeze({ title: 200, description: 2000, sectionTitle: 100, itemText: 500, itemNote: 1000, items: 500, adHoc: 100 });

/** Plain text, one item per non-empty line (paste / "New checklist"). */
export function splitLines(text: string | null | undefined): string[] {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

// ── people (participants[].displayName is nullable) ─────────────────

/** displayName, then a known e-mail, then "Unknown user". Plain text only (C30). */
export function participantName(
  participant: { userId?: string; displayName?: string | null } | null | undefined,
  { unknown, users = [] }: { unknown: string; users?: { id: string; email?: string | null }[] },
): string {
  const name = typeof participant?.displayName === "string" ? participant.displayName.trim() : "";
  if (name) return name;
  const email = users.find((u) => u?.id === participant?.userId)?.email;
  if (typeof email === "string" && email.trim()) return email.trim();
  return unknown;
}

/** Name of a user id from the participants of a template or run. */
export function nameOf(userId: string | null | undefined, participants: Participant[] | undefined, unknown: string): string {
  return participantName((participants ?? []).find((p) => p.userId === userId) ?? { userId: userId ?? undefined }, { unknown });
}
