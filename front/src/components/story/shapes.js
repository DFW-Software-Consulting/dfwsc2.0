import { BALL, createRandom, lerp3 } from "./city.js";
import { createLandTest } from "./landMask.js";

// Where every particle sits at each of the five stops. Pure functions: one Float32Array of
// `count` vec4s per shape. xyz is the position; w packs how the point looks as
// `kind + level`, where level (0..0.99) is its brightness, or its phase for the kinds that
// move or pulse. The vertex shader unpacks it (see shaders.js, which must agree on KIND).

const KIND = {
  blue: 0,
  pale: 1,
  sand: 2,
  twinkle: 3, // sand window light that fades in and out
  flow: 4, // travels forward along the shape's path; level is the starting phase
  back: 5, // travels the other way
  chase: 6, // pale light that runs around; level is its place in the run
  chaseSand: 7,
};

const style = (kind, level) => kind + Math.min(0.99, Math.max(0, level));
const TAU = Math.PI * 2;

/** Fills a shape by drawing each point from a weighted list of makers, in random order. */
function scatter(count, random, makers) {
  const out = new Float32Array(count * 4);
  const total = makers.reduce((sum, [share]) => sum + share, 0);
  for (let i = 0; i < count; i++) {
    let pick = random() * total;
    let make = makers[0][1];
    for (const [share, maker] of makers) {
      make = maker;
      pick -= share;
      if (pick < 0) break;
    }
    const [x, y, z, w] = make();
    out[i * 4] = x;
    out[i * 4 + 1] = y;
    out[i * 4 + 2] = z;
    out[i * 4 + 3] = w;
  }
  return out;
}

/** Picks from `items` in proportion to `size(item)`. */
function weighted(items, size, random) {
  const sums = [];
  let total = 0;
  for (const item of items) {
    total += size(item);
    sums.push(total);
  }
  return () => {
    const goal = random() * total;
    let lo = 0;
    let hi = sums.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sums[mid] < goal) lo = mid + 1;
      else hi = mid;
    }
    return items[lo];
  };
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Stop 0: Dallas at night. */
function skyline(count, random, city) {
  const nextEdge = weighted(city.segments, (e) => distance(e.a, e.b) * e.weight, random);
  const nextWall = weighted(
    city.walls,
    (w) => distance(w.a, w.b) * distance(w.b, w.c) * w.lit * (1 - w.haze * 0.6),
    random
  );
  const onEdge = () => {
    const { a, b, weight } = nextEdge();
    const p = lerp3(a, b, random());
    const bright = 0.16 + Math.min(1, weight / 2) * (0.25 + random() * 0.5);
    return [...p, style(random() < 0.35 ? KIND.pale : KIND.blue, bright)];
  };
  const onWindow = () => {
    const { a, b, d } = nextWall();
    const wide = distance(a, b);
    const tall = distance(a, d);
    // Snapped to the same grid the wall shader draws its windows on.
    const u = ((Math.floor((random() * wide) / 0.17) + 0.5) * 0.17) / wide;
    const v = ((Math.floor((random() * tall) / 0.15) + 0.5) * 0.15) / tall;
    const p = lerp3(a, b, Math.min(0.97, u));
    return [p[0], a[1] + (d[1] - a[1]) * Math.min(0.99, v), p[2], style(KIND.twinkle, random())];
  };
  const onBall = () => {
    const p = city.ball[Math.floor(random() * city.ball.length)];
    // The lights run around the ball and climb as they go.
    const turn = Math.atan2(p[2] - BALL.z, p[0] - BALL.x) / TAU + (p[1] - BALL.y) * 0.45;
    return [...p, style(random() < 0.3 ? KIND.chaseSand : KIND.chase, turn - Math.floor(turn))];
  };
  const onArch = () => {
    const i = Math.floor(random() * (city.arch.length - 1));
    const p = lerp3(city.arch[i], city.arch[i + 1], random());
    return [...p, style(KIND.pale, 0.35 + random() * 0.45)];
  };
  const onCable = () => {
    const [top, foot] = city.cables[Math.floor(random() * city.cables.length)];
    const p = lerp3(top, foot, random());
    return [...p, style(KIND.blue, 0.12 + random() * 0.3)];
  };
  const car = () => {
    const back = random() < 0.5;
    const lane = (back ? -0.2 : 0.2) + (random() - 0.5) * 0.08;
    return [lane, 0.05, 0, style(back ? KIND.back : KIND.flow, random())];
  };
  const onWater = () => {
    const z = 3 + random() ** 1.6 * 24;
    const x = (random() - 0.5) * 46 * (1 - z / 50);
    return [x, 0, z, style(random() < 0.25 ? KIND.twinkle : KIND.blue, random() * 0.28)];
  };
  return scatter(count, random, [
    [0.42, onEdge],
    [0.25, onWindow],
    [0.07, onBall],
    [0.06, onArch],
    [0.07, onCable],
    [0.035, car],
    [0.095, onWater],
  ]);
}

