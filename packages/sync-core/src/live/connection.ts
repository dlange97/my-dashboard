// One live connection to the Mercure hub (L2 web/desktop, L3 mobile): token reuse, the stream, reconnects.
// Platform-free: the host injects fetch (browser fetch, webview fetch, expo/fetch), how a token is issued
// (web: cookie, nothing in JS; desktop/mobile: bearer in memory) and timers. SR-L45 (as replaced 2026-12-26),
// SR-L47, SR-L48, P7.
import type { ClockPort } from "../types";
import { hubQuery, liveTopics, parseLiveEnvelope, RecentIds } from "./envelope";
import type { LiveEnvelope } from "./envelope";
import { readEventStream, SSE_MAX_EVENT_CHARS, SseLimitError } from "./sse";
import type { ByteStream } from "./sse";

/** What the host's token call returns, already checked: the hub URL is the host's decision (same origin). */
export interface LiveToken {
  /** Absolute or same-origin hub URL WITHOUT a query. */
  hubUrl: string;
  topics: string[];
  /** Local clock, ms. */
  expiresAtMs: number;
  /** Extra request headers for the stream (bearer clients: Authorization). Never put into the URL. */
  headers?: Record<string, string>;
  /** Web: "include" (the HttpOnly hub cookie); token clients: "omit". */
  credentials?: "include" | "omit" | "same-origin";
}

/** A failed token call: `status` 401 ends the connection (the host's session path decides), 429 honours retryAfter. */
export interface LiveTokenFailure {
  status?: number;
  retryAfter?: number | null;
}

export interface LiveFetchInit {
  method: "GET";
  headers: Record<string, string>;
  credentials?: "include" | "omit" | "same-origin";
  signal: AbortSignal;
  cache?: "no-store";
  /** L2W-06: the hub never redirects; a redirect fails the attempt (defence in depth, also for mobile). */
  redirect?: "error";
}
export interface LiveFetchResponse {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  body: ByteStream | null;
}

export type LiveState = "idle" | "connecting" | "open" | "waiting" | "stopped" | "unauthorized";
export type LiveCloseReason =
  | "planned" // clean end of the stream (the hub closes before exp, write_timeout)
  | "network"
  | "unauthorized" // 401 from the hub
  | "forbidden"
  | "rate_limited"
  | "server"
  | "too_large"
  | "idle" // no byte (not even a heartbeat) for idleTimeoutMs
  | "expired" // stream open past the token's expiry
  | "renew" // the host asked for a new token (permissions, membership)
  | "no_topics"
  | "token_failed";

export interface LiveStatus {
  state: LiveState;
  /** Why the last stream ended (state "waiting"/"connecting" after a close). */
  reason?: LiveCloseReason;
  /** Delay before the next attempt (state "waiting"). */
  retryInMs?: number;
}

export interface LiveConnectionOptions {
  fetch: (url: string, init: LiveFetchInit) => Promise<LiveFetchResponse>;
  /** Issues a NEW token (POST /auth/live/token). Rejects with a LiveTokenFailure-like error. */
  issueToken: () => Promise<LiveToken>;
  onEnvelope: (envelope: LiveEnvelope) => void;
  onStatus?: (status: LiveStatus) => void;
  /** Dropped events (bad JSON, unknown event, oversized): a counter for diagnostics, never shown to the user. */
  onRejected?: (reason: string) => void;
  clock?: ClockPort;
  random?: () => number;
  createAbortController?: () => AbortController;
  /** SR-L45: a token is reused while it has at least this much left. */
  minTokenValidityMs?: number;
  /** Heartbeat is 30 s; nothing for this long = a dead connection (sleep, network change: SR-L47). */
  idleTimeoutMs?: number;
  /** A clean end after at least this long is a planned close: reconnect at once, without backoff. */
  plannedMinMs?: number;
  maxEventChars?: number;
}

export const LIVE_MIN_TOKEN_VALIDITY_MS = 120_000;
export const LIVE_IDLE_TIMEOUT_MS = 75_000;
export const LIVE_PLANNED_MIN_MS = 30_000;
export const LIVE_BACKOFF_BASE_MS = 1_000;
export const LIVE_BACKOFF_MAX_MS = 60_000;
/** A server Retry-After is a floor, capped so a bogus value cannot stop live updates for long. */
export const LIVE_MAX_RETRY_AFTER_MS = 15 * 60_000;

