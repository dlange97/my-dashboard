import {
  ApiError,
  apiErrorMessage,
  hasViolations,
  isContentTooLarge,
  isInstanceSelectionError,
  parseApiError,
  rateLimitedMessage,
  saveErrorMessage,
  specificApiErrorMessage,
  violationsToErrors,
} from "../api/errors";

describe("parseApiError (K2)", () => {
  it("reads code, detail, violations and requestId-free problem+json", () => {
    const error = parseApiError(422, {
      type: "about:blank",
      title: "Validation failed",
      detail: "email: bad",
      violations: [{ propertyPath: "email", message: "bad" }],
      code: null,
    });
    expect(error.status).toBe(422);
    expect(error.code).toBeNull();
    expect(error.message).toBe("email: bad");
    expect(error.violations).toEqual([{ propertyPath: "email", message: "bad" }]);
  });

  it("takes retryAfter from the body, then the header, only for 429", () => {
    expect(parseApiError(429, { code: "rate_limited", retryAfter: 30 }).retryAfter).toBe(30);
    expect(parseApiError(429, { code: "rate_limited" }, "", "45").retryAfter).toBe(45);
    expect(parseApiError(500, { retryAfter: 30 }).retryAfter).toBeNull();
  });
});

describe("isInstanceSelectionError", () => {
  it("matches by code and status", () => {
    expect(isInstanceSelectionError(403, { code: "instance_access_denied" })).toBe(true);
    expect(isInstanceSelectionError(400, { code: "instance_required" })).toBe(true);
    expect(isInstanceSelectionError(401, { code: "instance_membership_missing" })).toBe(true);
    expect(isInstanceSelectionError(403, { code: "instance_required" })).toBe(false);
    expect(isInstanceSelectionError(401, { detail: "Expired" })).toBe(false);
  });

  it("falls back to detail text only when there is no code", () => {
    expect(isInstanceSelectionError(403, { detail: "You do not have access to this instance." })).toBe(true);
    expect(isInstanceSelectionError(403, { code: "x", detail: "You do not have access to this instance." })).toBe(false);
  });
});

describe("messages", () => {
  it("429 message uses seconds, minutes or a generic text", () => {
    expect(rateLimitedMessage({ retryAfter: 30 })).toMatch(/30 s/);
    expect(rateLimitedMessage({ retryAfter: 3600 })).toMatch(/60 min/);
    expect(rateLimitedMessage({})).toMatch(/in a moment/);
  });

  it("apiErrorMessage handles 403, 429 and plain errors", () => {
    expect(apiErrorMessage(new ApiError({ status: 403, message: "raw" }), "f")).toMatch(/permission/);
    expect(apiErrorMessage(new ApiError({ status: 429, message: "raw", retryAfter: 10 }), "f")).toMatch(/10 s/);
    expect(apiErrorMessage(new ApiError({ status: 500, message: "boom" }), "f")).toBe("boom");
    expect(apiErrorMessage("x", "fallback")).toBe("fallback");
  });

  it("saveErrorMessage appends the first violation of a 422", () => {
    const error = new ApiError({
      status: 422,
      message: "m",
      violations: [{ propertyPath: "title", message: "Must not be blank." }],
    });
    expect(saveErrorMessage(error, "Could not save.")).toBe("Could not save. Must not be blank.");
    expect(saveErrorMessage(new ApiError({ status: 500, message: "x" }), "Could not save.")).toBe("Could not save.");
  });
});

describe("violationsToErrors", () => {
  const error = new ApiError({
    status: 422,
    message: "Validation failed",
    violations: [
      { propertyPath: "email", message: "Invalid e-mail." },
      { propertyPath: "email", message: "second" },
      { propertyPath: "subdomain", message: "Bad name." },
      { propertyPath: "unknown", message: "Nope." },
    ],
  });

  it("keeps the first message per known field and surfaces the rest generally", () => {
    const { fields, general } = violationsToErrors(error, { known: ["email", "subdomain"] as const });
    expect(fields).toEqual({ email: "Invalid e-mail.", subdomain: "Bad name." });
    expect(general).toBe("unknown: Nope.");
  });

  it("applies aliases and falls back to the message without violations", () => {
    const aliased = new ApiError({ status: 422, message: "m", violations: [{ propertyPath: "location.lat", message: "x" }] });
    expect(violationsToErrors(aliased, { aliases: { "location.lat": "lat" } }).fields).toEqual({ lat: "x" });
    expect(violationsToErrors(new ApiError({ status: 500, message: "boom" })).general).toBe("boom");
    expect(hasViolations(error)).toBe(true);
    expect(hasViolations(new ApiError({ status: 500, message: "x" }))).toBe(false);
  });
});

describe("W6 error mapping", () => {
  const err = (status: number, message: string, violations: { propertyPath: string; message: string }[] = []) =>
    new ApiError({ status, message, violations });

  it.each([
    ["Forbidden. Missing permission: platform.manage", "This action requires the platform permission (platform.manage)."],
    ["Forbidden. You cannot grant a role with more permissions than your own.", "You can't grant a role with more permissions than your own."],
    ["Forbidden. You cannot modify a user with more permissions than your own.", "You can't modify a user with more permissions than your own."],
  ])("maps the 403 %s", (detail, expected) => {
    expect(apiErrorMessage(err(403, detail), "f")).toBe(expected);
  });

  it("keeps the generic text for other 403s", () => {
    expect(apiErrorMessage(err(403, "Forbidden. Missing permission: users.view"), "f")).toMatch(/do not have permission/);
    expect(specificApiErrorMessage(err(403, "nope"))).toBeNull();
  });

  it("maps 409, 413 and 422 on content", () => {
    expect(apiErrorMessage(err(409, "slug taken"), "f")).toBe("This name is reserved or already in use.");
    const tooLarge = "The content is too large or nested too deeply to save.";
    expect(apiErrorMessage(err(413, "Payload Too Large"), "f")).toBe(tooLarge);
    const deep = err(422, "Invalid", [{ propertyPath: "content", message: "Content must not exceed 60000 bytes." }]);
    expect(apiErrorMessage(deep, "f")).toBe(tooLarge);
    expect(saveErrorMessage(deep, "Could not save.")).toBe(tooLarge);
    expect(saveErrorMessage(err(413, "x"), "Could not save.")).toBe(tooLarge);
  });

  it("does not treat 422 on other fields as a content error", () => {
    const other = err(422, "Invalid", [{ propertyPath: "title", message: "blank" }]);
    expect(isContentTooLarge(other)).toBe(false);
    expect(saveErrorMessage(other, "Could not save.")).toBe("Could not save. blank");
    expect(apiErrorMessage(other, "f")).toBe("Invalid");
    expect(isContentTooLarge(null)).toBe(false);
  });
});
