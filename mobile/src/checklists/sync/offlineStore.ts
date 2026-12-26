// Lifecycle of the offline checklist store on the phone (when data is created and when it is deleted).
//
// SR-C36 (G7): the phone is a TOKEN client: every end of the session that is not transient wipes everything
//   (sessionEndAction with persistentAllowed=false always says wipe_all); a transient refresh failure deletes nothing.
// SR-C35: explicit sign-out wipes everything; another user signing in wipes the previous user before anything
//   renders; 403 instance wipes that instance only; switching the instance deletes nothing.
// SR-C38: enforceRetention at sign-in: min(30 days, session TTL) without a successful sync.
// S01: every wipe first stops the attached sync engines, then deletes; the store refuses writes into wiped scopes.
// An interrupted wipe (app killed) is finished by start() at the next launch.
import {
  SyncRegistry,
  enforceRetention,
  sessionEndAction,
  type FlushProgress,
  type FlushResult,
  type Scope,
  type SyncHooks,
} from "@mydashboard/sync-core";
import { SqliteStorage } from "../storage/SqliteStorage";
import { expoSqlDriver, secureSecretStore, type SecretStore, type SqlDriver } from "../storage/driver";
import { memoryLock, mobileSession, nativeRandom, netInfoConnectivity } from "./ports";
import { createMobileTransport } from "./transport";
import type { ClockPort, ConnectivityPort, RandomPort, TransportPort } from "@mydashboard/sync-core";

/** Local "needs attention" list of a scope (copies of server data, minimal: F7b3-02). */
export const ATTENTION_META_KEY = "attention";

/** A newer sign-out / forced logout / sign-in happened while this sign-in was running: it must not open. */
export class SessionSupersededError extends Error {
  constructor() {
    super("The session ended while signing in");
    this.name = "SessionSupersededError";
  }
}

export interface SyncController {
  stopAll(): Promise<void>;
  stopScope(scope: Scope): Promise<void>;
  flush(onProgress?: (progress: FlushProgress) => void): Promise<FlushResult>;
}

export interface OfflineStoreDeps {
  driver: SqlDriver;
  secrets: SecretStore;
  random: RandomPort;
  now?: () => number;
}

export type OfflineStore = ReturnType<typeof createOfflineStore>;

export function createOfflineStore({ driver, secrets, random, now = () => Date.now() }: OfflineStoreDeps) {
  const storage = new SqliteStorage({ driver, secrets, random });
  const controllers = new Set<SyncController>();
  let started: Promise<void> | null = null;
  const start = (): Promise<void> => {
    if (!started) started = storage.completePendingWipe().then(() => undefined, () => undefined);
    return started;
  };

  const stopEngines = async () => {
    await Promise.all([...controllers].map((c) => c.stopAll().catch(() => {})));
  };

  // CM-02: session epochs. Every end of a session bumps the epoch at once (synchronously) and queues its wipe;
  // a sign-in waits for the queued wipes, so a late wipe never closes or deletes a session opened after it, and
  // a sign-in overtaken by a newer end of session does not open the store.
  let epoch = 0;
  let ending: Promise<unknown> = Promise.resolve();
  const endSession = (): Promise<number> => {
    epoch += 1;
    storage.closeSession();
    const run = ending.then(async () => {
      await stopEngines();
      return (await storage.wipeAll()).lostChanges;
    });
    ending = run.catch(() => undefined);
    return run;
  };

  return {
    storage,

    /** Once per launch, before any screen reads the store: finishes an interrupted wipe. */
    start,

    /** Current session epoch (AuthContext uses it to drop late steps of an older session). */
    epoch: () => epoch,

    /**
     * Sign-in (and app start with a stored session) of `userId`, the id from the access token. Other users'
     * data goes first (SR-C35b), then the session opens and stale copies are dropped (SR-C38).
     * Fails closed (CM-03): when other users' data cannot be wiped this throws and the caller must not sign in.
     */
    async onSignedIn(userId: string, sessionTtlMs?: number | null): Promise<void> {
      const mine = ++epoch;
      await ending;
      await start();
      if (storage.sessionUserId && storage.sessionUserId !== userId) await stopEngines();
      await storage.wipeOtherUsers(userId);
      if (epoch !== mine) throw new SessionSupersededError();
      storage.openSession(userId);
      await enforceRetention(storage, now(), sessionTtlMs ?? null).catch(() => undefined);
    },

    /**
     * Forced logout (refresh refused, 401 after refresh). `code` = refresh code when known; for a token client
     * anything but "transient" wipes. Returns the number of unsent changes that were lost (a number only).
     */
    async onSessionEnded(code: string | null = null): Promise<number> {
      const action = sessionEndAction(code ?? "unknown", { persistentAllowed: false, clientType: "token" });
      if (action === "none") return 0;
      return endSession();
    },

    /** Explicit sign-out: everything goes (SR-C35a). Returns the number of unsent changes that were lost. */
    onLogout(): Promise<number> {
      return endSession();
    },

    /** 403 instance / no checklists.view in that instance: only that scope goes (SR-C35c). */
    async onScopeForbidden(scope: Scope): Promise<void> {
      await Promise.all([...controllers].map((c) => c.stopScope(scope).catch(() => {})));
      await storage.wipeScope(scope);
    },

    attachSync(controller: SyncController): () => void {
      controllers.add(controller);
      return () => {
        controllers.delete(controller);
      };
    },

    /** Unsent changes of the signed-in user (the sign-out dialog). */
    pendingChanges(userId: string | null): Promise<number> {
      return userId ? storage.pendingCount(userId).catch(() => 0) : Promise.resolve(0);
    },

    /** "Send and sign out": sends every queue of the user with progress. */
    flushPending(onProgress?: (progress: FlushProgress) => void): Promise<FlushResult> {
      const first = [...controllers][0];
      return first ? first.flush(onProgress) : Promise.resolve({ sent: 0, total: 0, failed: 0 });
    },
  };
}

