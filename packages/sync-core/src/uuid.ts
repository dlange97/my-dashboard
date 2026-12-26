import type { RandomPort } from "./types";

const HEX: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

/**
 * UUID v7 (RFC 9562): 48-bit Unix ms timestamp + version + 74 random bits.
 * A wrong device clock only affects ordering hints, never uniqueness (E5).
 */
export function uuidv7(nowMs: number, random: RandomPort): string {
  const bytes = random.getRandomValues(new Uint8Array(16));
  let ts = Math.max(0, Math.floor(nowMs));
  for (let i = 5; i >= 0; i -= 1) {
    bytes[i] = ts % 256;
    ts = Math.floor(ts / 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x70; // version 7
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10
  const h = Array.from(bytes, (b) => HEX[b]);
  return `${h.slice(0, 4).join("")}-${h.slice(4, 6).join("")}-${h.slice(6, 8).join("")}-${h.slice(8, 10).join("")}-${h.slice(10).join("")}`;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Default random source: WebCrypto (browsers, Node >= 19, RN with a getRandomValues polyfill). */
export function defaultRandom(): RandomPort {
  const c = (globalThis as { crypto?: RandomPort }).crypto;
  if (!c?.getRandomValues) throw new Error("sync-core: no crypto.getRandomValues, inject a RandomPort");
  return { getRandomValues: (array) => c.getRandomValues(array) };
}
