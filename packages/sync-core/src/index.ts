// @mydashboard/sync-core: shared offline sync core for web, desktop (Tauri) and mobile (Expo).
// No DOM, no React, no HTTP: platforms inject StoragePort, TransportPort, SessionPort and friends.
export * from "./types";
export { uuidv7, UUID_RE, defaultRandom } from "./uuid";
export { MAX_BATCH_OPS, MAX_BATCH_BYTES, planBatch, toWire, utf8Length, requestBytes } from "./batch";
export type { BatchLimits, BatchPlan } from "./batch";
export { Backoff, BACKOFF_STEPS_MS, MAX_RETRY_AFTER_MS } from "./backoff";
export { OperationQueue, QueueLimitError, MAX_QUEUE_SIZE, QUEUE_NEAR_LIMIT } from "./queue";
export { MemoryStorage, scopeKey } from "./memoryStorage";
export {
  SyncEngine,
  systemClock,
  PULL_PAGE_LIMIT,
  SYNC_DEBOUNCE_MS,
  STOP_WAIT_MS,
  DEFERRED_RETRY_MS,
  DEFERRED_STEPS_MS,
  DEFERRED_MAX_RETRIES,
  MAX_PULL_PAGES_PER_CYCLE,
} from "./engine";
export type { SyncState, SyncStatus, SyncOutcome, SyncHooks, SyncEngineOptions, ResultItem, PauseReason, WaitReason } from "./engine";
export { SyncRegistry } from "./registry";
export type { FlushProgress, FlushResult } from "./registry";
export {
  SESSION_END_CODES,
  sessionEndAction,
  keptQueueExpired,
  localValidityMs,
  localCopyExpired,
  MAX_OFFLINE_MS,
  DAY_MS,
  CLOCK_SKEW_MS,
  effectiveNow,
} from "./policy";
export type { SessionEndAction, SessionEndOptions, ClientType, ClockGuard } from "./policy";
export {
  applySessionEnd,
  wipeScopeNow,
  wipeOtherUsers,
  wipeEverything,
  enforceRetention,
  pendingCount,
  markScopeCreated,
} from "./lifecycle";
export type { LifecycleReport, SessionEndCleanup } from "./lifecycle";
// Live updates (L2/L3): SSE parser, envelope validation and the hub connection loop, shared by web, desktop, mobile.
export { SseParser, SseLimitError, readEventStream, SSE_MAX_EVENT_CHARS, SSE_MAX_ID_CHARS } from "./live/sse";
export type { SseEvent, ByteStream, ByteStreamReader, ReadEventStreamOptions } from "./live/sse";
export {
  LIVE_EVENTS,
  LIVE_RESOURCE_TYPES,
  LIVE_ID_RE,
  ORIGIN_ID_RE,
  LIVE_TOPIC_RE,
  MAX_LIVE_TOPICS,
  MAX_ENVELOPE_BYTES,
  parseLiveEnvelope,
  liveTopics,
  hubQuery,
  RecentIds,
} from "./live/envelope";
export type { LiveEnvelope, LiveEventName, LiveResourceType, EnvelopeCheck } from "./live/envelope";
export {
  LiveConnection,
  fullJitterDelay,
  retryAfterMs,
  LIVE_MIN_TOKEN_VALIDITY_MS,
  LIVE_IDLE_TIMEOUT_MS,
  LIVE_PLANNED_MIN_MS,
  LIVE_BACKOFF_BASE_MS,
  LIVE_BACKOFF_MAX_MS,
  LIVE_MAX_RETRY_AFTER_MS,
} from "./live/connection";
export type {
  LiveToken,
  LiveTokenFailure,
  LiveFetchInit,
  LiveFetchResponse,
  LiveState,
  LiveStatus,
  LiveCloseReason,
  LiveConnectionOptions,
} from "./live/connection";
