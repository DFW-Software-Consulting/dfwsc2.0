// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Modules the browser entry imports statically, i.e. what every page downloads. */
function staticGraph(entry) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (!/\.jsx?$/.test(file)) return;
    const code = readFileSync(file, "utf8");
    for (const [, specifier] of code.matchAll(
      /^\s*(?:import|export)\s(?:[\w*{}\s,]+?\sfrom\s)?["'](\.[^"']+)["']/gm
    )) {
      const base = resolve(dirname(file), specifier);
      const found = [base, `${base}.js`, `${base}.jsx`].find((path) => existsSync(path));
      if (!found) throw new Error(`Cannot resolve ${specifier} from ${file}`);
      visit(found);
    }
  };
  visit(resolve(src, entry));
  return [...seen].map((file) => file.slice(src.length + 1));
}

describe("entry chunk contents", () => {
  it("leaves the resources catalog to the resources chunk", () => {
    const graph = staticGraph("main.jsx");
    expect(graph).toContain("App.jsx");
    expect(graph).toContain("seo/Seo.jsx");
    expect(
      graph.filter((file) => /content\/resource(s|Entries|Categories)\.js$/.test(file))
    ).toEqual([]);
  });
});
