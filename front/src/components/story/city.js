// The hero's city, modelled by hand: downtown Dallas seen across the Trinity, with the
// Margaret Hunt Hill Bridge leading in from the left. Pure geometry (no three.js), in units
// of roughly 30 m: x right, y up, z toward the viewer, the water at y = 0.
//
// `buildCity()` returns three views of the same model:
//   faces  solid walls, drawn with a window shader and used to hide what is behind them
//   edges  the lit outlines, drawn as lines
//   sampler data (edges, walls, ball, bridge) the particle generator places points on

/** Small seeded generator (mulberry32): the scene is the same on every load. */
export function createRandom(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const lerp3 = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

// Evening light from the front left: left-hand walls read lighter than right-hand ones.
const SUN = unit([-0.75, 0.25, 0.62]);

function createModel() {
  const position = [];
  const uv = [];
  const info = [];
  const edgePosition = [];
  const edgeWeight = [];
  const edges = [];
  const walls = [];
  let place = (p) => p;
  let center = [0, 0, 0];
  let seed = 1;

  const edge = (a, b, weight = 1) => {
    const p = place(a);
    const q = place(b);
    edges.push({ a: p, b: q, weight });
    edgePosition.push(...p, ...q);
    edgeWeight.push(weight, weight);
  };

  const line = (points, weight) => {
    for (let i = 1; i < points.length; i++) edge(points[i - 1], points[i], weight);
  };

  /** A flat convex wall. `windows` is the share of lit windows; 0 leaves it blank. */
  const wall = (points, { windows = 0.35, haze = 0 } = {}) => {
    const p = points.map(place);
    let normal = unit(cross(sub(p[1], p[0]), sub(p[2], p[0])));
    const middle = p.reduce((sum, v) => [sum[0] + v[0], sum[1] + v[1], sum[2] + v[2]], [0, 0, 0]);
    const outward = sub(
      middle.map((v) => v / p.length),
      place(center)
    );
    if (dot(normal, outward) < 0) normal = normal.map((v) => -v);
    const flat = Math.abs(normal[1]) > 0.7;
    const along = flat ? [1, 0, 0] : unit(cross([0, 1, 0], normal));
    const shade = 0.5 + 0.5 * dot(normal, SUN);
    const lit = flat ? 0 : windows;
    const push = (v) => {
      position.push(...v);
      uv.push(dot(sub(v, p[0]), along), v[1]);
      info.push(seed, lit, shade, haze);
    };
    for (let i = 1; i < p.length - 1; i++) {
      push(p[0]);
      push(p[i]);
      push(p[i + 1]);
    }
    if (lit > 0 && p.length === 4 && normal[2] > -0.1) {
      walls.push({ a: p[0], b: p[1], c: p[2], d: p[3], lit, haze });
    }
  };

  /** Extrudes a floor plan (x/z pairs) from y0 to y1, with roof and lit outline. */
  const prism = (plan, y0, y1, { weight = 1, base = 0.35, ...look } = {}) => {
    const n = plan.length;
    center = [0, (y0 + y1) / 2, 0];
    for (let i = 0; i < n; i++) {
      const [x0, z0] = plan[i];
      const [x1, z1] = plan[(i + 1) % n];
      wall(
        [
          [x0, y0, z0],
          [x1, y0, z1],
          [x1, y1, z1],
          [x0, y1, z0],
        ],
        look
      );
      edge([x0, y0, z0], [x0, y1, z0], weight);
      edge([x0, y1, z0], [x1, y1, z1], weight);
      if (base > 0) edge([x0, y0, z0], [x1, y0, z1], weight * base);
    }
    wall(
      plan.map(([x, z]) => [x, y1, z]),
      look
    );
  };

  const box = (w, d, y0, y1, look) =>
    prism(
      [
        [-w / 2, d / 2],
        [w / 2, d / 2],
        [w / 2, -d / 2],
        [-w / 2, -d / 2],
      ],
      y0,
      y1,
      look
    );

  /** Runs `build` in the local space of a building standing at x/z, turned by `yaw`. */
  const at = (x, z, yaw, build) => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    place = ([px, py, pz]) => [x + px * c + pz * s, py, z - px * s + pz * c];
    seed = (seed * 1.618 + 0.37) % 7;
    build();
    place = (p) => p;
  };

  return {
    at,
    box,
    edge,
    line,
    prism,
    wall,
    center: (c) => {
      center = c;
    },
    finish: () => ({
      faces: {
        position: new Float32Array(position),
        uv: new Float32Array(uv),
        info: new Float32Array(info),
      },
      edges: { position: new Float32Array(edgePosition), weight: new Float32Array(edgeWeight) },
      segments: edges,
      walls,
    }),
  };
}

