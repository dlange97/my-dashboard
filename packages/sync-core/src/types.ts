// Contract of the checklist sync (C0 4.2-4.5). No DOM, no React: shared by web, desktop and mobile.

/** Queue and local data belong to exactly one (user, instance) pair (C37, C0 4.7). */
export interface Scope {
  readonly userId: string;
  readonly instanceId: string;
}

/** Operation types of `POST /dashboard/checklists/sync` (C0 6.2). */
export type OpType =
  | "template.create"
  | "template.update"
  | "template.delete"
  | "section.create"
  | "section.update"
  | "section.move"
  | "section.delete"
  | "item.create"
  | "item.update"
  | "item.move"
  | "item.delete"
  | "run.start"
  | "run.update"
  | "run.complete"
  | "run.abandon"
  | "run.reopen"
  | "run.delete"
  | "run_item.set_state"
  | "run_item.create"
  | "run_item.update"
  | "run_item.delete";

export type FieldValues = Record<string, unknown>;

/** What goes over the wire (C0 4.2 point 2). */
export interface Operation {
  opId: string;
  deviceId: string;
  seq: number;
  instanceId: string;
  type: OpType;
  entityId: string;
  payload: FieldValues;
  /** Values the client saw before the change (compare-and-set per field). Absent for create/move/delete. */
  expected?: FieldValues;
  /** Device time, informational only (E5). */
  clientAt: string;
}

/** Local queue entry: the operation plus bookkeeping that never leaves the device. */
export interface QueuedOperation extends Operation {
  userId: string;
  /** > 0 once the op was handed to the transport: from then on it is immutable (same opId = same content). */
  attempts: number;
  /** Local clock (ms) when the op entered the queue: retention after a forced logout (C36). */
  enqueuedAt: number;
  /** Local only: the template (or created parent) the op belongs to, for access loss and create+delete. */
  rootId?: string;
}

export interface EnqueueInput {
  type: OpType;
  entityId: string;
  payload?: FieldValues;
  expected?: FieldValues;
  rootId?: string;
}

export type OpStatus = "applied" | "noop" | "conflict" | "rejected";

/** `current` of a result (OpenAPI, ChangeFeed::current): the record as the change feed shows it. */
export interface CurrentRecord {
  entityType: string;
  entityId: string;
  version?: number;
  data: unknown;
  /** The SERVER root (template); never take it from the client op. */
  rootId?: string;
}

export interface OpResult {
  opId: string;
  status: OpStatus;
  /** e.g. access_revoked, not_found, deleted, limit_exceeded, validation_failed, dependency_failed, op_id_reused. */
  code?: string;
  /** Current server state of the record for conflict / rejected: an envelope, see CurrentRecord (F7b3-04). */
  current?: CurrentRecord | unknown;
  /** limit_exceeded: which quota (extensible: unknown values must not break the client). */
  limit?: string;
}

export type ChangeKind = "upsert" | "delete" | "access_revoked";

export interface Change {
  kind: ChangeKind;
  entityType: string;
  entityId: string;
  version?: number;
  /** Full current state for upsert. */
  data?: unknown;
  /** Template id for records that belong to a template (lets access_revoked drop its runs and items). */
  rootId?: string;
}

export interface ChangesPage {
  changes: Change[];
  cursor: string | null;
  hasMore: boolean;
  /** Cursor older than the server horizon (90 days): push, then full resync (C0 4.6). */
  resetRequired?: boolean;
  /** Rough number of records of a full download (progress text only). */
  estimatedTotal?: number;
}

export interface SyncRequest {
  cursor: string | null;
  ops: Operation[];
}

export interface SyncResponse extends ChangesPage {
  results: OpResult[];
  /** Ops the server did not process (time budget): they stay queued and leave again (idempotent by opId). */
  deferred?: string[];
}

// ── Ports ─────────────────────────────────────────────────────────────

/**
 * Outcome of one transport call. The transport maps HTTP to these kinds (C0 4.5);
 * the engine never sees status codes, headers or tokens.
 */
