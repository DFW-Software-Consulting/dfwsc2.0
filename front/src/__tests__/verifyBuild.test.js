// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { verifyAssets, verifyBuild } from "../../scripts/verify-build.mjs";
import { resources } from "../content/resources.js";
import { canonicalUrl, fileFor, INDEXABLE_PATHS, PUBLIC_ROUTES } from "../seo/meta.js";

const PAGE = '<link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="/b.css"><h1>x</h1>';
const pages = new Map(
  Object.entries(PUBLIC_ROUTES).map(([path, page]) => [fileFor(path), { path, page }])
);
const dirs = [];
async function buildDir(missing) {
  const dir = await mkdtemp(join(tmpdir(), "verify-build-"));
  dirs.push(dir);
  for (const [file, { path, page }] of pages) {
    if (file === missing) continue;
    const output = join(dir, file);
    await mkdir(dirname(output), { recursive: true });
    const head = page.indexable
      ? `<link rel="canonical" href="${canonicalUrl(path)}">`
      : '<meta name="robots" content="noindex,follow">';
    await writeFile(output, `${head}${PAGE}`);
  }
  await writeFile(join(dir, "spa.html"), "");
  await writeFile(join(dir, "404.html"), "");
  await writeFile(
    join(dir, "sitemap.xml"),
    INDEXABLE_PATHS.map((p) => `<loc>${canonicalUrl(p)}</loc>`).join("\n")
  );
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe("verifyBuild", () => {
  it("requires /privacy as a public, prerendered page", () => {
    expect(PUBLIC_ROUTES["/privacy"]?.indexable).toBe(true);
  });

  it("passes when every public page and the shell files exist", async () => {
    await expect(verifyBuild(await buildDir())).resolves.toBeUndefined();
  });

  it.each(["privacy.html", "resources/tool/postgresql.html"])(
    "rejects a build missing %s",
    async (missing) => {
      await expect(verifyBuild(await buildDir(missing))).rejects.toThrow(missing);
    }
  );

  it("rejects a sitemap that points to a filtered directory URL", async () => {
    const dir = await buildDir();
    const sitemap = INDEXABLE_PATHS.map(
      (p) => `<loc>${canonicalUrl(p)}${p === "/resources" ? "?q=sql" : ""}</loc>`
    ).join("\n");
    await writeFile(join(dir, "sitemap.xml"), sitemap);
    await expect(verifyBuild(dir)).rejects.toThrow("sitemap.xml does not match");
  });

  it("fails when a page links only the entry stylesheet", async () => {
    const dir = await buildDir();
    await writeFile(
      join(dir, "pricing.html"),
      '<link rel="stylesheet" href="/a.css"><link rel="canonical" href="https://dfwsc.com/pricing"><h1>x</h1>'
    );
    await expect(verifyBuild(dir)).rejects.toThrow(
      "pricing.html does not link its page stylesheet"
    );
  });
});

describe("verifyAssets", () => {
  const FONT = "inter-latin-wght-normal-abc.woff2";
  const HTML = `<link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/${FONT}" /><script type="module" src="/assets/index-a.js"></script>`;
  const ROUTES = Object.fromEntries(
    ["/", "/pricing", "/team", "/privacy", "/resources"].map((path) => [path, 2000])
  );
  const BUDGETS = { routes: ROUTES, fonts: 100, largestChunk: 2000, threeChunk: 2000 };

  async function assetDir({ entry = "start()", html = HTML } = {}) {
    const dir = await buildDir();
    for (const file of [...pages.keys(), "spa.html", "404.html"]) {
      await writeFile(join(dir, file), html);
    }
    await mkdir(join(dir, "assets"), { recursive: true });
    await writeFile(join(dir, "assets", FONT), "f".repeat(80));
    await writeFile(join(dir, "assets", "index-a.js"), entry);
    await writeFile(join(dir, "assets", "sceneStage-a.js"), "draw()");
    return dir;
  }

  it("passes a build inside its budgets", async () => {
    await expect(verifyAssets(await assetDir(), BUDGETS)).resolves.toBeUndefined();
  });

  it.each([
    [{ routes: { ...ROUTES, "/": 10 } }, "initial transfer of / is"],
    [{ fonts: 79 }, "total font size is 80 bytes"],
    [{ largestChunk: 1 }, "largest JS chunk (index-a.js)"],
    [{ threeChunk: 1 }, "three.js chunk is"],
  ])("fails over budget %o", async (budget, message) => {
    const dir = await assetDir();
    await expect(verifyAssets(dir, { ...BUDGETS, ...budget })).rejects.toThrow(message);
  });

  it("fails when a page does not preload the font", async () => {
    const dir = await assetDir({ html: '<script src="/assets/index-a.js"></script>' });
    await expect(verifyAssets(dir, BUDGETS)).rejects.toThrow("does not preload the Inter font");
  });

  it("fails when the entry chunk carries the resources catalog", async () => {
    const dir = await assetDir({ entry: `const url = "${resources[0].sources[0].url}";` });
    await expect(verifyAssets(dir, BUDGETS)).rejects.toThrow("carries the resources catalog");
  });

  it("fails when a budgeted page's HTML is missing", async () => {
    const dir = await assetDir();
    await rm(join(dir, "pricing.html"));
    await expect(verifyAssets(dir, BUDGETS)).rejects.toThrow("pricing.html");
  });

  it("fails when there is no three.js chunk to measure", async () => {
    const dir = await assetDir();
    await rm(join(dir, "assets", "sceneStage-a.js"));
    await expect(verifyAssets(dir, BUDGETS)).rejects.toThrow("no three.js chunk");
  });

  it("fails when the catalog check finds no scripts to read", async () => {
    const html = `<link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/${FONT}" />`;
    const dir = await assetDir({ html });
    await expect(verifyAssets(dir, BUDGETS)).rejects.toThrow("no scripts to check");
  });

  it("fails when a static public route has no budget", async () => {
    const { "/privacy": _unbudgeted, ...routes } = ROUTES;
    const dir = await assetDir();
    await expect(verifyAssets(dir, { ...BUDGETS, routes })).rejects.toThrow(
      "/privacy has no budget"
    );
  });
});
