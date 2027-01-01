import { describe, expect, it } from "vitest";
import { buildCity } from "../components/story/city.js";
import { buildShapes, logoShape } from "../components/story/shapes.js";

const COUNT = 3000;
const KINDS = 8;

// Rough half-extents each shape must stay inside; the page layout is composed around them.
const BOUNDS = [
  { x: 26, y: 12, z: 30 }, // skyline, bridge and water
  { x: 2.1, y: 0.8, z: 0.8 }, // four modules
  { x: 2, y: 0.8, z: 0.8 }, // three rings
  { x: 1.6, y: 1.6, z: 1.6 }, // globe
  { x: 1.2, y: 1.2, z: 0.4 }, // logo mark
];

function expectShape(shape, bounds) {
  expect(shape).toHaveLength(COUNT * 4);
  for (let i = 0; i < COUNT; i++) {
    const [x, y, z, style] = shape.subarray(i * 4, i * 4 + 4);
    expect(Number.isFinite(x + y + z + style)).toBe(true);
    expect(Math.abs(x)).toBeLessThanOrEqual(bounds.x);
    expect(Math.abs(y)).toBeLessThanOrEqual(bounds.y);
    expect(Math.abs(z)).toBeLessThanOrEqual(bounds.z);
    expect(style).toBeGreaterThanOrEqual(0);
    expect(style).toBeLessThan(KINDS);
  }
}

describe("buildShapes", () => {
  const shapes = buildShapes(COUNT, buildCity());

  it("gives every stop a full, finite, in-bounds set of points", () => {
    expect(shapes).toHaveLength(5);
    shapes.forEach((shape, i) => {
      expectShape(shape, BOUNDS[Math.min(i, 3)]); // the logo starts as a copy of the globe
    });
  });

  it("is the same on every load", () => {
    expect(buildShapes(COUNT, buildCity())[2]).toEqual(shapes[2]);
  });

  it("keeps each shape whole when only the first half of the points is drawn", () => {
    for (const shape of shapes) {
      const mean = (from, to) => {
        let sum = 0;
        for (let i = from; i < to; i++) sum += shape[i * 4];
        return sum / (to - from);
      };
      expect(Math.abs(mean(0, COUNT / 2) - mean(COUNT / 2, COUNT))).toBeLessThan(0.9);
    }
  });
});

describe("buildCity", () => {
  it("returns finite faces and edges for the solid and line layers", () => {
    const { faces, edges } = buildCity();
    expect(faces.position.length % 9).toBe(0);
    expect(edges.position.length % 6).toBe(0);
    expect(faces.uv).toHaveLength((faces.position.length / 3) * 2);
    expect(faces.info).toHaveLength((faces.position.length / 3) * 4);
    expect(edges.weight).toHaveLength(edges.position.length / 3);
    for (const array of [faces.position, faces.uv, faces.info, edges.position, edges.weight]) {
      expect(array.length).toBeGreaterThan(0);
      expect(array.every(Number.isFinite)).toBe(true);
    }
  });
});

describe("logoShape", () => {
  // 4x2 image: left half opaque blue, right half opaque sand, one transparent pixel.
  const pixel = (r, g, b, a) => [r, g, b, a];
  const blue = pixel(44, 109, 175, 255);
  const sand = pixel(201, 189, 147, 255);
  const image = {
    width: 4,
    height: 2,
    data: Uint8ClampedArray.from(
      [...[blue, blue, sand, pixel(0, 0, 0, 0)], ...[blue, blue, sand, sand]].flat()
    ),
  };

  it("samples only opaque pixels and keeps blue and sand apart", () => {
    const shape = logoShape(COUNT, image);
    expectShape(shape, BOUNDS[4]);
    for (let i = 0; i < COUNT; i++) {
      const [x, y, , style] = shape.subarray(i * 4, i * 4 + 4);
      const kind = Math.floor(style);
      if (x < -0.05) expect(kind).not.toBe(2);
      if (x > 0.05) expect(kind).toBe(2);
      expect(x > 0.51 && y > 0.01).toBe(false); // the transparent corner
    }
  });

  it("returns null when the image has nothing to sample", () => {
    expect(logoShape(COUNT, { width: 2, height: 1, data: new Uint8ClampedArray(8) })).toBeNull();
  });
});
