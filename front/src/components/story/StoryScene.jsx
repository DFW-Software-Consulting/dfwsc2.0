import { useEffect, useRef } from "react";
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  GLSL3,
  LineSegments,
  Matrix4,
  Mesh,
  Points,
  RawShaderMaterial,
  Vector2,
  Vector3,
  Vector4,
} from "three";
import { mountStage } from "../sceneStage.js";
import { buildCity, createRandom, ROAD_RUN } from "./city.js";
import { createWatchdog, LAST_LEVEL, stepWatchdog, storyAt, storyRamps } from "./progress.js";
import {
  edgeFragment,
  edgeVertex,
  pointFragment,
  pointVertex,
  skyFragment,
  skyVertex,
  wallFragment,
  wallVertex,
} from "./shaders.js";
import { buildShapes, logoShape } from "./shapes.js";

// The world behind Home: one set of particles that rebuilds itself into a new shape for
// each section. Only ever loaded through the dynamic import in StoryStage.
//
// The canvas is fixed to the viewport; each shape is pinned to the space its section
// reserves for it (`data-story-slot`), so it travels with the page. Everything that moves
// does so in the vertex shader: a frame only updates uniforms.

const FOV = 30;
const DEPTH = 10; // view-space distance of every shape's middle
const INTRO_SECONDS = 2.3;
const FOLLOW = 5.5; // how fast the story catches up with the scroll, per second
const NOWHERE = 1e6;
const LAG = 0.8; // once released, the city leaves a little slower than the page
const SETTLED = 0.0005;

const LOOKS = [
  { level: 1, size: 2.3 }, // skyline
  { level: 1, size: 2.1 }, // modules
  { level: 0.95, size: 2.4 }, // steps
  { level: 0.9, size: 3 }, // globe
  { level: 0.8, size: 2.3 }, // logo
];

function pointCount(width) {
  if (width >= 1024) return 45000;
  return width >= 700 ? 25000 : 14000;
}

// Development only: lets the screenshot driver freeze time and hold full quality. Compiled
// out of the production build.
const hold = () => (import.meta.env.DEV ? window.__storyHold : undefined);

const ease = (from, to, rate, dt) => from + (to - from) * (1 - Math.exp(-rate * dt));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Reads the logo's pixels; resolves to null if it cannot be loaded. */
function readLogo() {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const width = 350;
      const height = 270;
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(image, 0, 0, width, height);
      resolve(ctx.getImageData(0, 0, width, height));
    };
    image.onerror = () => resolve(null);
    image.src = "/dfwsc-mark.svg";
  });
}

/**
 * Writes the matrix that puts a shape on the page: its origin at (x, y) CSS pixels, drawn
 * at `scale` pixels per unit, seen from `distance` units away by an eye at (eyeX, eyeY).
 * The eye always looks straight ahead and the picture is shifted instead (a shift lens), so
 * uprights stay upright wherever on the screen the shape is.
 */
function placeShape(matrix, view, at) {
  const { x, y, scale, distance, eyeX = 0, eyeY = 0, yaw = 0, pitch = 0 } = at;
  const k = DEPTH / distance;
  const a = (scale * distance * k) / view.focal;
  const ox = ((x - view.width / 2) * k) / view.focal;
  const oy = ((view.height / 2 - y) * k) / view.focal;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  // Rows of the turn (yaw, then pitch).
  const r20 = -sy * cp;
  const r21 = sp;
  const r22 = cy * cp;
  matrix.set(
    a * cy - ox * r20,
    -ox * r21,
    a * sy - ox * r22,
    ox * distance - a * eyeX,
    a * sy * sp - oy * r20,
    a * cp - oy * r21,
    -a * cy * sp - oy * r22,
    oy * distance - a * eyeY,
    k * r20,
    k * r21,
    k * r22,
    -DEPTH,
    0,
    0,
    0,
    1
  );
}

/** An element's place in the document, without the transforms scroll effects put on it. */
function box(el) {
  let top = 0;
  let left = 0;
  for (let at = el; at; at = at.offsetParent) {
    top += at.offsetTop;
    left += at.offsetLeft;
  }
  return { top, bottom: top + el.offsetHeight, left, width: el.offsetWidth };
}