/** A point on the outline (or, less often, the top) of a thin slab; half sizes w, h, d. */
function slabPoint(random, w, h, d, edgeShare = 0.72) {
  const side = () => (random() < 0.5 ? -1 : 1);
  const along = () => random() * 2 - 1;
  if (random() >= edgeShare) return [along() * w, h, along() * d, false];
  if (random() * (w + d + h) < h) return [side() * w, along() * h, side() * d, true];
  return random() * (w + d) < w
    ? [along() * w, side() * h, side() * d, true]
    : [side() * w, side() * h, along() * d, true];
}

/** Stop 1: one stack of slabs over each service, each with its own top. Pitch 1. */
function modules(count, random) {
  const W = 0.25;
  const H = 0.02;
  const LAYERS = [-0.27, -0.11, 0.05];
  const column = [-1.5, -0.5, 0.5, 1.5];
  const slab = () => {
    const c = Math.floor(random() * 4);
    const layer = Math.floor(random() * 3);
    const [x, y, z, edge] = slabPoint(random, W, H, W);
    const level = edge ? 0.4 + layer * 0.14 + random() * 0.2 : random() * 0.13;
    return [
      column[c] + x,
      y + LAYERS[layer],
      z,
      style(layer === 2 && edge ? KIND.pale : KIND.blue, level),
    ];
  };
  const TOP = LAYERS[2] + H;
  const line = (x0, z0, x1, z1, y = TOP + 0.002) => {
    const t = random();
    return [x0 + (x1 - x0) * t, y, z0 + (z1 - z0) * t];
  };
  const ring = (cx, cz, r, y = TOP) => {
    const a = random() * TAU;
    return [cx + Math.cos(a) * r, y, cz + Math.sin(a) * r];
  };
  const block = (cx, cz, w, h, d) => {
    const [x, y, z] = slabPoint(random, w, h / 2, d, 0.85);
    return [cx + x, TOP + 0.03 + h / 2 + y, cz + z];
  };
  // 01 a page, 02 a dashboard, 03 linked nodes, 04 an unbroken loop.
  const tops = [
    () => {
      const r = random();
      if (r < 0.3) return line(-0.21, -0.16, 0.21, -0.16);
      if (r < 0.62) return block(-0.09, 0.03, 0.1, 0.035, 0.12);
      const row = -0.06 + Math.floor(random() * 4) * 0.07;
      return line(0.06, row, 0.2, row);
    },
    () => {
      const i = Math.floor(random() * 4);
      return block(-0.15 + i * 0.1, 0, 0.034, 0.06 + [0.05, 0.13, 0.09, 0.2][i], 0.034);
    },
    () => {
      const nodes = [
        [-0.16, 0.12],
        [0.16, 0.12],
        [0, -0.15],
      ];
      const i = Math.floor(random() * 3);
      const a = nodes[i];
      const b = nodes[(i + 1) % 3];
      return random() < 0.55 ? ring(a[0], a[1], 0.058, TOP + 0.05) : line(...a, ...b, TOP + 0.05);
    },
    () => {
      const a = random() * TAU;
      const tube = random() * TAU;
      const r = 0.15 + Math.cos(tube) * 0.022;
      return [Math.cos(a) * r, TOP + 0.1 + Math.sin(tube) * 0.022, Math.sin(a) * r];
    },
  ];
  const top = () => {
    const c = Math.floor(random() * 4);
    const [x, y, z] = tops[c]();
    return [
      column[c] + x,
      y,
      z,
      style(random() < 0.75 ? KIND.sand : KIND.pale, 0.45 + random() * 0.4),
    ];
  };
  const corner = () => {
    // Faint uprights that hold the layers together.
    const c = Math.floor(random() * 4);
    const sx = random() < 0.5 ? -1 : 1;
    const sz = random() < 0.5 ? -1 : 1;
    return [
      column[c] + sx * W,
      -0.27 + random() * 0.32,
      sz * W,
      style(KIND.blue, 0.1 + random() * 0.15),
    ];
  };
  const floor = () => {
    const c = Math.floor(random() * 4);
    const r = 0.3 + random() * 0.2;
    const a = random() * TAU;
    return [column[c] + Math.cos(a) * r, -0.3, Math.sin(a) * r, style(KIND.blue, random() * 0.14)];
  };
  return scatter(count, random, [
    [0.56, slab],
    [0.27, top],
    [0.05, corner],
    [0.12, floor],
  ]);
}