/** SR-L45: full jitter, 1 s × 2^attempt, at most 60 s. */
export function fullJitterDelay(attempt: number, random: () => number = Math.random, baseMs = LIVE_BACKOFF_BASE_MS, maxMs = LIVE_BACKOFF_MAX_MS): number {
  const ceiling = Math.min(maxMs, baseMs * 2 ** Math.min(Math.max(0, attempt), 16));
  return Math.floor(random() * ceiling);
}

/** Retry-After in seconds (header or ApiError field) → ms, or null. HTTP-dates are ignored (backoff instead). */
export function retryAfterMs(value: unknown): number | null {
  const seconds = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN;
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, LIVE_MAX_RETRY_AFTER_MS) : null;
}

const defaultClock: ClockPort = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as Parameters<typeof clearTimeout>[0]),
};

interface Attempt {
  controller: AbortController;
  abortReason: LiveCloseReason | "stop" | null;
}

/**
 * Keeps one stream open while started. The loop is sequential, so token issuing is single-flight by
 * construction. Nothing secret is ever put into the URL, an error message or a status.
 */
export class LiveConnection {
  private readonly opts: Required<Omit<LiveConnectionOptions, "onStatus" | "onRejected">> &
    Pick<LiveConnectionOptions, "onStatus" | "onRejected">;
  private running = false;
  private runId = 0;
  private token: LiveToken | null = null;
  private attempts = 0;
  private unauthorizedInARow = 0;
  private current: Attempt | null = null;
  private sleepTimer: unknown = null;
  private wake: (() => void) | null = null;
  private readonly seen = new RecentIds(512);
  private lastStatus: LiveStatus = { state: "idle" };

  constructor(options: LiveConnectionOptions) {
    this.opts = {
      clock: defaultClock,
      random: Math.random,
      createAbortController: () => new AbortController(),
      minTokenValidityMs: LIVE_MIN_TOKEN_VALIDITY_MS,
      idleTimeoutMs: LIVE_IDLE_TIMEOUT_MS,
      plannedMinMs: LIVE_PLANNED_MIN_MS,
      maxEventChars: SSE_MAX_EVENT_CHARS,
      ...options,
    };
  }

  get status(): LiveStatus {
    return this.lastStatus;
  }

  get started(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.runId += 1;
    this.attempts = 0;
    void this.loop(this.runId);
  }

  /**
   * Closes the stream and forgets the token (logout, account switch, hidden for long: SR-L35).
   * `keepToken` is a pause of the SAME session (mobile leaving the foreground, L3): the token stays in memory
   * for the next `start()` (at most 8 valid tokens per user, D-L14) and so do the seen event ids.
   */
  stop(options: { keepToken?: boolean } = {}): void {
    const wasRunning = this.running;
    this.running = false;
    this.runId += 1;
    if (!options.keepToken) {
      this.token = null;
      this.seen.clear();
    }
    this.abortCurrent("stop");
    this.cancelSleep();
    if (wasRunning || this.lastStatus.state !== "stopped") this.emit({ state: "stopped" });
  }

  /** New token and stream now (E10 permissions, E11 membership: other topics). No backoff. */
  renew(): void {
    this.token = null;
    if (!this.running) return;
    if (this.current) this.abortCurrent("renew");
    else this.cancelSleep(); // waiting: try again right away
  }

  /** The network is back / the app woke up: skip the remaining backoff (SR-L47). */
  nudge(): void {
    if (this.running && !this.current) this.cancelSleep();
  }

  private emit(status: LiveStatus): void {
    this.lastStatus = status;
    try {
      this.opts.onStatus?.(status);
    } catch {
      // a faulty listener must not break the loop
    }
  }

  private abortCurrent(reason: Attempt["abortReason"]): void {
    const attempt = this.current;
    if (!attempt) return;
    attempt.abortReason = reason;
    try {
      attempt.controller.abort();
    } catch {
      // already aborted
    }
  }

