import { describe, it, expect, vi } from "vitest";
import { serializeConsoleCalls } from "./utils/consoleCapture";

describe("console capture helper (SEC-03)", () => {
  it("finds a canary inside objects, errors, nested and circular values", () => {
    const CANARY = "sk-test-CANARY-0123456789";
    const spy = vi.fn();
    const circular = { name: "x" };
    circular.self = circular;
    circular.deep = { a: [{ b: { apiKey: CANARY } }] };
    spy("plain", circular);
    expect(serializeConsoleCalls([{ mock: { calls: spy.mock.calls } }])).toContain(CANARY);

    const err = Object.assign(new Error("failed"), { body: { payload: { apiKey: CANARY } } });
    expect(serializeConsoleCalls([{ mock: { calls: [["e", err]] } }])).toContain(CANARY);
    expect(serializeConsoleCalls([{ mock: { calls: [["e", new Error(`bad ${CANARY}`)]] } }])).toContain(CANARY);
    expect(serializeConsoleCalls([{ mock: { calls: [["clean", { a: 1 }]] } }])).not.toContain(CANARY);
  });
});

describe("console capture helper (F6c)", () => {
  it("handles an Error that references itself, long arrays and every console method", async () => {
    const { safeJson, spyOnConsole, CONSOLE_METHODS } = await import("./utils/consoleCapture");
    const CANARY = "sk-test-CANARY-0123456789";
    const self = new Error("loop");
    self.self = self;
    self.body = { apiKey: CANARY };
    expect(safeJson(self)).toContain(CANARY);

    const long = Array.from({ length: 500 }, (_, i) => (i === 450 ? CANARY : i));
    expect(serializeConsoleCalls([{ mock: { calls: [[long]] } }])).toContain(CANARY);

    const spies = spyOnConsole();
    for (const method of CONSOLE_METHODS) console[method]({ nested: { apiKey: CANARY } });
    expect(serializeConsoleCalls(spies)).toContain(CANARY);
    expect(spies).toHaveLength(8);
    spies.forEach((spy) => spy.mockRestore());
  });
});
