// U3 F12: "Not now" of the "Work offline" card (step A), the same rule as the PWA card (UX 2.7): 30 days, the
// third time for good. Its own key: putting off the consent does not hide the installation and vice versa.
export const OFFLINE_CARD_DISMISS_KEY = "dashboard_offline_card";
export const OFFLINE_CARD_SNOOZE_MS = 30 * 24 * 60 * 60 * 1000;
export const OFFLINE_CARD_MAX_DISMISSALS = 3;

function readDismissal(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(OFFLINE_CARD_DISMISS_KEY) ?? "null");
    if (parsed && Number.isInteger(parsed.count) && Number.isFinite(parsed.until)) return parsed;
  } catch {
    // corrupt value: treated as never dismissed
  }
  return { count: 0, until: 0 };
}

export function createOfflineCardSnooze({ storage, now = () => Date.now() } = {}) {
  return {
    hidden() {
      const { count, until } = readDismissal(storage);
      return count >= OFFLINE_CARD_MAX_DISMISSALS || now() < until;
    },
    dismiss() {
      const { count } = readDismissal(storage);
      try {
        storage?.setItem(OFFLINE_CARD_DISMISS_KEY, JSON.stringify({ count: count + 1, until: now() + OFFLINE_CARD_SNOOZE_MS }));
      } catch {
        // storage unavailable: the card comes back next time
      }
    },
  };
}
