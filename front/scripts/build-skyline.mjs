// Traces the static Home skyline from the same model the three.js scene uses, so the
// fallback and the live city line up. After changing city.js, run from front/:
// node scripts/build-skyline.mjs && npx biome check --write src/components/story/skylinePaths.js
// It rewrites src/components/story/skylinePaths.js.
import { writeFile } from "node:fs/promises";
import { buildCity } from "../src/components/story/city.js";

const SCALE = 40; // drawing units per model unit at the city's own distance
const DISTANCE = 40; // where the eye stands, as in StoryScene
const EYE = 1.15;
const LEFT = -12.5 * SCALE;
const RIGHT = 9 * SCALE;
const TOP = -9.6 * SCALE;
const BASE = EYE * SCALE;
const W = RIGHT - LEFT;
const H = Math.round(BASE - TOP);

const project = ([x, y, z]) => {
  const d = DISTANCE - z;
  const s = (SCALE * DISTANCE) / d;
  return [x * s - LEFT, (EYE - y) * s - TOP, d];
};

const city = buildCity();
const depth = new Float32Array(W * H).fill(Infinity);
const standing = new Float32Array(W * H).fill(Infinity); // depth of the buildings alone
const hazeAt = new Float32Array(W * H).fill(-1);
const { position, info } = city.faces;
for (let t = 0; t < position.length / 9; t++) {
  const [a, b, c] = [0, 3, 6].map((o) => project(position.subarray(t * 9 + o, t * 9 + o + 3)));
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
  if (Math.abs(area) < 1e-6) continue;
  const slim = Math.max(position[t * 9 + 2], position[t * 9 + 5], position[t * 9 + 8]) > 5;
  const clampX = (v) => Math.max(0, Math.min(W - 1, v));
  const clampY = (v) => Math.max(0, Math.min(H - 1, v));
  const x1 = clampX(Math.ceil(Math.max(a[0], b[0], c[0])));
  const y1 = clampY(Math.ceil(Math.max(a[1], b[1], c[1])));
  for (let y = clampY(Math.floor(Math.min(a[1], b[1], c[1]))); y <= y1; y++) {
    for (let x = clampX(Math.floor(Math.min(a[0], b[0], c[0]))); x <= x1; x++) {
      const u = ((b[0] - x) * (c[1] - y) - (c[0] - x) * (b[1] - y)) / area;
      const v = ((c[0] - x) * (a[1] - y) - (a[0] - x) * (c[1] - y)) / area;
      const w = 1 - u - v;
      if (u < 0 || v < 0 || w < 0) continue;
      const d = u * a[2] + v * b[2] + w * c[2];
      depth[y * W + x] = Math.min(d, depth[y * W + x]);
      // The bridge and Reunion Tower stand in front on thin legs: not part of the mass.
      if (!slim && d < standing[y * W + x]) {
        standing[y * W + x] = d;
        hazeAt[y * W + x] = info[t * 12 + 3];
      }
    }
  }
}

// The mass of the city: for every column, how high it reaches.
function silhouette(accept) {
  const tops = [];
  for (let x = 0; x < W; x++) {
    let y = 0;
    while (y < H && !accept(y * W + x)) y++;
    tops.push(y);
  }
  let path = `M0 ${H}V${tops[0]}`;
  let from = 0;
  for (let x = 1; x < W; x++) {
    if (Math.abs(tops[x] - tops[x - 1]) > 2) {
      // A wall: finish the roof line, then step.
      if (tops[x - 1] !== tops[from]) path += `L${x - 1} ${tops[x - 1]}`;
      else path += `H${x}`;
      path += `V${tops[x]}`;
      from = x;
    } else if (x - from > 14) {
      path += tops[x] === tops[from] ? `H${x}` : `L${x} ${tops[x]}`;
      from = x;
    }
  }
  // A flat run needs only its far end.
  return `${path}H${W}V${H}Z`.replace(/H\d+(?=H)/g, "");
}

// Two numbers of path data: a minus sign is its own separator.
const pair = (a, b) => `${a}${b < 0 ? "" : " "}${b}`;

// Outlines with hidden parts removed, as merged straight runs. The Home page carries these
// twice (HTML and script) against a size budget, so they are written short: each run starts
// from its end nearer the pen, every step is relative, and a slanted run leaves out its "l"
// (pairs after "m" are lines already). The drawing is the same.
function outlines(edges) {
  let path = "";
  let penX = 0;
  let penY = 0;
  for (const [a, b] of edges) {
    const p = project(a);
    const q = project(b);
    const steps = Math.max(2, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2));
    let start = null;
    const at = (t) => [0, 1, 2].map((i) => p[i] + (q[i] - p[i]) * t);
    const put = (t0, t1) => {
      let [x0, y0] = at(t0).map(Math.round);
      let [x1, y1] = at(t1).map(Math.round);
      if (Math.hypot(x1 - x0, y1 - y0) < 5) return;
      if (Math.abs(x1 - penX) + Math.abs(y1 - penY) < Math.abs(x0 - penX) + Math.abs(y0 - penY)) {
        [x0, y0, x1, y1] = [x1, y1, x0, y0];
      }
      const dx = x1 - x0;
      const dy = y1 - y0;
      path += `m${pair(x0 - penX, y0 - penY)}`;
      path += dx === 0 ? `v${dy}` : dy === 0 ? `h${dx}` : `${dx < 0 ? "" : " "}${pair(dx, dy)}`;
      [penX, penY] = [x1, y1];
    };
    for (let i = 0; i <= steps; i++) {
      const [x, y, d] = at(i / steps);
      const cell = Math.round(y) * W + Math.round(x);
      const inside = x >= 0 && x < W && y >= 0 && y < H;
      const seen = inside && d <= depth[cell] + 0.12;
      if (seen && start === null) start = i / steps;
      if (!seen && start !== null) {
        put(start, (i - 1) / steps);
        start = null;
      }
    }
    if (start !== null) put(start, 1);
  }
  return path;
}

const landmarks = city.segments.filter((e) => e.weight >= 0.9 || (e.weight === 0.75 && e.a[2] > 5)).map((e) => [e.a, e.b]);
const arch = city.arch.filter((_, i) => i % 4 === 0).map((p) => project(p).slice(0, 2).map(Math.round));
const ball = project([4.7, 5.35, 7]);
const out = {
  box: `0 0 ${W} ${H}`,
  origin: { x: -LEFT / SCALE, y: -TOP / SCALE, width: W / SCALE },
  mass: silhouette((i) => hazeAt[i] >= 0),
  near: silhouette((i) => hazeAt[i] >= 0 && hazeAt[i] < 0.2),
  lines: outlines(landmarks),
  cables: outlines(city.cables.filter((_, i) => i % 2 === 0)),
  arch: `M${arch.map((p) => p.join(" ")).join("L")}`,
  ball: [Math.round(ball[0]), Math.round(ball[1]), Math.round((0.74 * SCALE * DISTANCE) / ball[2])],
};
await writeFile(
  new URL("../src/components/story/skylinePaths.js", import.meta.url),
  `// Generated by scripts/build-skyline.mjs from city.js. Do not edit by hand.
// 1 model unit = ${SCALE}; the horizon is ${-TOP} down and the city's middle ${-LEFT} across.
export const VIEW_BOX = "${out.box}";
export const MASS = "${out.mass}";
export const NEAR = "${out.near}";
export const LINES = "${out.lines}";
export const CABLES = "${out.cables}";
export const ARCH = "${out.arch}";
export const SKYLINE_BALL = { cx: ${out.ball[0]}, cy: ${out.ball[1]}, r: ${out.ball[2]} };
`
);
