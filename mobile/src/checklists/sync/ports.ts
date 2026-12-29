// Platform ports of @mydashboard/sync-core for React Native: lock, connectivity, random, session.
import NetInfo, { type NetInfoState } from "@react-native-community/netinfo";
import * as Crypto from "expo-crypto";
import type { ConnectivityPort, LockPort, RandomPort, SessionPort } from "@mydashboard/sync-core";

/** OS CSPRNG (expo-crypto). Hermes has no crypto.getRandomValues of its own. */
export const nativeRandom: RandomPort = {
  getRandomValues: (array) => Crypto.getRandomValues(array),
};

/**
 * One JS process, so a mutex in memory is enough. `ifAvailable` (H4-01, "Undo"): a held lock gives fn(false) at
 * once and never waits, so "Undo" cannot slip in between a planned batch and its send.
 */
export function memoryLock(): LockPort {
  const held = new Map<string, Promise<void>>();
  return {
    async withLock(name, fn, options) {
      if (options?.ifAvailable && held.has(name)) return fn(false);
      while (held.has(name)) await held.get(name);
      let release: () => void = () => {};
      held.set(name, new Promise<void>((resolve) => (release = resolve)));
      try {
        return await fn(true);
      } finally {
        held.delete(name);
        release();
      }
    },
  };
}

/** Online = connected and the internet not known to be unreachable. */
export function isOnline(state: Pick<NetInfoState, "isConnected" | "isInternetReachable"> | null | undefined): boolean {
  return Boolean(state?.isConnected) && state?.isInternetReachable !== false;
}

/** C41: NetInfo is a hint only (shortens a network backoff, triggers a sync); it never ends a session or deletes data. */
export function netInfoConnectivity(netInfo: Pick<typeof NetInfo, "addEventListener"> = NetInfo): ConnectivityPort {
  return {
    subscribe(listener) {
      let last: boolean | null = null;
      const unsubscribe = netInfo.addEventListener((state) => {
        const online = isOnline(state);
        if (online === last) return;
        last = online;
        listener(online);
      });
      return () => unsubscribe();
    },
  };
}

/**
 * C37: who may send the queue. The user id comes from the access token in the keychain (issued by the server),
 * and counts only while it equals the signed-in user of the app and the offline store's session is that user's.
 */
export function mobileSession(deps: { tokenUserId: () => string | null; appUserId: () => string | null; storeUserId: () => string | null }): SessionPort {
  return {
    currentUserId() {
      const fromToken = deps.tokenUserId();
      if (!fromToken) return null;
      return fromToken === deps.appUserId() && fromToken === deps.storeUserId() ? fromToken : null;
    },
  };
}
