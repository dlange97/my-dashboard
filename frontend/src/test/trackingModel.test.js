import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { EMPTY_FILTERS, filterResults, loadResults, lowest, matchesCriteria, priceChange, readView, sortResults, writeView } from "../utils/trackingResults";
import { eventSeed, todoSeed, withoutAddresses } from "../utils/trackingPlan";
import { criteriaSummary } from "../utils/tracking";
import { tEn } from "./mocks/i18n";

const item = (extra = {}) => ({
  id: "1", url: "https://www.olx.pl/x", domain: "www.olx.pl", title: "Flat", kind: "listing", price: null, currency: "PLN", areaM2: null, rooms: null,
  location: null, status: null, note: null, previousPrice: null, priceTrackable: true, firstSeenAt: "2026-12-28T08:00:00+00:00", ...extra,
});
const all = { query: "", filters: EMPTY_FILTERS, view: "all", criteria: {} };
const ids = (items) => items.map((i) => i.id).join("");

// Shared with TrackingUnitTest (PHP); absent in the Docker build context.
const casesFile = path.resolve(process.cwd(), "../backend/dashboard-service/tests/Tracking/criteria-cases.json");
const cases = fs.existsSync(casesFile) ? JSON.parse(fs.readFileSync(casesFile, "utf8")) : [];

describe.skipIf(cases.length === 0)("criteria rule shared with the server", () => {
  it.each(cases.map((c) => [c.name, c]))("%s", (_name, c) => {
    const found = item(c.item);
    if (c.item.url) found.domain = new URL(c.item.url).hostname;
    expect(matchesCriteria(found, c.criteria)).toBe(c.expected);
  });
});

describe("results on the client", () => {
  const items = [item({ id: "a", price: 700000 }), item({ id: "b" }), item({ id: "c", price: 600000 }), item({ id: "d", price: 1000, currency: "EUR" })];

  it("puts unknown prices last in both directions, after another currency", () => {
    expect(ids(sortResults(items, "price", "asc", "pl"))).toBe("cadb");
    expect(ids(sortResults(items, "price", "desc", "pl"))).toBe("acdb");
  });

  it("keeps results without a price until told otherwise", () => {
    expect(ids(filterResults(items, { ...all, filters: { ...EMPTY_FILTERS, priceMax: 650000 } }))).toBe("bcd");
    expect(ids(filterResults(items, { ...all, filters: { ...EMPTY_FILTERS, priceMax: 650000, priced: true } }))).toBe("cd");
  });

  it("searches the text literally", () => {
    const texts = [item({ id: "a", title: "Flat (.*)" }), item({ id: "b", note: "Call Anna" }), item({ id: "c" })];
    expect(ids(filterResults(texts, { ...all, query: "(.*)" }))).toBe("a");
    expect(ids(filterResults(texts, { ...all, query: " anna " }))).toBe("b");
  });

  it("loads at most 3 pages and no result twice", async () => {
    const getPage = vi.fn(async (page) => ({ items: [item({ id: `p${page}` }), item({ id: "same" })], total: 420, counts: {} }));
    const loaded = await loadResults(getPage);
    expect(getPage).toHaveBeenCalledTimes(3);
    expect(loaded.items.map((i) => i.id)).toEqual(["p1", "same", "p2", "p3"]);
    expect(loaded.total).toBe(420);
  });

  it("does not ask again after a refusal", async () => {
    const getPage = vi.fn().mockRejectedValue(new Error("429"));
    await expect(loadResults(getPage)).rejects.toThrow("429");
    expect(getPage).toHaveBeenCalledTimes(1);
  });

  it("names the lowest only among two known values of one currency", () => {
    expect(lowest(items, (i) => i.price)).toBe(600000);
    expect(lowest([items[0], items[1], items[3]], (i) => i.price)).toBeNull();
  });

  it("marks a price change that is probably misread", () => {
    expect(priceChange(item({ price: 615000, previousPrice: 639000 }))).toEqual({ diff: -24000, suspicious: false });
    expect(priceChange(item({ price: 61500, previousPrice: 639000 })).suspicious).toBe(true);
    expect(priceChange(item({ price: 615000 }))).toBeNull();
  });
});

