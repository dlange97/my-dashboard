import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const SRC = resolve(__dirname, "..");

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === "test" ? [] : walk(full);
    return /\.(jsx?|tsx?)$/.test(name) ? [full] : [];
  });
}

describe("no blocking browser dialogs (UX step 4)", () => {
  const files = walk(SRC);

  it.each([
    ["alert(", /(^|[^.\w])alert\(|window\.alert\(/],
    ["window.confirm(", /window\.confirm\(/],
  ])("src/ does not call %s", (_name, pattern) => {
    const offenders = files.filter((file) => {
      const code = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      return pattern.test(code);
    });
    expect(offenders).toEqual([]);
  });
});
