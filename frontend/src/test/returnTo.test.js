import { describe, it, expect } from "vitest";
import { safeReturnTo } from "../utils/returnTo";

// SEC-06: every vector must be rejected, whatever the browser does with it.
const MALICIOUS = [
  "/\t/evil.example",
  "/\n/evil.example",
  "/\r/evil.example",
  "/\u0000/evil.example",
  "/\u000b/evil.example",
  "/ /evil.example",
  "/ /evil.example",
  "//evil.example",
  "///evil.example",
  "//evil.example/path",
  "/\\evil.example",
  "/\\/evil.example",
  "\\\\evil",
  "\\evil.example",
  "/\\\\evil.example",
  "javascript:alert(1)",
  "/javascript:alert(1)",
  "JaVaScRiPt:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "https://evil.example",
  "HTTP://evil.example",
  "/https://evil.example",
  "/https:/evil.example",
  "//https://evil.example",
  "https:https://evil.example",
  "%2f%2fevil.example",
  "/%2fevil.example",
  "/%2Fevil.example",
  "/%5cevil.example",
  "/%5Cevil.example",
  "/%2f/evil.example",
  "/%09/evil.example",
  "/%0a/evil.example",
  "/%0d/evil.example",
  "/%00/evil.example",
  "/%e2%80%a8/evil.example",
  "/%e2%80%a9/evil.example",
  "/%ef%bb%bf/evil.example",
  "/\u2029/evil.example",
  "/\ufeff/evil.example",
  "/\u0085/evil.example",
  "/%c2%85/evil.example",
  "/..//evil.example",
  "/.//evil.example",
  "/a/..//evil.example",
  "/%2e%2e//evil.example",
  "/%2e/%2fevil.example",
  "/%2E%2E/%2Fevil.example",
  "/a/%2e%2e/%2e%2e/b",
  "/../notes",
  "/%6aavascript:alert(1)",
  "/%68ttps://evil.example",
  "/%",
  "/%zz",
  "evil.example",
  "",
  "   ",
  "login",
  null,
  undefined,
  42,
  {},
  ["/ok"],
  `/${"a".repeat(3000)}`,
];

const LEGIT = [
  "/",
  "/notes/5",
  "/todos?x=1",
  "/users/3f2a?q=ala%20ma&page=2",
  "/settings/access#top",
  "/shopping/12?x=100%25",
  "/notes/5?q=https://example.com",
  "/%252f",
  "/a..b/c.d",
  "/notes/..5",
];

describe("safeReturnTo (SEC-06)", () => {
  it.each(MALICIOUS.map((value) => [JSON.stringify(value) ?? String(value), value]))("rejects %s", (_label, value) => {
    expect(safeReturnTo(value)).toBeNull();
  });

  it.each(LEGIT)("keeps the internal path %s", (value) => {
    expect(safeReturnTo(value)).toBe(value);
  });

  it("never resolves to another origin (URL parser check for every accepted value)", () => {
    for (const value of LEGIT) {
      const result = safeReturnTo(value);
      expect(new URL(result, "http://app.test").origin).toBe("http://app.test");
    }
  });

  it("does not send the user back to the login screen", () => {
    expect(safeReturnTo("/login")).toBeNull();
    expect(safeReturnTo("/login?returnTo=%2Fnotes")).toBeNull();
  });
});
