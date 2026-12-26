// Node's CSPRNG stands in for the native one in tests.
import { webcrypto } from "crypto";

export function getRandomValues<T extends ArrayBufferView>(array: T): T {
  webcrypto.getRandomValues(array as never);
  return array;
}

export function randomUUID(): string {
  return webcrypto.randomUUID();
}