// --- Landmarks ---------------------------------------------------------------------------

/** Bank of America Plaza: the tallest, a notched shaft that steps in twice, lit on every edge. */
function bankOfAmerica({ at, prism }) {
  const notched = (r, n) => [
    [-r + n, r],
    [r - n, r],
    [r - n, r - n],
    [r, r - n],
    [r, -r + n],
    [r - n, -r + n],
    [r - n, -r],
    [-r + n, -r],
    [-r + n, -r + n],
    [-r, -r + n],
    [-r, r - n],
    [-r + n, r - n],
  ];
  at(0.35, 0, 0.5, () => {
    prism(notched(0.88, 0.24), 0, 8.35, { weight: 1.7, windows: 0.3 });
    prism(notched(0.66, 0.2), 8.35, 8.95, { weight: 1.7, windows: 0.2, base: 0 });
    prism(notched(0.44, 0.14), 8.95, 9.45, { weight: 1.7, windows: 0, base: 0 });
  });
}

/** Renaissance Tower: double X bracing in lights, and the crown of spires. */
function renaissance({ at, box, line, edge }) {
  at(2.75, 0.6, 0.42, () => {
    const w = 1.75;
    const d = 1.35;
    const top = 7.55;
    box(w, d, 0, top, { weight: 0.9, windows: 0.22 });
    const x = w / 2 + 0.01;
    const z = d / 2 + 0.01;
    for (const [y0, y1] of [
      [0.25, 3.85],
      [3.95, 7.45],
    ]) {
      line(
        [
          [-x, y0, z],
          [x, y1, z],
        ],
        1.9
      );
      line(
        [
          [x, y0, z],
          [-x, y1, z],
        ],
        1.9
      );
      line(
        [
          [-x, y0, z],
          [-x, y1, -z],
        ],
        1.3
      );
      line(
        [
          [-x, y0, -z],
          [-x, y1, z],
        ],
        1.3
      );
    }
    const spire = (sx, sz, r, height) => {
      const tip = [sx, top + height, sz];
      for (const [ox, oz] of [
        [-r, r],
        [r, r],
        [r, -r],
        [-r, -r],
      ]) {
        edge([sx + ox, top, sz + oz], tip, 1.2);
        edge(
          [sx + ox * 0.55, top + height * 0.45, sz + oz * 0.55],
          [sx - ox * 0.55, top + height * 0.45, sz + oz * 0.55],
          0.7
        );
      }
    };
    spire(0, 0, 0.24, 2.15);
    for (const sx of [-0.66, 0.66]) for (const sz of [-0.46, 0.46]) spire(sx, sz, 0.1, 0.85);
  });
}

/** Comerica Bank Tower: setbacks that each end in a barrel vault, crossed at the top. */
function comerica({ at, box, line, wall, center }) {
  const arc = (r, y, z, flip) =>
    Array.from({ length: 15 }, (_, i) => {
      const a = Math.PI * (i / 14);
      const u = -Math.cos(a) * r;
      const p = [u, y + Math.sin(a) * r, z];
      return flip ? [p[2], p[1], p[0]] : p;
    });
  const vault = (r, y, half, flip) => {
    center([0, y - 1, 0]);
    const front = arc(r, y, half, flip);
    const back = arc(r, y, -half, flip);
    wall(front, { windows: 0 });
    wall(back, { windows: 0 });
    for (let i = 1; i < front.length; i++) {
      wall([front[i - 1], front[i], back[i], back[i - 1]], { windows: 0 });
    }
    line(front, 1.8);
    line(back, 0.8);
    line(arc(r * 0.62, y, half + 0.01, flip), 0.9);
  };
  at(-2.35, 0.3, 0.46, () => {
    box(1.72, 1.72, 0, 5.3, { windows: 0.34, weight: 1 });
    for (const flip of [false, true]) vault(0.44, 5.3, 0.88, flip);
    box(1.2, 1.2, 5.3, 6.75, { windows: 0.3, weight: 1.2, base: 0 });
    for (const flip of [false, true]) vault(0.6, 6.75, 0.62, flip);
  });
}