describe("state in the address", () => {
  it("reads only known values and ignores the rest", () => {
    const state = readView(new URLSearchParams("view=__proto__&sort=constructor&dir=up&priceMax=1e9&areaMin=-5&rooms=9,3,x&site=<b>&status=evil&priced=true&q=secret"));
    expect(state).toEqual({ view: "all", sort: "first", dir: "desc", filters: { ...EMPTY_FILTERS, rooms: [3] } });
  });

  it("survives a round trip and never holds the searched text", () => {
    const state = { view: "saved", sort: "price", dir: "asc", filters: { ...EMPTY_FILTERS, priceMax: 650000, rooms: [3, 4], site: "www.olx.pl", status: "none", priced: true } };
    const params = new URLSearchParams(writeView(state));
    expect(readView(params)).toEqual(state);
    expect(params.has("q")).toBe(false);
  });
});

describe("planning seeds (SR-ZA03, ZA04, ZA06, ZB11)", () => {
  const evil = item({
    url: "javascript:alert(1)", domain: "zly.example", note: "CANARY-NOTE",
    title: "<img src=x onerror=alert(1)> www.zly.example [klik](javascript:alert(1)) https://a.b/c zly.example/x",
    location: "Krzyki http://evil.test/a", price: 5,
  });

  it("carries no address, domain or note from the web", () => {
    const seed = eventSeed(evil, { property: true, price: "5 zł", t: tEn });
    const texts = `${seed.seedTitle} ${seed.seedLocation.display_name}`;
    expect(texts).not.toMatch(/zly\.example|javascript:|https?:|www\./i);
    expect(seed.seedDescription).not.toMatch(/javascript:/i);
    expect(seed.seedLocation).toEqual({ display_name: "Krzyki", lat: null, lon: null });
    const todo = todoSeed(evil, { property: true, t: tEn });
    expect(todo).not.toMatch(/zly\.example|javascript:|https?:/i);
    expect(JSON.stringify(seed) + todo).not.toContain("CANARY-NOTE");
  });

  it("removes addresses but keeps street names and numbers", () => {
    expect(withoutAddresses("Mieszkanie 45.5 m2, ul.Krakowska 5, tel:123 evil．com", 200)).toBe("Mieszkanie 45.5 m2, ul. Krakowska 5,");
  });

  it("respects the limits of the forms", () => {
    const long = item({ title: "a b ".repeat(400), location: "c d ".repeat(100) });
    const seed = eventSeed(long, { property: true, price: null, t: tEn });
    expect(seed.seedTitle.length).toBeLessThanOrEqual(255);
    expect(seed.seedLocation.display_name.length).toBeLessThanOrEqual(120);
    expect(todoSeed(long, { property: true, t: tEn }).length).toBeLessThanOrEqual(500);
  });

  it("does not present the site of a Gemini result as confirmed", () => {
    const { seedDescription } = eventSeed(item({ url: "https://vertexaisearch.cloud.google.com/r", domain: "olx.pl", priceTrackable: false }), { property: true, price: null, t: tEn });
    expect(seedDescription).toContain("not confirmed");
    expect(seedDescription).toContain("Google redirect");
  });
});

it("sums up the criteria in one line", () => {
  const filters = { deal: "sale", propertyType: "flat", city: "Wroclaw", priceMax: 720000, areaMin: 50, areaMax: 75, rooms: [3, 4] };
  expect(criteriaSummary({ type: "real_estate", filters }, tEn, "en")).toBe("Buy · Flat · Wroclaw · to PLN 720,000 · 50 m² – 75 m² · 3, 4+ rooms".replace("PLN ", "PLN\u00a0"));
});