export type TransportFailure =
  /** 401 after the client's own refresh failed; `code` = refresh_* / account_inactive / ... (C36). */
  | { ok: false; kind: "unauthorized"; code?: string | null }
  /** 403 instance_access_denied (K4): wipe this scope (C35c). */
  | { ok: false; kind: "instance_forbidden" }
  /** 403 without checklists.view: wipe this scope's checklist data (C0 4.4). */
  | { ok: false; kind: "module_forbidden" }
  /** 413 / 422 of the batch structure: split the batch. */
  | { ok: false; kind: "too_large" }
  | { ok: false; kind: "rate_limited"; retryAfter?: number | null }
  /** 426 / problem client_outdated or X-Min-Client-Version above ours: pause, keep the queue (C32). */
  | { ok: false; kind: "client_outdated"; minVersion?: string | null }
  /** Network error, timeout, 5xx: back off, change nothing. */
  | { ok: false; kind: "transient" }
  /** The transport refused before fetch (instance or session changed in another tab). */
  | { ok: false; kind: "scope_changed" };

export type TransportResult<T> = { ok: true; data: T } | TransportFailure;

export interface TransportPort {
  /** Must send `X-Instance-Id: scope.instanceId` and nothing about other scopes. */
  push(scope: Scope, request: SyncRequest): Promise<TransportResult<SyncResponse>>;
  pull(scope: Scope, cursor: string | null, limit: number): Promise<TransportResult<ChangesPage>>;
}

/** Locally stored copy of a server record (template, section, item, run, run item). */
export interface LocalRecord {
  id: string;
  entityType: string;
  version?: number;
  data: unknown;
  rootId?: string;
}

/**
 * Persistence. Implementations: in-memory (tests, web without "trusted device"),
 * encrypted IndexedDB (web), SQLCipher (mobile), Rust store (desktop).
 * Every method is scoped: an implementation must never return data of another scope.
 */
export interface StoragePort {
  loadOperations(scope: Scope): Promise<QueuedOperation[]>;
  putOperations(scope: Scope, ops: QueuedOperation[]): Promise<void>;
  deleteOperations(scope: Scope, opIds: string[]): Promise<void>;
  getMeta<T = unknown>(scope: Scope, key: string): Promise<T | undefined>;
  setMeta(scope: Scope, key: string, value: unknown): Promise<void>;
  deleteMeta(scope: Scope, key: string): Promise<void>;
  putRecords(scope: Scope, records: LocalRecord[]): Promise<void>;
  deleteRecords(scope: Scope, ids: string[]): Promise<void>;
  listRecords(scope: Scope): Promise<LocalRecord[]>;
  /** Drops the local copy (records), keeps the queue and meta. */
  clearRecords(scope: Scope): Promise<void>;
  /** Drops everything of the scope (copy, queue, meta, key). */
  wipeScope(scope: Scope): Promise<void>;
  listScopes(): Promise<Scope[]>;
  // A storage MAY close wiped scopes (S01) and accept writes again only in a new session that the PLATFORM opens
  // at sign-in (web: EncryptedIdbStorage.openSession). The engine never re-opens anything (N7).
}

/**
 * Thrown by a storage for a write into a scope that was wiped (logout, forced logout, 403) and not re-opened
 * for a new session (S01). The engine stops instead of retrying.
 */
export class ScopeClosedError extends Error {
  constructor(message = "The offline scope was wiped and is closed") {
    super(message);
    this.name = "ScopeClosedError";
  }
}

export interface ClockPort {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface RandomPort {
  getRandomValues<T extends Uint8Array>(array: T): T;
}

/** Cross-tab / cross-window mutual exclusion (web: Web Locks). */
export interface LockPort {
  /**
   * Runs `fn` holding the lock `name`. `ifAvailable` (H4-01): never wait; `fn(false)` when someone else holds it.
   * Implementations without that option call `fn()` (treated as acquired).
   */
  withLock<T>(name: string, fn: (acquired?: boolean) => Promise<T>, options?: { ifAvailable?: boolean }): Promise<T>;
}

/** Hint only (C41): never decides about the session or about deleting data. */
export interface ConnectivityPort {
  subscribe(listener: (online: boolean) => void): () => void;
}

/** The verified session (from /auth/me, not from localStorage): who may send this queue (C37). */
export interface SessionPort {
  currentUserId(): string | null;
}
