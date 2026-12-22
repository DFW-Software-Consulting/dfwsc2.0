// Fails unless the build output holds the prerendered pages nginx routes to. Without them
// nginx would 404 real pages or serve an empty shell, so this guards the Docker build.
// Also fails when the output outgrows BUDGETS, loses the font preload, or pulls the
// resources catalog back into what every page loads.
// Run from prerender.mjs, and directly (`node scripts/verify-build.mjs [dir]`) in the Dockerfile.
import { access, readdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { brotliCompressSync, constants } from "node:zlib";
import { resources } from "../src/content/resources.js";
import { RESOURCE_INDEX } from "../src/content/resourcePaths.js";
import { canonicalUrl, fileFor, INDEXABLE_PATHS, PUBLIC_ROUTES } from "../src/seo/meta.js";
import { STATIC_ROUTES } from "../src/seo/site.js";

const EXTRA = ["spa.html", "404.html", "sitemap.xml"];

/**
 * Size budgets in bytes. Text is measured at brotli quality 11, fonts as shipped (woff2 is
 * already compressed). Each value is the size at the time it was set plus about 5%.
 * To grow one on purpose, run `npm run build`, take the size the failure reports, add 5%,
 * edit this table and say why in the pull request.
 */
export const BUDGETS = {
  // A route's HTML plus the scripts, stylesheets, module preloads and non-lazy images it
  // links. Fonts are budgeted separately.
  routes: {
    "/": 146_000,
    "/pricing": 142_000,
    "/team": 141_500,
    "/resources": 107_500,
    "/privacy": 96_000,
  },
  fonts: 38_100, // every .woff / .woff2 in the output
  largestChunk: 72_300, // largest JS chunk other than three.js (the entry chunk)
  threeChunk: 112_100, // the lazy three.js chunk (sceneStage)
};

const THREE_CHUNK = /^sceneStage-/;
const FONT_PRELOAD =
  /<link rel="preload" as="font" type="font\/woff2" crossorigin href="\/(assets\/inter-latin-wght-normal-[\w-]+\.woff2)" \/>/;

const brotli = (buffer) =>
  brotliCompressSync(buffer, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length;

/** Local files a page makes the browser fetch up front, apart from fonts. */
function initialFiles(html) {
  const files = new Set();
  for (const [tag] of html.matchAll(/<(?:script|link|img)\b[^>]*>/g)) {
    if (tag.startsWith("<img") && tag.includes('loading="lazy"')) continue;
    if (tag.startsWith("<link") && !/rel="(?:stylesheet|modulepreload)"/.test(tag)) continue;
    const url = tag.match(/\s(?:src|href)="\/([^"]+)"/)?.[1];
    if (url) files.add(url);
  }
  return [...files];
}

function overBudget(label, size, budget) {
  if (size <= budget) return [];
  return [`${label} is ${size} bytes, over its budget of ${budget}`];
}

/** Sizes, font preload and catalog split of a finished build. Reports every failure at once. */
export async function verifyAssets(dir, budgets = BUDGETS) {
  const failures = [];
  const assets = await readdir(join(dir, "assets"));

  // A check with nothing to measure must fail, not pass.
  for (const path of [...Object.keys(STATIC_ROUTES), RESOURCE_INDEX]) {
    if (!(path in budgets.routes)) failures.push(`${path} has no budget`);
  }

  for (const [path, budget] of Object.entries(budgets.routes)) {
    const file = fileFor(path);
    const html = await readFile(join(dir, file));
    const sizes = await Promise.all(
      initialFiles(html.toString()).map(async (name) => brotli(await readFile(join(dir, name))))
    );
    const total = sizes.reduce((sum, size) => sum + size, brotli(html));
    failures.push(...overBudget(`initial transfer of ${path}`, total, budget));
  }

  let fonts = 0;
  let largest = { name: "", size: 0 };
  let three = 0;
  for (const name of assets) {
    if (/\.woff2?$/.test(name)) fonts += (await readFile(join(dir, "assets", name))).length;
    if (!name.endsWith(".js")) continue;
    const size = brotli(await readFile(join(dir, "assets", name)));
    if (THREE_CHUNK.test(name)) three = Math.max(three, size);
    else if (size > largest.size) largest = { name, size };
  }
  if (three === 0) failures.push(`no three.js chunk matched ${THREE_CHUNK}`);
  failures.push(
    ...overBudget("total font size", fonts, budgets.fonts),
    ...overBudget(`largest JS chunk (${largest.name})`, largest.size, budgets.largestChunk),
    ...overBudget("three.js chunk", three, budgets.threeChunk)
  );

  const catalogUrls = resources.map(({ sources }) => sources[0].url);
  const pages = [...Object.keys(PUBLIC_ROUTES).map(fileFor), "spa.html", "404.html"];
  for (const file of pages) {
    const html = await readFile(join(dir, file), "utf8");
    const font = html.match(FONT_PRELOAD)?.[1];
    if (!font || !assets.includes(font.slice("assets/".length))) {
      failures.push(`${file} does not preload the Inter font`);
    }
  }
  // Every page without catalog content must not download it.
  const others = Object.keys(budgets.routes)
    .filter((path) => !path.startsWith("/resources"))
    .map(fileFor)
    .concat("spa.html", "404.html");
  const scripts = new Set();
  for (const file of others) {
    for (const name of initialFiles(await readFile(join(dir, file), "utf8"))) {
      if (name.endsWith(".js")) scripts.add(name);
    }
  }
  if (scripts.size === 0) failures.push("the catalog check found no scripts to check");
  for (const name of scripts) {
    const code = await readFile(join(dir, name), "utf8");
    if (catalogUrls.some((url) => code.includes(url))) {
      failures.push(`${name} carries the resources catalog but loads on non-resource pages`);
    }
  }

  if (failures.length > 0) {
    throw new Error(`Build check failed:\n  ${[...new Set(failures)].join("\n  ")}`);
  }
}

export async function verifyBuild(dir) {
  const pages = Object.keys(PUBLIC_ROUTES).map(fileFor);
  for (const file of [...pages, ...EXTRA]) {
    try {
      await access(join(dir, file));
    } catch {
      throw new Error(`Build check failed: ${file} is missing from ${dir}`);
    }
  }
  for (const [path, { indexable }] of Object.entries(PUBLIC_ROUTES)) {
    const file = fileFor(path);
    const html = await readFile(join(dir, file), "utf8");
    if (!html.includes("<h1")) {
      throw new Error(`Build check failed: ${file} has no <h1>, so it was not prerendered`);
    }
    if (indexable && !html.includes(`rel="canonical" href="${canonicalUrl(path)}"`)) {
      throw new Error(`Build check failed: ${file} has no clean canonical link`);
    }
    if (!indexable && !html.includes('name="robots" content="noindex,follow"')) {
      throw new Error(`Build check failed: ${file} must be noindex,follow`);
    }
    // The entry CSS plus the page's own lazy-chunk CSS; without the latter the first paint is unstyled.
    if ((html.match(/<link[^>]+rel="stylesheet"/g) ?? []).length < 2) {
      throw new Error(`Build check failed: ${file} does not link its page stylesheet`);
    }
  }
  const sitemap = await readFile(join(dir, "sitemap.xml"), "utf8");
  const actual = Array.from(sitemap.matchAll(/<loc>([^<]+)<\/loc>/g), ([, url]) => url).sort();
  const expected = INDEXABLE_PATHS.map(canonicalUrl).sort();
  if (actual.length !== expected.length || actual.some((url, i) => url !== expected[i])) {
    throw new Error("Build check failed: sitemap.xml does not match the indexable canonical routes");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "..", "build-dist"));
  await verifyBuild(dir);
  await verifyAssets(dir);
  process.stdout.write(`Build check passed for ${dir}\n`);
}