/** Stop 2: three steps as rings, threaded by one stream that runs left to right. Pitch 1. */
function steps(count, random) {
  const ring = () => {
    const i = Math.floor(random() * 3);
    const a = random();
    const tube = random() * TAU;
    const thick = 0.012 + (random() < 0.25 ? 0.03 : 0);
    const r = 0.25 + Math.cos(tube) * thick;
    const phase = a + i / 3;
    return [
      i - 1 + Math.sin(tube) * thick,
      Math.cos(a * TAU) * r,
      Math.sin(a * TAU) * r,
      random() < 0.7
        ? style(KIND.chase, phase - Math.floor(phase))
        : style(i === 2 ? KIND.sand : KIND.blue, 0.35 + random() * 0.4),
    ];
  };
  // Inner rings: one more for each step, so the three read as 1, 2, 3.
  const inner = () => {
    const i = random() < 0.2 ? 0 : random() < 0.45 ? 1 : 2;
    const which = Math.floor(random() * (i + 1));
    const a = random() * TAU;
    const r = 0.19 - which * 0.045;
    return [i - 1, Math.cos(a) * r, Math.sin(a) * r, style(KIND.sand, 0.35 + random() * 0.35)];
  };
  const stream = () => {
    // y and z are the offset inside the stream; the shader moves the point along x.
    const a = random() * TAU;
    const r = random() ** 2 * 0.075;
    return [0, Math.cos(a) * r, Math.sin(a) * r, style(KIND.flow, random())];
  };
  return scatter(count, random, [
    [0.5, ring],
    [0.16, inner],
    [0.34, stream],
  ]);
}

const DALLAS = [-96.8, 32.78];
const CITIES = [
  [-74, 40.7],
  [-122.4, 37.8],
  [-87.6, 41.9],
  [-80.2, 25.8],
  [-123.1, 49.3],
  [-99.1, 19.4],
  [-43.2, -22.9],
  [-70.7, -33.4],
  [-0.1, 51.5],
  [2.3, 48.9],
  [13.4, 52.5],
  [-3.7, 40.4],
  [-74.1, 4.7],
  [-157.9, 21.3],
  [-149.9, 61.2],
  [3.4, 6.5],
];

/** Longitude/latitude in degrees to a point on the unit sphere, Dallas facing the viewer. */
function onGlobe([lon, lat], r = 1) {
  const a = ((lon - DALLAS[0]) * Math.PI) / 180;
  const b = (lat * Math.PI) / 180;
  return [Math.sin(a) * Math.cos(b) * r, Math.sin(b) * r, Math.cos(a) * Math.cos(b) * r];
}

