// Variant A of the threat model (SR-C34, §2.12): AES-GCM 256 with a NON-extractable CryptoKey per
// (userId, instanceId), a fresh random 96-bit IV per write and AAD = "store|id|userId|instanceId".
// What it gives: crypto-shredding (delete the key = leftovers unreadable) and no plaintext in profile files.
// What it does NOT give: protection against XSS or anyone running code in this origin (they can call
// decrypt), nor against a forensic copy of the whole browser profile (the key material lives there too).

const ALGORITHM = "AES-GCM";
export const IV_BYTES = 12;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function aadFor(store, id, scope) {
  return encoder.encode(`${store}|${id}|${scope.userId}|${scope.instanceId}`);
}

/** @param {SubtleCrypto} subtle */
export function generateScopeKey(subtle) {
  return subtle.generateKey({ name: ALGORITHM, length: 256 }, false, ["encrypt", "decrypt"]);
}

/**
 * @param {Crypto} webCrypto
 * @returns {Promise<{ iv: Uint8Array, ct: ArrayBuffer }>}
 */
export async function sealJson(webCrypto, key, aad, value) {
  const iv = webCrypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = await webCrypto.subtle.encrypt({ name: ALGORITHM, iv, additionalData: aad }, key, encoder.encode(JSON.stringify(value)));
  return { iv, ct };
}

/** Throws (OperationError) when the key, the IV or the AAD do not match: a moved or tampered record. */
export async function openJson(webCrypto, key, aad, { iv, ct }) {
  const plain = await webCrypto.subtle.decrypt({ name: ALGORITHM, iv, additionalData: aad }, key, ct);
  return JSON.parse(decoder.decode(plain));
}