/** The sections and the space reserved for each shape. */
function measure(root) {
  const sections = [...root.querySelectorAll("[data-story-stop]")].map((el) => ({
    stop: Number(el.dataset.storyStop),
    ...box(el),
  }));
  const slots = [];
  for (const el of root.querySelectorAll("[data-story-slot]")) {
    const slot = box(el);
    if (slot.width > 0 && slot.bottom > slot.top) slots[Number(el.dataset.storySlot)] = slot;
  }
  const navy = root.querySelector(".studio-inverse");
  // The hero lets go once its bottom edge meets the bottom of the screen.
  const hero = sections.find((section) => section.stop === 0);
  const release = Math.max(0, (hero?.bottom ?? 0) - window.innerHeight);
  return { sections, slots, navyTop: navy ? box(navy).top : NOWHERE, release };
}

function buildStory({ scene, renderer, invalidate }, root) {
  const city = buildCity();
  const count = pointCount(window.innerWidth);
  const shapes = buildShapes(count, city);
  const places = [new Matrix4(), new Matrix4()];

  const shared = {
    uTime: { value: 0 },
    uLight: { value: 0 },
    uBuild: { value: 0 },
    uLeave: { value: 0 },
    uDpr: { value: 1 },
    uPlace: { value: places[0] },
  };
  const disposables = [];
  const keep = (item) => {
    disposables.push(item);
    return item;
  };
  const material = (vertexShader, fragmentShader, uniforms, options) =>
    keep(
      new RawShaderMaterial({
        glslVersion: GLSL3,
        vertexShader,
        fragmentShader,
        uniforms: { ...shared, ...uniforms },
        transparent: true,
        premultipliedAlpha: true,
        depthWrite: false,
        ...options,
      })
    );
  const add = (object, order) => {
    object.frustumCulled = false;
    object.renderOrder = order;
    object.matrixAutoUpdate = false;
    scene.add(object);
    return object;
  };
  const geometry = (attributes) => {
    const geo = keep(new BufferGeometry());
    for (const [name, [array, size]] of Object.entries(attributes)) {
      geo.setAttribute(name, new BufferAttribute(array, size));
    }
    return geo;
  };

  // Air and water, on one triangle that covers the screen.
  const sky = {
    uRes: { value: new Vector2(1, 1) },
    uHorizon: { value: 0 },
    uCity: { value: new Vector2(0, 1) },
    uShow: { value: 1 },
  };
  const skyMesh = add(
    new Mesh(
      geometry({ position: [new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3] }),
      material(skyVertex, skyFragment, sky, { depthTest: false })
    ),
    0
  );

  // Solid buildings and their lit outlines, each drawn twice: once mirrored in the water.
  const wallGeo = geometry({
    position: [city.faces.position, 3],
    uv: [city.faces.uv, 2],
    info: [city.faces.info, 4],
  });
  const edgeGeo = geometry({
    position: [city.edges.position, 3],
    weight: [city.edges.weight, 1],
  });
  const solid = {
    side: DoubleSide,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  };
  const cityLayers = [-1, 1].flatMap((side) => {
    const mirror = { uMirror: { value: side } };
    const order = side < 0 ? 1 : 4;
    return [
      add(new Mesh(wallGeo, material(wallVertex, wallFragment, mirror, solid)), order),
      add(new LineSegments(edgeGeo, material(edgeVertex, edgeFragment, mirror)), order + 1),
    ];
  });

  // The particles. Every shape is an attribute of the same points.
  const random = createRandom(99);
  const seeds = new Float32Array(count * 4).map(random);
  const pointGeo = geometry({
    position: [shapes[0], 4],
    stop1: [shapes[1], 4],
    stop2: [shapes[2], 4],
    stop3: [shapes[3], 4],
    stop4: [shapes[4], 4],
    seed: [seeds, 4],
  });
  const particles = {
    uPlaceA: { value: places[0] },
    uPlaceB: { value: places[1] },
    uA: { value: 0 },
    uB: { value: 1 },
    uMix: { value: 0 },
    uLevel: { value: new Vector2(1, 1) },
    uSizes: { value: new Vector2(2, 2) },
    uRoadStart: { value: new Vector3(...ROAD_RUN.start) },
    uRoadSpan: { value: new Vector3(...ROAD_RUN.span) },
    uView: { value: new Vector2(1, 1) },
    uNavyTop: { value: NOWHERE },
    uFloor: { value: NOWHERE },
    uPointer: { value: new Vector3(0, 0, 0) },
    uTap: { value: new Vector4(0, 0, 0, 0) },
  };
  const [pointMirror] = [-1, 1].map((side) =>
    add(
      new Points(
        pointGeo,
        material(pointVertex, pointFragment, { ...particles, uMirror: { value: side } })
      ),
      side < 0 ? 3 : 6
    )
  );
  cityLayers.push(pointMirror);

  let disposed = false;
  readLogo().then((image) => {
    const logo = image && !disposed && logoShape(count, image);
    if (!logo) return; // the globe copy stands in
    pointGeo.attributes.stop4.array.set(logo);
    pointGeo.attributes.stop4.needsUpdate = true;
    invalidate();
  });

  // --- Layout: measured on resize and when the page's own layout changes, never per frame
  const view = { width: 1, height: 1, focal: 1 };
  let page = { sections: [], slots: [], navyTop: NOWHERE, release: 0 };
  let ramps = storyRamps([], 1, 0);
  const remeasure = () => {
    page = measure(root);
    const limit = document.documentElement.scrollHeight - window.innerHeight;
    // Only the stacked layout keeps a place for the city in the page flow.
    const stacked = Boolean(page.slots[0]);
    ramps = storyRamps(page.sections, window.innerHeight, Math.max(0, limit), stacked);
    invalidate();
  };
  const layoutObserver = new ResizeObserver(remeasure);
  layoutObserver.observe(root);

  // --- Where each shape stands on the page
  const look = { x: 0, y: 0 };
  const where = { x: 0, y: 0, scale: 1, distance: 8, eyeX: 0, eyeY: 0, yaw: 0, pitch: 0 };
  const place = (stop, matrix, scroll) => {
    const { width, height } = view;
    const slot = page.slots[stop];
    const middle = slot ? (slot.top + slot.bottom) / 2 - scroll : height / 2;
    const tall = slot ? slot.bottom - slot.top : height * 0.4;
    const wide = slot ? slot.width : width * 0.8;
    const t = shared.uTime.value;
    // -1..1 as the slot passes up the screen, for a little turn that follows the scroll.
    const pass = clamp((middle - height / 2) / height, -1, 1);
    where.x = slot ? slot.left + slot.width / 2 : width / 2;
    where.y = middle;
    where.distance = 8;
    where.eyeX = 0;
    where.eyeY = 0;
    where.yaw = look.x * 0.06;
    where.pitch = look.y * 0.04;
    if (stop === 0) {
      where.distance = 40;
      where.yaw = 0;
      where.pitch = 0;
      where.eyeX = look.x * 0.55 + Math.sin(t * 0.09) * 0.35;
      // The city holds still while the hero is pinned, then leaves with the copy and the card.
      const away = Math.max(0, scroll - page.release);
      where.eyeY = 1.15 - look.y * 0.12 + (away / height) * 1.6;
      if (slot) {
        // Stacked layout: the city stands in its own space between the copy and the caption.
        where.scale = Math.min(width / 14.6, tall / 9.7);
        where.x = width * 0.52;
        // On a short screen it first scrolls up until its base is in view.
        const rest = slot.bottom - where.scale * 1.3;
        where.y = Math.min(rest, Math.max(rest - scroll, height - where.scale * 1.8)) - away * LAG;
      } else {
        where.scale = Math.min(height * 0.06, width * 0.0355);
        where.x = width * 0.745;
        where.y = height * 0.785 - away * LAG;
      }
    } else if (stop === 1) {
      where.scale = (wide / 4) * 0.97;
      where.y -= tall * 0.07;
      where.distance = 14;
      where.pitch += 0.5 + pass * 0.18;
      where.yaw += pass * 0.1;
    } else if (stop === 2) {
      where.scale = Math.min(wide / 3, tall * 1.5);
      where.y -= tall * 0.06;
      where.distance = 9;
      where.pitch += 0.1;
      where.yaw += 0.55 + pass * 0.25;
    } else if (stop === 3) {
      where.scale = Math.min(tall * 0.8, width * 0.46);
      where.distance = 4.2;
      where.y = (slot ? slot.bottom - scroll : height) + where.scale * 0.02;
      where.pitch += -0.02 + pass * 0.12;
      where.yaw += Math.sin(t * 0.08) * 0.14 - 0.1 - pass * 0.3;
    } else {
      where.scale = Math.min(wide * 0.46, tall * 0.62);
      where.distance = 6;
      where.yaw += Math.sin(t * 0.35) * 0.16;
      where.pitch += Math.sin(t * 0.27) * 0.05;
    }
    placeShape(matrix, view, where);
  };

  // --- Input
  let pointerLevel = 0;
  const onTap = (event) => {
    if (event.pointerType === "mouse") return;
    particles.uTap.value.set(
      (event.clientX / view.width) * 2 - 1,
      1 - (event.clientY / view.height) * 2,
      0,
      1
    );
    invalidate();
  };
  window.addEventListener("pointerdown", onTap, { passive: true });
  window.addEventListener("scroll", invalidate, { passive: true });

  // --- Quality
  const watchdog = createWatchdog();
  const applyLevel = (level) => {
    if (level === 1) {
      renderer.setPixelRatio(1);
      shared.uDpr.value = 1;
      sky.uRes.value.set(renderer.domElement.width, renderer.domElement.height);
    }
    if (level === 2) pointGeo.setDrawRange(0, count >> 1);
  };

  let story = null;
  let age = 0;
  const frame = (pointer, dt) => {
    const held = hold();
    const scroll = window.scrollY;
    const still = watchdog.level === LAST_LEVEL;
    age += dt;
    if (!held && age > 1 && dt > 0 && !still) {
      const before = watchdog.level;
      if (stepWatchdog(watchdog, dt * 1000).level !== before) applyLevel(watchdog.level);
    }

    const target = storyAt(scroll, ramps);
    if (story === null || still || held?.still) story = target;
    story = ease(story, target, FOLLOW, dt);
    if (Math.abs(story - target) < SETTLED) story = target;

    if (!still) shared.uTime.value += Math.min(dt, 0.1);
    shared.uBuild.value = still ? 1 : Math.min(1, age / INTRO_SECONDS);
    if (held?.still) {
      shared.uTime.value = held.time ?? 20;
      shared.uBuild.value = held.build ?? 1;
    }

    look.x = ease(look.x, still ? 0 : pointer.x, 2.5, dt);
    look.y = ease(look.y, still ? 0 : pointer.y, 2.5, dt);
    pointerLevel = ease(pointerLevel, pointer.mouse && !still ? 1 : 0, 3, dt);
    const at = particles.uPointer.value;
    at.x = ease(at.x, pointer.x, 12, dt);
    at.y = ease(at.y, -pointer.y, 12, dt);
    at.z = pointerLevel;
    const tap = particles.uTap.value;
    if (tap.w > 0) {
      tap.z += dt;
      if (tap.z > 1.6) tap.w = 0;
    }

    const from = Math.min(3, Math.floor(story));
    const mix = story - from;
    particles.uA.value = from;
    particles.uB.value = from + 1;
    particles.uMix.value = mix;
    particles.uLevel.value.set(LOOKS[from].level, LOOKS[from + 1].level);
    particles.uSizes.value.set(LOOKS[from].size, LOOKS[from + 1].size);
    particles.uNavyTop.value = page.navyTop - scroll;
    particles.uFloor.value = (page.slots[3]?.bottom ?? NOWHERE) - scroll;
    place(from, places[0], scroll);
    if (from === 0) {
      sky.uHorizon.value = where.y;
      sky.uCity.value.set(where.x, where.scale * 9);
    }
    place(from + 1, places[1], scroll);

    const inCity = from === 0;
    for (const layer of cityLayers) layer.visible = inCity && mix < 0.7;
    skyMesh.visible = inCity && mix < 1;
    shared.uLeave.value = mix;
    sky.uShow.value = (1 - mix) * (1 - mix);

    return still && tap.w === 0 ? false : undefined;
  };

  return {
    frame,
    applyTheme: ({ dark }) => {
      shared.uLight.value = dark ? 0 : 1;
    },
    fit: (_camera, _aspect, width, height) => {
      view.width = width;
      view.height = height;
      view.focal = height / 2 / Math.tan((FOV * Math.PI) / 360);
      shared.uDpr.value = renderer.getPixelRatio();
      particles.uView.value.set(width, height);
      sky.uRes.value.set(renderer.domElement.width, renderer.domElement.height);
      remeasure();
    },
    dispose: () => {
      disposed = true;
      layoutObserver.disconnect();
      window.removeEventListener("pointerdown", onTap);
      window.removeEventListener("scroll", invalidate);
      for (const item of disposables) item.dispose();
    },
  };
}

export default function StoryScene({ onUnsupported }) {
  const hostRef = useRef(null);

  useEffect(() => {
    const host = hostRef.current;
    const root = host?.closest("[data-story-root]");
    if (!root) return undefined;
    return mountStage(host, {
      fov: FOV,
      antialias: true,
      onUnsupported,
      setup: (stage) => buildStory(stage, root),
    });
  }, [onUnsupported]); // must be stable (useCallback), or the scene is rebuilt each render

  return <div ref={hostRef} className="studio-backdrop-scene" />;
}
