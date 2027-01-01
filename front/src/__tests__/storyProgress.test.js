import { describe, expect, it } from "vitest";
import { createWatchdog, stepWatchdog, storyAt, storyRamps } from "../components/story/progress.js";

const VIEWPORT = 900;
// Five sections of 1000 px, like Home: section n covers 1000n .. 1000(n + 1).
const sections = (indexes = [0, 1, 2, 3, 4], size = 1000) =>
  indexes.map((stop, i) => ({ stop, top: i * size, bottom: (i + 1) * size }));
const ramps = (stops = sections(), maxScroll = 4400) => storyRamps(stops, VIEWPORT, maxScroll);

describe("storyAt", () => {
  it("starts at the first stop and ends at the last", () => {
    expect(storyAt(0, ramps())).toBe(0);
    expect(storyAt(4400, ramps())).toBe(4);
  });

  it("holds a whole value while a section fills the middle of the screen", () => {
    for (let stop = 0; stop < 5; stop++) {
      const centered = stop * 1000 + 500 - VIEWPORT / 2;
      for (const nudge of [-80, 0, 80]) {
        expect(storyAt(Math.max(0, centered + nudge), ramps())).toBe(stop);
      }
    }
  });

  it("is half way when a boundary is a little below mid-screen, so shapes arrive early", () => {
    expect(storyAt(2000 - VIEWPORT * 0.62, ramps())).toBeCloseTo(1.5, 5);
  });

  it("changes later and quicker on stacked pages, so a shape is whole while it is on screen", () => {
    const stacked = storyRamps(sections(), VIEWPORT, 4400, true);
    // The next section has come a quarter of the way up: the current shape is still intact.
    expect(storyAt(2000 - VIEWPORT * 0.75, stacked)).toBe(1);
    expect(storyAt(2000 - VIEWPORT * 0.25, stacked)).toBe(2);
  });

  it("holds the skyline for the whole pinned hero and only lets go after its release", () => {
    // The hero is pinned until its bottom edge meets the bottom of the screen.
    const hero = { stop: 0, top: 0, bottom: 1950 };
    const release = hero.bottom - VIEWPORT;
    // Home as measured at 1440x900: the hero is long, the sections after it are short.
    const rest = [
      { stop: 1, top: 2020, bottom: 2900 },
      { stop: 2, top: 2900, bottom: 3700 },
      { stop: 3, top: 3700, bottom: 4580 },
      { stop: 4, top: 4580, bottom: 5400 },
    ];
    const pinned = ramps([hero, ...rest], 5090);
    expect(storyAt(release, pinned)).toBe(0);
    expect(storyAt(release + VIEWPORT, pinned)).toBe(1);
  });

  it("never goes backwards on the way down and stays in range", () => {
    let last = 0;
    for (let y = -200; y <= 5000; y += 7) {
      const value = storyAt(y, ramps());
      expect(value).toBeGreaterThanOrEqual(last);
      expect(value).toBeLessThanOrEqual(4);
      last = value;
    }
  });

  it("still rests at 0 on top and reaches the last stop on a short page", () => {
    const short = ramps(sections([0, 1, 2, 3, 4], 220), 420);
    expect(storyAt(0, short)).toBe(0);
    expect(storyAt(420, short)).toBe(4);
  });

  it("holds the first stop when the page cannot scroll", () => {
    expect(storyAt(0, ramps(sections([0, 1], 200), 0))).toBe(0);
  });

  it("travels across missing sections and sorts out-of-order ones", () => {
    const partial = ramps(sections([0, 2, 4]).reverse(), 2100);
    expect(storyAt(0, partial)).toBe(0);
    expect(storyAt(1500 - VIEWPORT / 2, partial)).toBe(2);
    expect(storyAt(2100, partial)).toBe(4);
  });

  it("returns the only stop, or 0 with no sections at all", () => {
    expect(storyAt(300, ramps(sections([2])))).toBe(2);
    expect(storyAt(300, ramps([]))).toBe(0);
  });
});

describe("stepWatchdog", () => {
  const run = (state, frameMs, totalMs) => {
    const levels = [];
    for (let t = 0; t < totalMs; t += frameMs) {
      stepWatchdog(state, frameMs);
      levels.push(state.level);
    }
    return levels;
  };

  it("leaves a smooth scene at full quality", () => {
    const state = createWatchdog();
    run(state, 16.7, 20000);
    expect(state.level).toBe(0);
  });

  it("steps down one level at a time and stops at the last", () => {
    const state = createWatchdog();
    const levels = run(state, 70, 20000);
    expect([...new Set(levels)]).toEqual([0, 1, 2, 3]);
  });

  it("needs a sustained slowdown, not one long frame", () => {
    const state = createWatchdog();
    run(state, 8, 1000);
    stepWatchdog(state, 300);
    run(state, 8, 4000);
    expect(state.level).toBe(0);
  });

  it("treats a steady 30fps cap as one step of detail, never a freeze", () => {
    const state = createWatchdog();
    const levels = run(state, 33.4, 120000);
    expect([...new Set(levels)]).toEqual([0, 1]);
  });

  it("ignores one long gap, such as a tab switch or a stall", () => {
    for (const cadence of [16.7, 33.4]) {
      const state = createWatchdog();
      run(state, cadence, 10000);
      const before = state.level;
      stepWatchdog(state, 3000);
      run(state, cadence, 10000);
      expect(state.level).toBe(before);
    }
  });

  it("still freezes a device that only manages a few frames a second", () => {
    const state = createWatchdog();
    run(state, 400, 20000);
    expect(state.level).toBe(3);
  });

  it("never goes back up once the frames are fast again", () => {
    const state = createWatchdog();
    run(state, 40, 2400);
    expect(state.level).toBe(1);
    run(state, 8, 60000);
    expect(state.level).toBe(1);
  });
});
