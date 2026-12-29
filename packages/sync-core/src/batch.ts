import type { Operation, QueuedOperation, SyncRequest } from "./types";

/** C0 2.8: at most 200 operations and 256 KiB of request body per batch. */
export const MAX_BATCH_OPS = 200;
export const MAX_BATCH_BYTES = 256 * 1024;

/** UTF-8 length without TextEncoder (Hermes/older engines). */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

/** Strips the local bookkeeping: only the C0 fields leave the device (no tokens, no rootId). */
export function toWire(op: QueuedOperation): Operation {
  const wire: Operation = {
    opId: op.opId,
    deviceId: op.deviceId,
    seq: op.seq,
    instanceId: op.instanceId,
    type: op.type,
    entityId: op.entityId,
    payload: op.payload,
    clientAt: op.clientAt,
  };
  if (op.expected !== undefined) wire.expected = op.expected;
  return wire;
}

export function requestBytes(request: SyncRequest): number {
  return utf8Length(JSON.stringify(request));
}

export interface BatchLimits {
  maxOps?: number;
  maxBytes?: number;
}

export interface BatchPlan {
  /** Ops of the first batch, in seq order. */
  batch: QueuedOperation[];
  /** Single ops that can never fit into a request on their own. */
  oversized: QueuedOperation[];
}

/**
 * Picks the next batch: the longest seq-ordered prefix within both limits.
 * An op that does not fit even alone is reported as oversized (rejected locally, so the queue
 * never stalls on a poison op, C0 4.5).
 */
export function planBatch(
  ops: QueuedOperation[],
  cursor: string | null,
  { maxOps = MAX_BATCH_OPS, maxBytes = MAX_BATCH_BYTES }: BatchLimits = {},
): BatchPlan {
  const batch: QueuedOperation[] = [];
  const oversized: QueuedOperation[] = [];
  const base = requestBytes({ cursor, ops: [] });
  let size = base;
  for (const op of ops) {
    if (batch.length >= maxOps) break;
    const opBytes = utf8Length(JSON.stringify(toWire(op))) + (batch.length > 0 ? 1 : 0); // comma
    if (base + opBytes > maxBytes) {
      if (batch.length === 0) {
        oversized.push(op);
        continue;
      }
      break;
    }
    if (size + opBytes > maxBytes) break;
    batch.push(op);
    size += opBytes;
  }
  return { batch, oversized };
}
