import { describe, it, expect, vi } from "vitest";
import { ApiError, parseApiError } from "../api/api.js";
import { apiErrorMessage } from "../utils/apiErrorMessage";
import { applyViolations, saveErrorMessage, violationsToErrors } from "../utils/violations";
import { hostSubdomain } from "../utils/hostSubdomain";

const problem422 = () =>
  parseApiError(422, {
    title: "Validation failed",
    detail: "Validation failed",
    violations: [
      { propertyPath: "email", message: "Invalid e-mail." },
      { propertyPath: "email", message: "Second message." },
      { propertyPath: "role", message: "Unknown role." },
    ],
  });

describe("violations helper (K2)", () => {
  it("maps violations to per-field errors (first message wins)", () => {
    const { fields, general } = violationsToErrors(problem422());
    expect(fields).toEqual({ email: "Invalid e-mail.", role: "Unknown role." });
    expect(general).toBe("");
  });

  it("applyViolations merges into form state and returns the general message", () => {
    const setErrors = vi.fn();
    const general = applyViolations(problem422(), setErrors, { known: ["email"] });
    expect(general).toBe("role: Unknown role.");
    expect(setErrors.mock.calls[0][0]({ firstName: "x" })).toEqual({ firstName: "x", email: "Invalid e-mail." });
  });

  it("returns null when the error has no violations", () => {
    expect(applyViolations(new ApiError({ status: 500, message: "boom" }), vi.fn())).toBeNull();
  });

  it("honours aliases for server-side property names", () => {
    const error = parseApiError(422, { violations: [{ propertyPath: "plainPassword", message: "Too short." }] });
    expect(violationsToErrors(error, { aliases: { plainPassword: "password" } }).fields).toEqual({ password: "Too short." });
  });

  it("saveErrorMessage appends the first violation of a 422", () => {
    expect(saveErrorMessage(problem422(), "Couldn't save.")).toBe("Couldn't save. Invalid e-mail.");
    expect(saveErrorMessage(new Error("x"), "Couldn't save.")).toBe("Couldn't save.");
  });
});

describe("rate limiting", () => {
  it("429 gets a 'try again in a moment' message, with seconds when known", () => {
    expect(apiErrorMessage(parseApiError(429, { code: "rate_limited" }), "x")).toBe("Too many attempts. Try again in a moment.");
    expect(apiErrorMessage(parseApiError(429, { code: "rate_limited", retryAfter: 30 }), "x")).toBe(
      "Too many attempts. Try again in 30 s.",
    );
  });

  it("long waits are shown in minutes", () => {
    expect(apiErrorMessage(parseApiError(429, {}, "", "3595"), "x")).toBe("Too many attempts. Try again in 60 min.");
  });

  it("reads retryAfter from the Retry-After header too", () => {
    expect(parseApiError(429, { code: "rate_limited" }, "", "12").retryAfter).toBe(12);
  });
});

describe("hostSubdomain (K9)", () => {
  it.each([
    ["localhost", ""],
    ["127.0.0.1", ""],
    ["mydashboard.local", ""],
    ["app.mydashboard.local", ""],
    ["www.example.com", ""],
    ["api.example.com", ""],
    ["acme.mydashboard.local", "acme"],
    ["ACME.example.com", "acme"],
    ["acme.localhost", "acme"],
  ])("%s → %j", (host, expected) => {
    expect(hostSubdomain(host)).toBe(expected);
  });
});
