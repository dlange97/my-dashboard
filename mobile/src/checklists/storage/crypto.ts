// Record encryption of the offline checklist store (threat model SR-C39, fallback for Expo Go).
//
// SQLCipher does not run in Expo Go (expo-sqlite docs: "SQLCipher is not supported on Expo Go"; without it
// `PRAGMA key` silently does nothing) and expo-crypto got AES only in SDK 55. So every stored value is sealed
// here: AES-256-GCM (@noble/ciphers, pure JS, audited, no dependencies), a fresh random 96-bit IV per write
// (expo-crypto getRandomValues = the OS CSPRNG) and AAD = "store|id|userId|instanceId", so a value moved to
// another row, table or scope fails to open. The 256-bit key is random, one per (user, instance), and lives in
// expo-secure-store (Keychain / Android Keystore), never in the database.
//
// What it gives: crypto-shredding (delete the key = the file and any leftover pages are unreadable), no plain
// text in the database file, its journal or a copied file. What it does NOT give: protection against code
// running inside the app (it can call open()) or against a rooted device that reads the Keystore.
import { gcm } from "@noble/ciphers/aes.js";
import { bytesToUtf8, utf8ToBytes } from "@noble/ciphers/utils.js";
import type { RandomPort, Scope } from "@mydashboard/sync-core";

export const KEY_BYTES = 32;
export const IV_BYTES = 12;
/** Version prefix of a sealed value: lets a later format (e.g. native AES) coexist. */
const FORMAT = "g1:";

export type StoreName = "ops" | "records" | "meta";

export function aadFor(store: StoreName, id: string, scope: Scope): Uint8Array {
  return utf8ToBytes(`${store}|${id}|${scope.userId}|${scope.instanceId}`);
}

export function generateKey(random: RandomPort): Uint8Array {
  return random.getRandomValues(new Uint8Array(KEY_BYTES));
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_INDEX: Record<string, number> = Object.fromEntries([...B64].map((c, i) => [c, i]));

/** Base64 without atob/btoa (not guaranteed on every engine). */
export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? B64[n & 63] : "=";
  }
  return out;
}

export function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/=+$/, "");
  if (!/^[A-Za-z0-9+/]*$/.test(clean)) throw new Error("Invalid base64");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let index = 0;
  for (const char of clean) {
    value = (value << 6) | B64_INDEX[char];
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[index++] = (value >> bits) & 0xff;
    }
  }
  return out.subarray(0, index);
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function fromHex(text: string): Uint8Array {
  if (!/^([0-9a-f]{2})*$/.test(text)) throw new Error("Invalid hex");
  const out = new Uint8Array(text.length / 2);
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** JSON value -> "g1:" + base64(iv || ciphertext || tag). */
export function sealJson(key: Uint8Array, aad: Uint8Array, value: unknown, random: RandomPort): string {
  if (key.length !== KEY_BYTES) throw new Error("Wrong key size");
  const iv = random.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = gcm(key, iv, aad).encrypt(utf8ToBytes(JSON.stringify(value ?? null)));
  const out = new Uint8Array(IV_BYTES + sealed.length);
  out.set(iv, 0);
  out.set(sealed, IV_BYTES);
  return FORMAT + toBase64(out);
}

/** Throws when the key, the IV, the tag or the AAD do not match: a moved, tampered or foreign value. */
export function openJson(key: Uint8Array, aad: Uint8Array, sealed: string): unknown {
  if (typeof sealed !== "string" || !sealed.startsWith(FORMAT)) throw new Error("Unknown format");
  const bytes = fromBase64(sealed.slice(FORMAT.length));
  if (bytes.length < IV_BYTES + 16) throw new Error("Truncated value");
  const plain = gcm(key, bytes.subarray(0, IV_BYTES), aad).decrypt(bytes.subarray(IV_BYTES));
  return JSON.parse(bytesToUtf8(plain));
}
