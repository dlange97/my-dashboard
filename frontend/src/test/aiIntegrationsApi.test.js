import { describe, it, expect, vi, afterEach } from "vitest";
import api, { ApiError } from "../api/api";
import { classifyAiError, validateApiKey, validateModel } from "../utils/aiIntegrations";

const KEY = "sk-test-FICTITIOUS-0123456789ABCD";

describe("AI integrations: validation mirrors the backend", () => {
  it("accepts 20-512 printable ASCII characters without spaces", () => {
    expect(validateApiKey(KEY)).toBeNull();
    expect(validateApiKey("x".repeat(19))).toBe("length");
    expect(validateApiKey("x".repeat(513))).toBe("length");
    expect(validateApiKey("x".repeat(512))).toBeNull();
    expect(validateApiKey(`${"x".repeat(20)} y`)).toBe("chars");
    expect(validateApiKey(`${"x".repeat(20)}\n`)).toBe("chars");
    expect(validateApiKey(`${"x".repeat(20)}ą`)).toBe("chars");
  });

  it("accepts an empty or [A-Za-z0-9._:-] model of at most 100 characters", () => {
    expect(validateModel("")).toBeNull();
    expect(validateModel("gpt-4o")).toBeNull();
    expect(validateModel("claude-3.5:latest_x".replace("_", "-"))).toBeNull();
    expect(validateModel("a".repeat(100))).toBeNull();
    expect(validateModel("a".repeat(101))).toBe("length");
    for (const bad of ["a/b", "a..b", ".a", "-a", "a b", "a;b", "ą"]) expect(validateModel(bad)).toBe("chars");
  });

  it("classifies failures without carrying the request", () => {
    expect(classifyAiError(new ApiError({ status: 0 })).kind).toBe("network");
    expect(classifyAiError(new ApiError({ status: 429, retryAfter: 12 }))).toMatchObject({ kind: "rateLimited", retryAfter: 12 });
    expect(classifyAiError(new ApiError({ status: 503, code: "ai_integrations_unavailable" })).kind).toBe("unavailable");
    expect(classifyAiError(new ApiError({ status: 503 })).kind).toBe("server");
    expect(classifyAiError(new ApiError({ status: 422, violations: [{ propertyPath: "model", message: "Bad." }] })).fields).toEqual({ model: "Bad." });
  });
});

describe("AI integrations: API client", () => {
  const original = global.fetch;
  afterEach(() => {
    global.fetch = original;
    localStorage.clear();
  });

  it("PUTs JSON with X-Instance-Id, no key in the URL, and DELETE without body", async () => {
    localStorage.setItem("dashboard_instance_id", "inst-1");
    const calls = [];
    global.fetch = vi.fn(async (url, options) => {
      calls.push({ url: String(url), options });
      return { status: options.method === "DELETE" ? 204 : 200, ok: true, headers: { get: () => null }, json: async () => ({}) };
    });
    await api.saveAiIntegration("gemini", { apiKey: KEY, model: null }, "inst-1");
    await api.deleteAiIntegration("gemini", "inst-1");
    expect(calls[0].url).toBe("/dashboard/settings/ai-integrations/gemini");
    expect(calls[0].url).not.toContain(KEY);
    expect(calls[0].options.method).toBe("PUT");
    expect(calls[0].options.headers).toMatchObject({ "Content-Type": "application/json", "X-Instance-Id": "inst-1" });
    expect(calls[1].options.method).toBe("DELETE");
    expect(calls[1].options.body).toBeUndefined();
  });

  it("a network failure does not echo the request into the error", async () => {
    localStorage.setItem("dashboard_instance_id", "inst-1");
    global.fetch = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const error = await api.saveAiIntegration("openai", { apiKey: KEY }, "inst-1").catch((e) => e);
    expect(error.status).toBe(0);
    expect(JSON.stringify({ m: error.message, b: error.body, c: error.code })).not.toContain(KEY);
  });
});

describe("AI integrations: instance guard and error classes (F6b)", () => {
  const original = global.fetch;
  afterEach(() => {
    global.fetch = original;
    localStorage.clear();
  });

  it("refuses to send when the stored instance differs from the expected one, sends when equal", async () => {
    global.fetch = vi.fn(async () => ({ status: 200, ok: true, headers: { get: () => null }, json: async () => ({}) }));
    localStorage.setItem("dashboard_instance_id", "inst-b");
    const error = await api.saveAiIntegration("gemini", { apiKey: KEY }, "inst-a").catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe("instance_changed");
    expect(classifyAiError(error).kind).toBe("instanceChanged");
    expect(JSON.stringify(error.message)).not.toContain(KEY);
    expect(global.fetch).not.toHaveBeenCalled();
    await api.saveAiIntegration("gemini", { apiKey: KEY }, "inst-b");
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it("classifies a non-ApiError as unknown (no claim about what was saved)", () => {
    expect(classifyAiError(new TypeError("boom")).kind).toBe("unknown");
  });
});

describe("AI integrations F6c: fail-closed writes and shared refresh", () => {
  const original = global.fetch;
  const locksDescriptor = Object.getOwnPropertyDescriptor(navigator, "locks");
  afterEach(() => {
    global.fetch = original;
    localStorage.clear();
    if (locksDescriptor) Object.defineProperty(navigator, "locks", locksDescriptor);
    else delete navigator.locks;
  });
  const respond = (status, body = {}) => ({ status, ok: status < 400, statusText: "", headers: { get: () => null }, json: async () => body });

  it("save and delete without an instance id send nothing", async () => {
    global.fetch = vi.fn();
    localStorage.setItem("dashboard_instance_id", "inst-1");
    for (const call of [
      () => api.saveAiIntegration("gemini", { apiKey: KEY }),
      () => api.saveAiIntegration("gemini", { apiKey: KEY }, null),
      () => api.saveAiIntegration("gemini", { apiKey: KEY }, ""),
      () => api.deleteAiIntegration("gemini"),
    ]) {
      const error = await call().catch((e) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error.code).toBe("instance_changed");
      expect(JSON.stringify(error.message)).not.toContain(KEY);
    }
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("a guard refusal in the retry probe does not break the shared refresh of other requests", async () => {
    // Simulates another tab holding the refresh lock (Web Locks, contended path).
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: { request: async (_name, a, b) => (typeof a === "function" ? a({}) : b(null)) },
    });
    localStorage.setItem("dashboard_instance_id", "inst-a");
    const calls = [];
    let todos = 0;
    global.fetch = vi.fn(async (url, options = {}) => {
      calls.push(`${options.method ?? "GET"} ${url}`);
      if (url === "/auth/token/refresh") return respond(200, { user: { id: "u1" } });
      if (url.includes("ai-integrations")) {
        localStorage.setItem("dashboard_instance_id", "inst-b"); // the other tab switches meanwhile
        return respond(401, {});
      }
      todos += 1;
      return todos === 1 ? respond(401, {}) : respond(200, []);
    });

    const [save, list] = await Promise.allSettled([api.saveAiIntegration("gemini", { apiKey: KEY }, "inst-a"), api.getTodos()]);

    expect(save.status).toBe("rejected");
    expect(save.reason.code).toBe("instance_changed");
    expect(list).toEqual({ status: "fulfilled", value: [] });
    expect(calls.filter((c) => c === "POST /auth/token/refresh")).toHaveLength(1);
    expect(calls.filter((c) => c.startsWith("PUT"))).toHaveLength(1); // never replayed into inst-b
  });
});
