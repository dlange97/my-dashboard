/**
 * K25 / GEO-P26: "open in maps" links carry coordinates only.
 */
import { buildMapsUrl } from "../components/map/mapLinks";

const SAFE = /^(geo:|maps:)[-0-9.,?=a-z]+$/;

describe("buildMapsUrl", () => {
  it("builds a geo: link for Android with coordinates only", () => {
    const url = buildMapsUrl(52.2296756, 21.0122287, "android");
    expect(url).toBe("geo:52.229676,21.012229?q=52.229676,21.012229");
    expect(url).toMatch(SAFE);
  });

  it("builds a maps: link for iOS with coordinates only", () => {
    const url = buildMapsUrl("52.2296756", "-0.5", "ios");
    expect(url).toBe("maps:0,0?q=52.229676,-0.500000");
    expect(url).toMatch(SAFE);
  });

  it("has no way to carry a title (only numbers reach the URL)", () => {
    for (const os of ["android", "ios"]) {
      const url = buildMapsUrl(52.1, 21.1, os)!;
      expect(url).not.toMatch(/Spotkanie|%|\(|@|&|#|label/);
    }
    // A title smuggled in place of a coordinate is not a number.
    expect(buildMapsUrl("Spotkanie <x>", 21, "android")).toBeNull();
  });

  it("rejects invalid points and unsupported platforms", () => {
    expect(buildMapsUrl(91, 0, "android")).toBeNull();
    expect(buildMapsUrl(0, 181, "ios")).toBeNull();
    expect(buildMapsUrl(NaN, 0, "ios")).toBeNull();
    expect(buildMapsUrl(52, 21, "web")).toBeNull();
  });
});