/** Fountain Place: a glass prism cut on the diagonal, one slope running most of its height. */
function fountainPlace({ at, wall, line, center }) {
  at(-4.75, 1, 0.38, () => {
    center([0, 3, 0]);
    const r = 0.92;
    const a = [-r, 0, r];
    const b = [r, 0, r];
    const c = [r, 0, -r];
    const d = [-r, 0, -r];
    const at2 = (p, y) => [p[0], y, p[2]];
    const ridgeFront = [-r * 0.42, 7.15, r];
    const ridgeBack = [-r * 0.42, 7.15, -r];
    const shoulder = at2(b, 4.15);
    const shoulderBack = at2(c, 4.15);
    const eave = at2(a, 6.1);
    const eaveBack = at2(d, 6.1);
    const glass = { windows: 0.16 };
    wall([a, b, shoulder, ridgeFront, eave], glass);
    wall([b, c, shoulderBack, shoulder], glass);
    wall([shoulder, shoulderBack, ridgeBack, ridgeFront], { windows: 0 });
    wall([eave, ridgeFront, ridgeBack, eaveBack], { windows: 0 });
    wall([d, a, eave, eaveBack], glass);
    line([a, eave, ridgeFront, shoulder, b], 1.6);
    line([d, eaveBack, ridgeBack, shoulderBack, c], 0.8);
    line([eave, eaveBack], 1);
    line([ridgeFront, ridgeBack], 1.6);
    line([shoulder, shoulderBack], 1.4);
    // The facet folds that make it read as a cut crystal.
    line([at2(a, 1.5), shoulder], 1);
    line([at2(a, 1.5), ridgeFront], 0.7);
    line([at2(b, 1.1), at2(c, 2.7)], 0.7);
  });
}

/** Trammell Crow Center: a broad shaft under a stepped pyramid roof. */
function trammellCrow({ at, box, wall, line, center }) {
  at(-3.6, -4.2, 0.5, () => {
    box(1.7, 1.7, 0, 6.1, { windows: 0.26, weight: 0.6, haze: 0.45 });
    box(1.35, 1.35, 6.1, 6.5, { windows: 0, weight: 0.6, haze: 0.45, base: 0 });
    center([0, 6, 0]);
    const r = 0.67;
    const tip = [0, 7.5, 0];
    const corners = [
      [-r, 6.5, r],
      [r, 6.5, r],
      [r, 6.5, -r],
      [-r, 6.5, -r],
    ];
    corners.forEach((corner, i) => {
      wall([corner, corners[(i + 1) % 4], tip], { windows: 0, haze: 0.45 });
      line([corner, tip], 0.9);
    });
  });
}