/** Stop 3: a dotted globe, with arcs leaving Dallas. */
function globe(count, random) {
  const isLand = createLandTest();
  const land = [];
  for (let row = 0; row < 95; row++) {
    const lat = 83.25 - row * 1.5;
    const across = Math.max(1, Math.round(240 * Math.cos((lat * Math.PI) / 180)));
    for (let i = 0; i < across; i++) {
      const lon = -180 + ((i + 0.5) / across) * 360;
      if (isLand(lon, lat)) land.push(onGlobe([lon, lat]));
    }
  }
  const home = onGlobe(DALLAS);
  const arcs = CITIES.map((city) => {
    const to = onGlobe(city);
    return {
      to,
      angle: Math.acos(Math.min(1, home[0] * to[0] + home[1] * to[1] + home[2] * to[2])),
    };
  });
  let nextLand = Math.floor(random() * land.length);
  const ground = () => {
    // Stepping by a prime visits every dot before repeating one.
    nextLand = (nextLand + 7919) % land.length;
    return [
      ...land[nextLand],
      style(random() < 0.16 ? KIND.pale : KIND.blue, 0.35 + random() * 0.4),
    ];
  };
  const arc = () => {
    const { to, angle } = arcs[Math.floor(random() * arcs.length)];
    const t = random();
    const s = Math.sin(angle);
    const a = Math.sin((1 - t) * angle) / s;
    const b = Math.sin(t * angle) / s;
    const lift = 1 + Math.sin(t * Math.PI) * Math.min(0.3, angle * 0.2);
    return [
      (home[0] * a + to[0] * b) * lift,
      (home[1] * a + to[1] * b) * lift,
      (home[2] * a + to[2] * b) * lift,
      style(KIND.chaseSand, t),
    ];
  };
  const marker = () => {
    const spot = random() < 0.2 ? home : arcs[Math.floor(random() * arcs.length)].to;
    const r = spot === home ? 0.016 : 0.009;
    const j = () => (random() - 0.5) * 2 * r;
    return [spot[0] + j(), spot[1] + j(), spot[2] + j(), style(KIND.sand, 0.6 + random() * 0.39)];
  };
  const sea = () => {
    const y = random() * 2 - 1;
    const a = random() * TAU;
    const r = Math.sqrt(1 - y * y);
    return [Math.cos(a) * r, y, Math.sin(a) * r, style(KIND.blue, 0.04 + random() * 0.14)];
  };
  return scatter(count, random, [
    [0.5, ground],
    [0.2, arc],
    [0.04, marker],
    [0.26, sea],
  ]);
}

/**
 * Stop 4: the DFW mark, from the opaque pixels of the logo (an ImageData-like object).
 * Returns null when there is nothing opaque to sample.
 */
export function logoShape(count, { data, width, height }) {
  const random = createRandom(55);
  const solid = [];
  for (let i = 0; i < width * height; i++) if (data[i * 4 + 3] > 140) solid.push(i);
  if (solid.length === 0) return null;
  const opaque = (x, y) =>
    x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4 + 3] > 140;
  const rim = solid.filter((i) => {
    const x = i % width;
    const y = Math.floor(i / width);
    return !(opaque(x - 1, y) && opaque(x + 1, y) && opaque(x, y - 1) && opaque(x, y + 1));
  });
  const half = Math.max(width, height) / 2;
  const at = (pixels, lift) => () => {
    const i = pixels[Math.floor(random() * pixels.length)];
    const r = data[i * 4];
    const b = data[i * 4 + 2];
    const kind = r > 235 && b > 235 ? KIND.pale : b > r ? KIND.blue : KIND.sand;
    return [
      ((i % width) + random() - width / 2) / half,
      -(Math.floor(i / width) + random() - height / 2) / half,
      (random() - 0.5) * 0.16,
      style(kind, lift + random() * 0.35),
    ];
  };
  return scatter(count, random, [
    [0.68, at(solid, 0.3)],
    [0.32, at(rim, 0.6)],
  ]);
}

/**
 * All five shapes, the same number of points in each. The last one starts as a copy of the
 * globe and is replaced once the logo image has been read (see StoryScene).
 */
export function buildShapes(count, city) {
  const random = createRandom(2020);
  const world = globe(count, random);
  return [
    skyline(count, random, city),
    modules(count, random),
    steps(count, random),
    world,
    world.slice(),
  ];
}
