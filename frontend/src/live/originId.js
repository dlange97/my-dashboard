// SR-L16 / D-L11: random id of THIS tab (desktop: of this process), new at every start, kept only in memory
// (sessionStorage would be copied into a duplicated tab). Sent as `X-Client-Origin` with our writes; the hub
// returns it only on the actor's own topics, so the echo of our own change is recognised and not refetched (AC-8).

export const CLIENT_ORIGIN_HEADER = "X-Client-Origin";

let originId = null;

function randomId() {
  const cryptoApi = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (typeof cryptoApi?.randomUUID === "function") return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof cryptoApi?.getRandomValues === "function") cryptoApi.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The origin id of this tab (created on first use, 32–36 chars of [0-9a-f-]). */
export function clientOriginId() {
  if (originId === null) originId = randomId();
  return originId;
}

/** true when the envelope is the echo of a write sent by this tab. Compared only with our own id (SR-L41). */
export function isOwnOrigin(envelope) {
  return originId !== null && typeof envelope?.originId === "string" && envelope.originId === originId;
}

/** L2W-07 (SR-L16): a sign-out or an account switch in this tab starts a new id, so two accounts used one
 * after the other never share an origin. */
export function resetClientOrigin() {
  originId = null;
}

/** Tests only: a new tab. */
export function resetClientOriginForTests() {
  resetClientOrigin();
}
