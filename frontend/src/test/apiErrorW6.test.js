import { describe, it, expect } from "vitest";
import { apiErrorMessage, isContentTooLarge, specificApiErrorMessage } from "../utils/apiErrorMessage";
import { saveErrorMessage } from "../utils/violations";
import { tEn } from "./mocks/i18n";
import { PLATFORM_MANAGE, INTEGRATIONS_MANAGE, hasPermission } from "../auth/permissions";
import { assignableRoleOptions } from "../utils/assignableRoles";

const err = (status, message = "x", extra = {}) => Object.assign(new Error(message), { status, violations: [], ...extra });

describe("W6 error mapping", () => {
  it.each([
    ["Forbidden. Missing permission: platform.manage", "This action requires the platform permission (platform.manage)."],
    ["Forbidden. You cannot grant a role with more permissions than your own.", "You can't grant a role with more permissions than your own."],
    ["Forbidden. You cannot modify a user with more permissions than your own.", "You can't modify a user with more permissions than your own."],
  ])("maps 403 %s", (detail, expected) => {
    expect(apiErrorMessage(err(403, detail), "fallback", undefined, tEn)).toBe(expected);
    // without t: bundled fallback of the detected locale (EN in tests)
    expect(typeof apiErrorMessage(err(403, detail), "fallback")).toBe("string");
  });

  it("keeps the generic 403 text for other 403s", () => {
    expect(apiErrorMessage(err(403, "Forbidden. Missing permission: users.view"), "fb")).toBe("You do not have permission to perform this action.");
    expect(specificApiErrorMessage(err(403, "nope"), tEn)).toBeNull();
  });

  it("maps 409 to the reserved/in-use text", () => {
    expect(apiErrorMessage(err(409, "Role slug reserved"), "fb", undefined, tEn)).toBe("This name is reserved or already in use.");
  });

  it("maps 413 and 422 on content to the too-large/too-deep message", () => {
    const expected = "The content is too large or nested too deeply to save.";
    expect(apiErrorMessage(err(413, "Payload Too Large"), "fb", undefined, tEn)).toBe(expected);
    const deep = err(422, "Invalid", { violations: [{ propertyPath: "content", message: "too deep" }] });
    expect(apiErrorMessage(deep, "fb", undefined, tEn)).toBe(expected);
    expect(saveErrorMessage(deep, "Couldn't save.")).toBe(expected);
    expect(saveErrorMessage(err(413), "Couldn't save.")).toBe(expected);
  });

  it("does not treat 422 on other fields as content errors", () => {
    const other = err(422, "Invalid", { violations: [{ propertyPath: "title", message: "blank" }] });
    expect(isContentTooLarge(other)).toBe(false);
    expect(saveErrorMessage(other, "Couldn't save.")).toBe("Couldn't save. blank");
    expect(apiErrorMessage(other, "fb")).toBe("Invalid");
  });

  it("keeps the previous behaviour for 429 and plain errors", () => {
    expect(apiErrorMessage(err(429, "x"), "fb")).toMatch(/too many attempts/i);
    expect(apiErrorMessage(err(500, "Boom"), "fb")).toBe("Boom");
    expect(apiErrorMessage(null, "fb")).toBe("fb");
  });
});

describe("W6 permission constants and role filter", () => {
  it("exposes platform.manage and integrations.manage", () => {
    expect(PLATFORM_MANAGE).toBe("platform.manage");
    expect(INTEGRATIONS_MANAGE).toBe("integrations.manage");
    expect(hasPermission({ permissions: ["platform.manage"] }, PLATFORM_MANAGE)).toBe(true);
    // never derived from a role name
    expect(hasPermission({ roles: ["ROLE_PLATFORM", "ROLE_ADMIN"], permissions: [] }, PLATFORM_MANAGE)).toBe(false);
  });

  it("assignableRoleOptions keeps subsets, the default role and unknown-permission options", () => {
    const options = [
      { value: "ROLE_USER", label: "User", permissions: ["a", "z"] },
      { value: "ROLE_X", label: "X", permissions: ["a"] },
      { value: "ROLE_Y", label: "Y", permissions: ["a", "b"] },
      { value: "ROLE_Z", label: "Z" },
    ];
    expect(assignableRoleOptions(options, ["a"]).map((o) => o.value)).toEqual(["ROLE_USER", "ROLE_X", "ROLE_Z"]);
    expect(assignableRoleOptions(options, undefined)).toHaveLength(4);
    expect(assignableRoleOptions(null, ["a"])).toEqual([]);
  });
});
