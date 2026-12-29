#!/usr/bin/env node
/**
 * Generates TypeScript declarations from the backend OpenAPI specs
 * (docs/openapi/<service>.json → src/api/generated/<service>.d.ts).
 *
 *   npm run gen:api                      # specs from ../docs/openapi (host checkout)
 *   OPENAPI_DIR=/specs npm run gen:api   # e.g. inside a container with a custom mount
 *
 * The generated files are committed; the contract test (apiContract.test.ts)
 * fails when the endpoints used by src/api/api.ts disappear from the specs.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const specDir = path.resolve(process.env.OPENAPI_DIR ?? path.join(root, "..", "docs", "openapi"));
const outDir = path.join(root, "src", "api", "generated");

if (!existsSync(specDir)) {
  console.error(`OpenAPI directory not found: ${specDir}\nSet OPENAPI_DIR to the folder with the *.json specs.`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
const bin = path.join(root, "node_modules", ".bin", process.platform === "win32" ? "openapi-typescript.cmd" : "openapi-typescript");
const specs = readdirSync(specDir).filter((file) => file.endsWith(".json")).sort();
if (specs.length === 0) {
  console.error(`No *.json specs in ${specDir}`);
  process.exit(1);
}

for (const file of specs) {
  const name = path.basename(file, ".json");
  execFileSync(bin, [path.join(specDir, file), "-o", path.join(outDir, `${name}.d.ts`)], { stdio: "inherit" });
}
console.log(`Generated ${specs.length} type files in ${path.relative(root, outDir)}`);