let singleton: OfflineStore | null = null;

/** The app's store: expo-sqlite files, keys in the keychain, the OS CSPRNG. */
export function offlineStore(): OfflineStore {
  if (!singleton) singleton = createOfflineStore({ driver: expoSqlDriver, secrets: secureSecretStore, random: nativeRandom });
  return singleton;
}

/** Tests: replace (or reset with null) the app's store. */
export function __setOfflineStoreForTests(store: OfflineStore | null): void {
  singleton = store;
}

export interface MobileSyncOptions {
  userId: string;
  /** The signed-in user of the app (AuthContext, from /auth/me). */
  currentUserId: () => string | null;
  /** The user of the access token (session.ts). */
  tokenUserId: () => string | null;
  hooks?: SyncHooks;
  store?: OfflineStore;
  transport?: TransportPort;
  connectivity?: ConnectivityPort;
  /** Tests: manual clock and fixed jitter. */
  clock?: ClockPort;
  jitterRandom?: () => number;
}

/** Sync registry of the signed-in user (one engine per instance, C37). */
export function createMobileSync({

  currentUserId,
  tokenUserId,
  hooks = {},
  store = offlineStore(),
  transport = createMobileTransport(),
  connectivity = netInfoConnectivity(),
  clock,
  jitterRandom,
}: MobileSyncOptions) {
  const storage = store.storage;
  const registry: SyncRegistry = new SyncRegistry({
    storage,
    transport,
    session: mobileSession({ tokenUserId, appUserId: currentUserId, storeUserId: () => storage.sessionUserId }),
    lock: memoryLock(),
    connectivity,
    random: nativeRandom,
    ...(clock ? { clock } : {}),
    ...(jitterRandom ? { jitterRandom } : {}),
    hooks: {
      ...hooks,
      async onInstanceForbidden(scope) {
        // S01: stop the engine first, then wipe that instance only.
        await registry.drop(scope);
        await store.onScopeForbidden(scope);
        await hooks.onInstanceForbidden?.(scope);
      },
    },
  });
  const detach = store.attachSync({
    stopAll: () => registry.dropAll(),
    stopScope: (scope) => registry.drop(scope),
    flush: (onProgress) => registry.flush(onProgress),
  });

  return {
    registry,
    storage,
    dispose: async () => {
      detach();
      await registry.dropAll();
    },
  };
}
