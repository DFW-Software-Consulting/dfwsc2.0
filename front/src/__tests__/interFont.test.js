// @vitest-environment node
// Guards the committed Inter subset (scripts/build-font.py): the file matches its manifest
// and budget, styles/fonts.css declares what it covers, and nothing in src asks it for a
// weight or OpenType feature it no longer has.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { BUDGETS } from "../../scripts/verify-build.mjs";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const FONT = join(SRC, "assets/fonts/inter-latin-wght-normal");
const require = createRequire(import.meta.url);
// Resolved at run time: CI's dead-code job installs nothing and cannot follow a `?raw` import.
const UPSTREAM = dirname(require.resolve("@fontsource-variable/inter/package.json"));
const SOURCE = "files/inter-latin-wght-normal.woff2";
const manifest = () => {
  const data = JSON.parse(readFileSync(`${FONT}.json`, "utf8"));
  return { ...data, features: data.features.split(" ") };
};
const fontsCss = () => readFileSync(join(SRC, "styles/fonts.css"), "utf8");
// The range the @font-face declares; the browser clamps every weight to it. The file's own
// axis may reach further (see scripts/build-font.py).
const declaredWeights = () =>
  fontsCss()
    .match(/font-weight: (\d+) (\d+);/)
    .slice(1)
    .map(Number);
const provided = () => ({ weights: declaredWeights(), features: manifest().features });

// The table order of the WOFF2 spec; a directory entry names a known table by its index.
const TAGS = `cmap head hhea hmtx maxp name OS/2 post cvt_ fpgm glyf loca prep CFF_ VORG EBDT
  EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC
  COLR CPAL SVG_ sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar`
  .split(/\s+/)
  .map((tag) => tag.replace("_", " "));

/** The decompressed tables of a WOFF2 file, by tag (transformed glyf/loca are left as is). */
function woff2Tables(file) {
  let at = 48;
  const number = () => {
    let value = 0;
    let byte;
    do {
      byte = file[at++];
      value = value * 128 + (byte & 0x7f);
    } while (byte & 0x80);
    return value;
  };
  const entries = [];
  for (let i = 0; i < file.readUInt16BE(12); i++) {
    const flags = file[at++];
    let tag = TAGS[flags & 0x3f];
    if ((flags & 0x3f) === 0x3f) {
      tag = file.toString("latin1", at, at + 4);
      at += 4;
    }
    let length = number();
    const version = flags >> 6;
    const transformed = tag === "glyf" || tag === "loca" ? version !== 3 : version !== 0;
    if (transformed) length = number();
    entries.push([tag, length]);
  }
  const data = brotliDecompressSync(file.subarray(at, at + file.readUInt32BE(20)));
  const tables = {};
  let offset = 0;
  for (const [tag, length] of entries) {
    tables[tag] = data.subarray(offset, offset + length);
    offset += length;
  }
  return tables;
}

/** Code points the cmap maps (format 4, which covers the whole basic plane). */
function cmapCodePoints(cmap) {
  const found = new Set();
  for (let i = 0; i < cmap.readUInt16BE(2); i++) {
    const table = cmap.subarray(cmap.readUInt32BE(8 + i * 8));
    if (table.readUInt16BE(0) !== 4) continue;
    const segments = table.readUInt16BE(6) / 2;
    const starts = 16 + segments * 2;
    const deltas = starts + segments * 2;
    const rangeOffsets = deltas + segments * 2;
    for (let s = 0; s < segments; s++) {
      const rangeOffset = table.readUInt16BE(rangeOffsets + s * 2);
      for (
        let cp = table.readUInt16BE(starts + s * 2);
        cp <= table.readUInt16BE(14 + s * 2);
        cp++
      ) {
        const glyph = rangeOffset
          ? table.readUInt16BE(
              rangeOffsets + s * 2 + rangeOffset + (cp - table.readUInt16BE(starts + s * 2)) * 2
            )
          : (cp + table.readUInt16BE(deltas + s * 2)) & 0xffff;
        if (glyph && cp !== 0xffff) found.add(cp);
      }
    }
  }
  return found;
}

