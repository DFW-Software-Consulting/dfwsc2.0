// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { verifyBuild } from "../../scripts/verify-build.mjs";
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
