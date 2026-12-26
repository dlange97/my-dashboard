// Test helper: the UI path of "this is my device" (F3: only a signed-in, current tab may opt in).
import { SESSION_USER_KEY } from "../../offline/offlineData";

export function markSignedIn(userId) {
  localStorage.setItem(SESSION_USER_KEY, JSON.stringify({ id: userId }));
}

export async function trustDevice(offline, userId) {
  markSignedIn(userId);
  await offline.onSignedIn(userId);
  const ok = await offline.enableTrustedDevice(userId);
  if (!ok) throw new Error(`enableTrustedDevice(${userId}) was refused`);
  return offline;
}