/** Everything else downtown: quieter blocks that give the landmarks a street to stand in. */
function fillers({ at, box }, random) {
  // [x, z, width, depth, height, haze]
  const blocks = [
    [-7.3, -1, 1.5, 1.2, 2.3, 0.3],
    [-6.3, -4.5, 1.2, 1.2, 4.1, 0.5],
    [-5.9, 3, 1.1, 0.9, 1.5, 0.05],
    [-3.55, 3.2, 1.2, 1, 2.1, 0],
    [-2.05, -5, 1.5, 1.3, 5.2, 0.55],
    [-1, 2.9, 1.3, 1, 2.75, 0],
    [-1.05, -2.6, 1.1, 1.1, 6.15, 0.35],
    [1.7, -4.6, 1.35, 1.2, 6.5, 0.5],
    [1.55, 3.4, 1.15, 1, 1.9, 0],
    [3.4, 3.8, 1.3, 0.9, 1.55, 0],
    [4.15, -3.2, 1.3, 1.2, 4.7, 0.4],
    [4.5, 0.9, 1.1, 1, 3.1, 0.15],
    [5.5, -2, 1.4, 1, 2.5, 0.3],
    [6.7, -4, 1.3, 1.1, 3.3, 0.5],
    [7.6, -1, 1.5, 1.1, 1.6, 0.35],
  ];
  for (const [x, z, w, d, h, haze] of blocks) {
    at(x, z, 0.46, () => {
      box(w, d, 0, h, { weight: 0.5 - haze * 0.3, windows: 0.3 + random() * 0.15, haze });
      if (h > 4) box(w * 0.5, d * 0.5, h, h + 0.28, { weight: 0.35, windows: 0, haze, base: 0 });
    });
  }
  // A long low skirt of warehouses and trees' worth of detail, out past both edges.
  for (let i = 0; i < 46; i++) {
    const t = i / 45;
    const x = -24 + t * 48 + (random() - 0.5) * 0.7;
    const far = Math.min(1, Math.abs(x) / 16);
    at(x, -2.5 + random() * 6, 0.46, () => {
      const h = 0.25 + random() * (1.15 - far * 0.7);
      box(0.6 + random() * 1, 0.6 + random() * 0.6, 0, h, {
        weight: 0.22,
        windows: 0.3,
        haze: 0.2 + far * 0.5,
      });
    });
  }
}

/** Unit icosphere as points, unique edges and triangles. */
function geodesic(levels) {
  const t = (1 + Math.sqrt(5)) / 2;
  const points = [
    [-1, t, 0],
    [1, t, 0],
    [-1, -t, 0],
    [1, -t, 0],
    [0, -1, t],
    [0, 1, t],
    [0, -1, -t],
    [0, 1, -t],
    [t, 0, -1],
    [t, 0, 1],
    [-t, 0, -1],
    [-t, 0, 1],
  ].map(unit);
  let faces = [
    [0, 11, 5],
    [0, 5, 1],
    [0, 1, 7],
    [0, 7, 10],
    [0, 10, 11],
    [1, 5, 9],
    [5, 11, 4],
    [11, 10, 2],
    [10, 7, 6],
    [7, 1, 8],
    [3, 9, 4],
    [3, 4, 2],
    [3, 2, 6],
    [3, 6, 8],
    [3, 8, 9],
    [4, 9, 5],
    [2, 4, 11],
    [6, 2, 10],
    [8, 6, 7],
    [9, 8, 1],
  ];
  const edges = new Map();
  const key = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  for (let level = 0; level < levels; level++) {
    const middles = new Map();
    const middle = (a, b) => {
      const k = key(a, b);
      if (!middles.has(k)) {
        points.push(unit(lerp3(points[a], points[b], 0.5)));
        middles.set(k, points.length - 1);
      }
      return middles.get(k);
    };
    faces = faces.flatMap(([a, b, c]) => {
      const ab = middle(a, b);
      const bc = middle(b, c);
      const ca = middle(c, a);
      return [
        [a, ab, ca],
        [b, bc, ab],
        [c, ca, bc],
        [ab, bc, ca],
      ];
    });
  }
  for (const [a, b, c] of faces) {
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      edges.set(key(p, q), [p, q]);
    }
  }
  return { points, faces, edges: [...edges.values()] };
}

/** Where the ball of Reunion Tower hangs; the particles circle it. */
export const BALL = { x: 4.7, y: 5.35, z: 7, radius: 0.74 };