  private cancelSleep(): void {
    if (this.sleepTimer !== null) this.opts.clock.clearTimeout(this.sleepTimer);
    this.sleepTimer = null;
    const wake = this.wake;
    this.wake = null;
    wake?.();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.wake = resolve;
      this.sleepTimer = this.opts.clock.setTimeout(() => {
        this.sleepTimer = null;
        this.wake = null;
        resolve();
      }, ms);
    });
  }

  private backoff(floorMs: number | null = null): number {
    const delay = fullJitterDelay(this.attempts, this.opts.random);
    this.attempts += 1;
    return floorMs !== null ? Math.max(delay, floorMs) : delay;
  }

  private async loop(id: number): Promise<void> {
    while (this.running && id === this.runId) {
      let delay: number | null;
      try {
        delay = await this.attempt(id);
      } catch {
        delay = this.backoff();
      }
      if (delay === null || !this.running || id !== this.runId) return;
      if (delay > 0) {
        this.emit({ ...this.lastStatus, state: "waiting", retryInMs: delay });
        await this.sleep(delay);
      }
    }
  }

  private async ensureToken(id: number): Promise<LiveToken | number | null> {
    const now = this.opts.clock.now();
    if (this.token && this.token.expiresAtMs - now >= this.opts.minTokenValidityMs) return this.token;
    this.token = null;
    try {
      const issued = await this.opts.issueToken();
      // stopped (logout) while the token was being issued: it is not kept, not even in memory
      if (!this.running || id !== this.runId) return null;
      const topics = liveTopics(issued?.topics);
      if (typeof issued?.hubUrl !== "string" || issued.hubUrl === "" || issued.hubUrl.includes("?") || issued.hubUrl.includes("#")) {
        return this.closed("token_failed", this.backoff());
      }
      if (topics.length === 0) return this.closed("no_topics", this.backoff(LIVE_BACKOFF_MAX_MS));
      // A token without a usable expiry would be dropped at once and re-issued in a tight loop (live_token_limit).
      if (typeof issued.expiresAtMs !== "number" || !Number.isFinite(issued.expiresAtMs) || issued.expiresAtMs <= this.opts.clock.now()) {
        return this.closed("token_failed", this.backoff());
      }
      this.token = { ...issued, topics };
      return this.token;
    } catch (error) {
      if (!this.running || id !== this.runId) return null;
      const failure = (error ?? {}) as LiveTokenFailure;
      if (failure.status === 401) {
        // The session itself is gone: the host's K1 path (refresh, forced logout) owns this, never a retry loop.
        this.running = false;
        this.emit({ state: "unauthorized", reason: "token_failed" });
        return null;
      }
      if (failure.status === 429) return this.closed("rate_limited", this.backoff(retryAfterMs(failure.retryAfter)));
      if (failure.status === 403) return this.closed("forbidden", this.backoff(LIVE_BACKOFF_MAX_MS));
      return this.closed("token_failed", this.backoff());
    }
  }

  private closed(reason: LiveCloseReason, delay: number): number {
    this.lastStatus = { state: "waiting", reason };
    return delay;
  }

  /** One connection attempt. Returns the delay before the next one, or null to leave the loop. */
  private async attempt(id: number): Promise<number | null> {
    this.emit({ ...this.lastStatus, state: "connecting", retryInMs: undefined });
    const token = await this.ensureToken(id);
    if (token === null || typeof token === "number") return token;
    if (!this.running || id !== this.runId) return null;

    const attempt: Attempt = { controller: this.opts.createAbortController(), abortReason: null };
    this.current = attempt;
    const clock = this.opts.clock;
    let idleTimer: unknown = null;
    let expiryTimer: unknown = null;
    const armIdle = () => {
      if (idleTimer !== null) clock.clearTimeout(idleTimer);
      idleTimer = clock.setTimeout(() => this.abortCurrentIf(attempt, "idle"), this.opts.idleTimeoutMs);
    };
    const clearTimers = () => {
      if (idleTimer !== null) clock.clearTimeout(idleTimer);
      if (expiryTimer !== null) clock.clearTimeout(expiryTimer);
      idleTimer = null;
      expiryTimer = null;
    };

    let openedAt: number | null = null;
    try {
      armIdle();
      let response: LiveFetchResponse;
      try {
        response = await this.opts.fetch(`${token.hubUrl}?${hubQuery(token.topics)}`, {
          method: "GET",
          headers: { Accept: "text/event-stream", ...(token.headers ?? {}) },
          ...(token.credentials ? { credentials: token.credentials } : {}),
          signal: attempt.controller.signal,
          cache: "no-store",
          redirect: "error",
        });
      } catch {
        // P7: expo/fetch rejects with "Fetch request has been canceled", not AbortError: decide by signal.aborted.
        return this.afterAbortOr(attempt, "network");
      }
      if (attempt.controller.signal.aborted) return this.afterAbortOr(attempt, "network");

      if (response.status === 401) {
        this.token = null;
        this.unauthorizedInARow += 1;
        // One immediate retry with a fresh token (expired between issue and connect); then backoff.
        return this.closed("unauthorized", this.unauthorizedInARow === 1 ? 0 : this.backoff());
      }
      if (response.status === 403) {
        this.token = null;
        return this.closed("forbidden", this.backoff());
      }
      if (response.status === 429) return this.closed("rate_limited", this.backoff(retryAfterMs(response.headers.get("Retry-After"))));
      const type = response.headers.get("Content-Type") ?? "";
      if (!response.ok || !response.body || !type.toLowerCase().startsWith("text/event-stream")) {
        return this.closed("server", this.backoff());
      }

      this.unauthorizedInARow = 0;
      openedAt = clock.now();
      const untilExpiry = token.expiresAtMs - openedAt + 5_000;
      expiryTimer = clock.setTimeout(() => this.abortCurrentIf(attempt, "expired"), Math.max(untilExpiry, 1_000));
      this.emit({ state: "open" });

      try {
        await readEventStream(response.body, {
          maxEventChars: this.opts.maxEventChars,
          onChunk: armIdle,
          onEvent: (event) => {
            if (attempt.abortReason !== null || id !== this.runId) return;
            if (event.type !== "message") return; // the hub only sends plain messages
            const check = parseLiveEnvelope(event.data);
            if (!check.ok) {
              this.reject(check.reason);
              return;
            }
            if (!this.seen.add(check.envelope.eventId)) return; // replayed or duplicated
            try {
              this.opts.onEnvelope(check.envelope);
            } catch {
              // a faulty consumer must not close the stream
            }
          },
        });
      } catch (error) {
        if (error instanceof SseLimitError && !attempt.controller.signal.aborted) {
          this.abortCurrentIf(attempt, "too_large");
          this.reject("too_large");
          return this.closed("too_large", this.backoff());
        }
        return this.afterAbortOr(attempt, "network");
      }
      if (attempt.controller.signal.aborted) return this.afterAbortOr(attempt, "network");
      // Clean end. SR-L45: the hub closes on its own schedule (475–595 s): reconnect at once, it already jittered.
      if (clock.now() - openedAt >= this.opts.plannedMinMs) {
        this.attempts = 0;
        return this.closed("planned", 0);
      }
      return this.closed("planned", this.backoff());
    } finally {
      clearTimers();
      if (this.current === attempt) this.current = null;
    }
  }

  private abortCurrentIf(attempt: Attempt, reason: LiveCloseReason): void {
    if (this.current === attempt && attempt.abortReason === null) this.abortCurrent(reason);
  }

  private afterAbortOr(attempt: Attempt, fallback: LiveCloseReason): number | null {
    const reason = attempt.abortReason;
    if (reason === "stop") return null;
    if (reason === "renew") return this.closed("renew", 0);
    if (reason === "expired") {
      this.token = null;
      return this.closed("expired", 0);
    }
    if (reason === "idle") return this.closed("idle", this.backoff());
    if (reason === "too_large") return this.closed("too_large", this.backoff());
    return this.closed(fallback, this.backoff());
  }

  private reject(reason: string): void {
    try {
      this.opts.onRejected?.(reason);
    } catch {
      // diagnostics only
    }
  }
}
