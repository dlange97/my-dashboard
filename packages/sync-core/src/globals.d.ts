// The only host globals sync-core touches (present in browsers, Node, React Native/Hermes).
// Declared here so the package type-checks without the DOM lib or @types/node.
declare function setTimeout(handler: () => void, timeout?: number): unknown;
declare function clearTimeout(handle: unknown): void;

// Live updates (src/live): streaming UTF-8 decoding and aborting a request. Hermes has both in Expo SDK 54 (P7).
declare class TextDecoder {
  constructor(label?: string);
  decode(input?: Uint8Array, options?: { stream?: boolean }): string;
}
interface AbortSignal {
  readonly aborted: boolean;
}
declare class AbortController {
  readonly signal: AbortSignal;
  abort(reason?: unknown): void;
}