function featureTags(table) {
  const list = table.readUInt16BE(6);
  return Array.from({ length: table.readUInt16BE(list) }, (_, i) =>
    table.toString("latin1", list + 2 + i * 6, list + 6 + i * 6)
  );
}

/** The OpenType feature tags of both layout tables, sorted. */
const layoutFeatures = (tables) =>
  [...new Set([...featureTags(tables.GSUB), ...featureTags(tables.GPOS)])].sort();

/** "0020-007E, 0131" or "U+0020-007E, U+0131" -> every code point. */
function expand(ranges) {
  return ranges.split(",").flatMap((part) => {
    const [from, to = from] = part.trim().replace("U+", "").split("-");
    const first = Number.parseInt(from, 16);
    return Array.from({ length: Number.parseInt(to, 16) - first + 1 }, (_, i) => first + i);
  });
}

// Tailwind scans this folder too, so utility class names are never written out in this
// file: each one would be added to the site's stylesheet.
const NUMERIC_FEATURES = {
  tabular_nums: "tnum",
  proportional_nums: "pnum",
  lining_nums: "lnum",
  oldstyle_nums: "onum",
  slashed_zero: "zero",
  ordinal_: "ordn",
  diagonal_fractions: "frac",
  stacked_fractions: "afrc",
};
const utility = (name) => name.replace(/_$/, "").replace("_", "-");

/** What a stylesheet or component asks of the font that the manifest does not provide. */
function unsupported(source, { weights: [min, max], features }) {
  const problems = [];
  const need = (feature, from) => {
    if (!features.includes(feature)) problems.push(`${from} needs the ${feature} feature`);
  };
  // CSS declarations (theme variables and arbitrary utilities included), React style objects
  // and JSX attributes. A value ends before `!important` or the utility's closing bracket.
  const declarations =
    /(?:(font-?weight(?:-[a-z]+)?)\s*[:=]|(font)\s*:)\s*\{?\s*["']?([^;"'{}\]!\n,]+)/gi;
  for (const [match, , shorthand, value] of source.matchAll(declarations)) {
    const words = value.trim().split(/\s+/);
    // In the `font` shorthand, sizes carry a unit; a bare number is the weight.
    const numbers = words.filter((word) => /^\d+(\.\d+)?$/.test(word)).map(Number);
    const outside = numbers.filter((weight) => weight < min || weight > max);
    if (!shorthand || words.length > 1) {
      for (const weight of outside) problems.push(`${match.trim()}: weight ${weight}`);
    }
  }
  for (const [match] of source.matchAll(/\bfont-(thin|extralight|light|black)\b|\bfont-\[\d+\]/g)) {
    problems.push(`${match}: utility weight outside ${min}-${max}`);
  }
  for (const [key, feature] of Object.entries(NUMERIC_FEATURES)) {
    const name = utility(key);
    if (new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(source)) need(feature, name);
  }
  // Anything else that selects features or axes directly has to be checked by hand.
  const direct =
    /font-?feature-?settings|font-?variation-?settings|font-?variant-?(caps|ligatures|alternates|position|east-asian)|font-?variant\s*:|\b(all-)?small-caps\b/gi;
  for (const [match] of source.matchAll(direct)) {
    problems.push(`${match}: check scripts/build-font.py keeps what this uses`);
  }
  return problems;
}

function sources(dir = SRC) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "__tests__" ? [] : sources(path);
    return /\.(css|jsx?)$/.test(entry.name) ? [path] : [];
  });
}