/** Reunion Tower: four slim shafts carrying the geodesic ball. Returns the ball's lights. */
function reunion({ at, prism, edge, wall, center }) {
  const { x, z } = BALL;
  const lights = [];
  at(x, z, 0.3, () => {
    const ring = (cx, cz, r, n = 6) =>
      Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2;
        return [cx + Math.cos(a) * r, cz + Math.sin(a) * r];
      });
    const shaft = { windows: 0, weight: 0.75, base: 0 };
    prism(ring(0, 0, 0.12), 0, BALL.y, shaft);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.5;
      prism(ring(Math.cos(a) * 0.34, Math.sin(a) * 0.34, 0.055, 4), 0, BALL.y - 0.45, shaft);
      for (const y of [1.3, 2.6, 3.9]) {
        edge([0, y, 0], [Math.cos(a) * 0.34, y, Math.sin(a) * 0.34], 0.6);
      }
    }
    const coarse = geodesic(1);
    center([0, BALL.y, 0]);
    const on = ([px, py, pz], r = BALL.radius) => [px * r, BALL.y + py * r, pz * r];
    for (const face of coarse.faces) {
      wall(
        face.map((i) => on(coarse.points[i], BALL.radius * 0.96)),
        { windows: 0 }
      );
    }
    const mesh = geodesic(2);
    for (const [a, b] of mesh.edges) edge(on(mesh.points[a]), on(mesh.points[b]), 0.6);
  });
  for (const p of geodesic(2).points) {
    lights.push([
      x + p[0] * BALL.radius * 1.02,
      BALL.y + p[1] * BALL.radius * 1.02,
      z + p[2] * BALL.radius * 1.02,
    ]);
  }
  return lights;
}

// --- Bridge ------------------------------------------------------------------------------

const ARCH = { x: -4.95, z: 11.5, height: 4.7, half: 1.4 };
const ROAD = unit([0.52, 0, -0.854]);
const ACROSS = [ROAD[2] * -1, 0, ROAD[0]];
const DECK = { y: 0.62, near: -15, far: 11.5 };

const onRoad = (along, across, y) => [
  ARCH.x + ROAD[0] * along + ACROSS[0] * across,
  y,
  ARCH.z + ROAD[2] * along + ACROSS[2] * across,
];

/** The deck's start and direction, for the shader that drives the car lights along it. */
export const ROAD_RUN = {
  start: onRoad(DECK.near, 0, DECK.y),
  span: onRoad(DECK.far, 0, DECK.y).map((v, i) => v - onRoad(DECK.near, 0, DECK.y)[i]),
};

/** Margaret Hunt Hill Bridge: one tall hoop across the road, its cables fanning to the median. */
function bridge({ line, wall, center, edge }) {
  const hoop = (t, grow = 0) => {
    // A parabola-like hoop: steep legs, rounded crown.
    const a = Math.PI * t;
    return onRoad(0, -Math.cos(a) * (ARCH.half + grow), Math.sin(a) ** 0.72 * (ARCH.height + grow));
  };
  const arch = Array.from({ length: 49 }, (_, i) => hoop(i / 48));
  const outer = Array.from({ length: 49 }, (_, i) => hoop(i / 48, 0.11));
  line(arch, 2);
  line(outer, 2);

  const cables = [];
  const count = 30;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const top = hoop(0.13 + t * 0.74);
    const foot = onRoad((t - 0.5) * 2 * 7.2, 0, DECK.y + 0.06);
    cables.push([top, foot]);
    edge(top, foot, 0.55);
  }

  const half = 0.42;
  center(onRoad(0, 0, 0));
  const top = DECK.y;
  const under = DECK.y - 0.17;
  const near = DECK.near;
  const far = DECK.far;
  for (const side of [-half, half]) {
    wall(
      [
        onRoad(near, side, under),
        onRoad(far, side, under),
        onRoad(far, side, top),
        onRoad(near, side, top),
      ],
      { windows: 0 }
    );
    line([onRoad(near, side, top), onRoad(far, side, top)], 1.1);
    line([onRoad(near, side, under), onRoad(far, side, under)], 0.5);
  }
  wall(
    [
      onRoad(near, -half, top),
      onRoad(far, -half, top),
      onRoad(far, half, top),
      onRoad(near, half, top),
    ],
    { windows: 0 }
  );
  for (let s = near + 1.5; s < far; s += 2.6) {
    for (const side of [-0.28, 0.28]) edge(onRoad(s, side, under), onRoad(s, side, 0), 0.6);
  }
  return { arch, cables };
}

export function buildCity() {
  const model = createModel();
  const random = createRandom(7);
  bankOfAmerica(model);
  renaissance(model);
  comerica(model);
  fountainPlace(model);
  trammellCrow(model);
  fillers(model, random);
  const ball = reunion(model);
  const span = bridge(model);
  return { ...model.finish(), ball, arch: span.arch, cables: span.cables };
}
