// Server-sent events parser (WHATWG "event stream interpretation") for the live updates (L2, SR-L47, SR-L48).
// No DOM, no EventSource: web, desktop (fetch in the webview) and mobile (expo/fetch) feed it decoded text.

/** SR-L47: one event (its data plus the line being read) may not grow beyond this; more closes the stream. */
export const SSE_MAX_EVENT_CHARS = 64 * 1024;
/** L2W-05: a longer `id:` is ignored (the hub sends `urn:uuid:…`; the client never sends Last-Event-ID back). */
export const SSE_MAX_ID_CHARS = 256;

export interface SseEvent {
  /** `event:` field, "message" when absent. */
  type: string;
  /** `data:` lines joined with "\n" (the trailing newline removed). */
  data: string;
  /** `id:` field of this event or the last one before it ("" when the stream never sent one). */
  id: string;
}

/** Thrown (and reported by `SseParser.error`) when an event exceeds the size limit. */
export class SseLimitError extends Error {
  constructor() {
    super("SSE event exceeds the size limit.");
    this.name = "SseLimitError";
  }
}

const LF = 10;
const CR = 13;

/**
 * Incremental parser: `push()` any slice of the decoded stream (chunks may split lines, CRLF pairs and
 * multi-byte characters: the caller decodes with a streaming TextDecoder). Comments (`:` lines, the hub's
 * heartbeat) and unknown fields are ignored, an event without data is not dispatched, an incomplete event
 * at the end of the stream is dropped (as the spec says). Once the limit is exceeded the parser stops for good.
 */
export class SseParser {
  private line = "";
  private data = "";
  private hasData = false;
  private type = "";
  private lastId = "";
  private pendingCR = false;
  private failed: SseLimitError | null = null;

  constructor(
    private readonly onEvent: (event: SseEvent) => void,
    private readonly maxEventChars: number = SSE_MAX_EVENT_CHARS,
  ) {}

  get error(): SseLimitError | null {
    return this.failed;
  }

  push(chunk: string): void {
    if (this.failed || chunk === "") return;
    let start = 0;
    if (this.pendingCR) {
      this.pendingCR = false;
      if (chunk.charCodeAt(0) === LF) start = 1; // the LF of a CRLF split between two chunks
    }
    for (let i = start; i < chunk.length; i += 1) {
      const code = chunk.charCodeAt(i);
      if (code !== LF && code !== CR) continue;
      const line = this.line + chunk.slice(start, i);
      this.line = "";
      // L2W-05: every complete line (also `event:`, `id:`, comments) counts against the limit, not only `data:`.
      if (line.length + this.data.length > this.maxEventChars) {
        this.fail();
        return;
      }
      this.processLine(line);
      if (this.failed) return;
      if (code === CR) {
        if (i + 1 < chunk.length) {
          if (chunk.charCodeAt(i + 1) === LF) i += 1;
        } else {
          this.pendingCR = true;
        }
      }
      start = i + 1;
    }
    this.line += chunk.slice(start);
    this.checkSize();
  }

  /** End of the stream: whatever was not terminated by an empty line is discarded. */
  end(): void {
    this.line = "";
    this.resetEvent();
  }

  private checkSize(): void {
    if (this.line.length + this.data.length > this.maxEventChars) this.fail();
  }

  private fail(): void {
    this.failed = new SseLimitError();
    this.line = "";
    this.pendingCR = false;
    this.resetEvent();
  }

  private processLine(line: string): void {
    if (line === "") {
      this.dispatch();
      return;
    }
    if (line.charCodeAt(0) === 58 /* ":" */) return; // comment / heartbeat
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.charCodeAt(0) === 32 /* " " */) value = value.slice(1);
    switch (field) {
      case "data":
        this.data += this.hasData ? `\n${value}` : value;
        this.hasData = true;
        this.checkSize();
        break;
      case "event":
        this.type = value;
        break;
      case "id":
        if (value.length <= SSE_MAX_ID_CHARS && value.indexOf("\u0000") === -1) this.lastId = value;
        break;
      default:
        // `retry` and unknown fields: the reconnect policy is ours (SR-L45), nothing else is meaningful
        break;
    }
  }

  private dispatch(): void {
    if (!this.hasData) {
      this.type = "";
      return;
    }
    const event: SseEvent = { type: this.type || "message", data: this.data, id: this.lastId };
    this.resetEvent();
    this.onEvent(event);
  }

  private resetEvent(): void {
    this.data = "";
    this.hasData = false;
    this.type = "";
  }
}

/** The part of a fetch Response body sync-core needs (WHATWG ReadableStream, expo/fetch). */
export interface ByteStreamReader {
  read(): Promise<{ done: boolean; value?: Uint8Array | string }>;
  cancel?(reason?: unknown): Promise<void> | void;
  releaseLock?(): void;
}
export interface ByteStream {
  getReader(): ByteStreamReader;
}

export interface ReadEventStreamOptions {
  onEvent: (event: SseEvent) => void;
  /** Called for every chunk that arrived (also heartbeats): the idle watchdog of the connection. */
  onChunk?: () => void;
  maxEventChars?: number;
  /** Injected in tests; default: the host TextDecoder (browsers, Node, Hermes in Expo SDK 54, P7). */
  createDecoder?: () => { decode(input?: Uint8Array, options?: { stream?: boolean }): string };
}

/**
 * Reads a whole event stream. Resolves on a clean end of the stream; rejects with SseLimitError when an event
 * is too large (the stream is cancelled first) and with the reader's error otherwise (network, abort).
 */
export async function readEventStream(body: ByteStream, options: ReadEventStreamOptions): Promise<void> {
  const decoder = (options.createDecoder ?? (() => new TextDecoder("utf-8")))();
  const parser = new SseParser(options.onEvent, options.maxEventChars ?? SSE_MAX_EVENT_CHARS);
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      options.onChunk?.();
      if (value === undefined) continue;
      parser.push(typeof value === "string" ? value : decoder.decode(value, { stream: true }));
      if (parser.error) {
        try {
          await reader.cancel?.(parser.error);
        } catch {
          // the stream is dropped either way
        }
        throw parser.error;
      }
    }
    parser.push(decoder.decode());
    parser.end();
  } finally {
    try {
      reader.releaseLock?.();
    } catch {
      // already released or cancelled
    }
  }
}
