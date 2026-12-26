// SR-L16 / D-L11: random id of this app process, new at every start and after every sign-out, kept only in
// memory. Sent as `X-Client-Origin` with our writes; the hub returns it only on the actor's own topics.
import * as Crypto from "expo-crypto";

export const CLIENT_ORIGIN_HEADER = "X-Client-Origin";

let originId: string | null = null;

/** Services whose CORS/contract take the header; translation does not. */
const ORIGIN_PATHS = /^\/(auth|dashboard|events|notification)(\/|\?|$)/;

export function sendsClientOrigin(method: string | undefined, url: string | undefined): boolean {
  const verb = (method ?? "get").toLowerCase();
  return verb !== "get" && verb !== "head" && ORIGIN_PATHS.test(url ?? "");
}

export function clientOriginId(): string {
  if (originId === null) originId = Crypto.randomUUID();
  return originId;
}

/** true when the envelope is the echo of a write sent by this app (SR-L41: compared only with our own id). */
export function isOwnOrigin(envelope: { originId?: string }): boolean {
  return originId !== null && envelope.originId === originId;
}

export function resetClientOrigin(): void {
  originId = null;
}