describe("Inter subset", () => {
  it("is the file the manifest describes, within the font budget", () => {
    const file = readFileSync(`${FONT}.woff2`);
    expect(file.length).toBeLessThanOrEqual(BUDGETS.fonts);
    expect(file.length).toBe(manifest().bytes);
    expect(createHash("sha256").update(file).digest("hex")).toBe(manifest().sha256);

    const tables = woff2Tables(file);
    const { codePoints, features, weights } = manifest();
    expect([...cmapCodePoints(tables.cmap)].sort((a, b) => a - b)).toEqual(expand(codePoints));
    expect(layoutFeatures(tables)).toEqual(features);
    const axis = tables.fvar.readUInt16BE(4);
    expect(tables.fvar.toString("latin1", axis, axis + 4)).toBe("wght");
    expect([4, 12].map((at) => tables.fvar.readInt32BE(axis + at) / 65536)).toEqual(weights);
  });

  it("was built from the installed source package, pinned to that version", () => {
    const installed = JSON.parse(readFileSync(join(UPSTREAM, "package.json"), "utf8")).version;
    const { devDependencies } = JSON.parse(readFileSync(join(SRC, "../package.json"), "utf8"));
    const advice =
      "regenerate with front/scripts/build-font.py, or keep @fontsource-variable/inter at the manifest's version";
    expect(manifest().source, advice).toBe(`@fontsource-variable/inter@${installed} ${SOURCE}`);
    expect(devDependencies["@fontsource-variable/inter"], advice).toBe(installed);
  });

  it("keeps every OpenType feature of the source file", () => {
    expect(layoutFeatures(woff2Tables(readFileSync(`${FONT}.woff2`)))).toEqual(
      layoutFeatures(woff2Tables(readFileSync(join(UPSTREAM, SOURCE))))
    );
  });

  it("is what fonts.css declares", () => {
    const css = fontsCss();
    expect(css).toContain('url("../assets/fonts/inter-latin-wght-normal.woff2")');
    const [low, high] = declaredWeights();
    expect([low, high]).toEqual([400, 800]);
    expect(manifest().weights[0]).toBeLessThanOrEqual(low);
    expect(manifest().weights[1]).toBeGreaterThanOrEqual(high);
    expect(css).toContain("font-display: swap;");
    // Same coverage as the source package: its latin unicode-range, and every code point of
    // its latin file, which names and punctuation typed into the portal rely on.
    const packageCss = readFileSync(join(UPSTREAM, "wght.css"), "utf8");
    const latin = packageCss.split("/* inter-latin-wght-normal */")[1];
    const range = (text) => expand(text.match(/unicode-range:([^;]+);/)[1]);
    expect(range(css)).toEqual(range(latin));
    const original = woff2Tables(readFileSync(join(UPSTREAM, SOURCE)));
    expect(expand(manifest().codePoints)).toEqual(
      [...cmapCodePoints(original.cmap)].sort((a, b) => a - b)
    );
  });

  it("covers every weight and feature the CSS and components use", () => {
    const carried = provided();
    const problems = sources().flatMap((path) =>
      unsupported(readFileSync(path, "utf8"), carried).map(
        (problem) => `${relative(SRC, path)}: ${problem}`
      )
    );
    expect(problems).toEqual([]);
  });

  it.each([
    "h1 { font-weight: 300; }",
    "h1 { font: 900 16px/1 Inter; }",
    'const style = { fontWeight: "200" };',
    `<p className="${utility("font_light")}">`,
    `<p className="${utility("oldstyle_nums")}">`,
    `td { font-variant-numeric: ${utility("slashed_zero")}; }`,
    'p { font-feature-settings: "ss01"; }',
    "p { font-variant: small-caps; }",
    "@theme { --font-weight-bold: 900; }",
    `<p className="[${"font"}-weight:900]">`,
    "h1 { font-weight:900!important; }",
    '<text fontWeight="900">',
    "<text fontWeight={900}>",
    "const style = { fontWeight: 900 };",
  ])("rejects %s", (source) => {
    expect(unsupported(source, provided())).not.toEqual([]);
  });
});
