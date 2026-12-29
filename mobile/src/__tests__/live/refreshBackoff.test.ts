// L2W-02 on the phone: a transient refresh failure pauses further refreshes; nothing ends the session.
import { __resetSessionForTests, clearSession, noteRefreshFailure, refreshPaused, setTokens } from "../../api/session";

beforeEach(() => __resetSessionForTests());

it("honours Retry-After, backs off, and a new sign-in or sign-out starts over", async () => {
  noteRefreshFailure("30", 0, () => 0);
  expect(refreshPaused(29_000)).toBe(true);
  expect(refreshPaused(30_000)).toBe(false);
  noteRefreshFailure(undefined, 0, () => 1);
  expect(refreshPaused(1_900)).toBe(true);
  expect(refreshPaused(2_000)).toBe(false);
  noteRefreshFailure("99999", 0, () => 0);
  expect(refreshPaused(15 * 60_000)).toBe(false);
  await setTokens("a", "r");
  expect(refreshPaused(0)).toBe(false);
  noteRefreshFailure("30", 0);
  await clearSession();
  expect(refreshPaused(0)).toBe(false);
});
