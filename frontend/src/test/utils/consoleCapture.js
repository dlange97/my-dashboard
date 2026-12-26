import { inspect } from "node:util";
import { vi } from "vitest";

/** Every console method that can print an argument. */
export const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug", "dir", "table", "trace"];

/** Silences and records all console methods; call `.mockRestore()` on each returned spy afterwards. */
export function spyOnConsole() {
  return CONSOLE_METHODS.map((method) => vi.spyOn(console, method).mockImplementation(() => {}));
}

/** JSON.stringify that survives cycles (also through Error objects), errors and BigInt. */
export function safeJson(value) {
  const seen = new WeakSet();
  const visit = (_key, v) => {
    if (typeof v === "bigint") return String(v);
    if (v && typeof v === "object") {
      if (seen.has(v)) return "[Circular]";
      seen.add(v); // before the Error conversion: a self-referencing Error is then caught
      if (v instanceof Error) return { name: v.name, message: v.message, stack: v.stack, ...v };
    }
    return v;
  };
  try {
    return JSON.stringify(value, visit);
  } catch {
    return "";
  }
}

/** Every console argument of every call as text: strings as they are, the rest via inspect (deep, unlimited arrays) and JSON. */
export function serializeConsoleCalls(spies) {
  return spies
    .flatMap((spy) => spy.mock.calls)
    .map((args) =>
      args
        .map((arg) =>
          typeof arg === "string"
            ? arg
            : `${inspect(arg, { depth: 12, breakLength: Infinity, maxStringLength: null, maxArrayLength: null })} ${safeJson(arg)}`,
        )
        .join(" "),
    )
    .join("\n");
}
