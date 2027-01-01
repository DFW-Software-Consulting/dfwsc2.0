// Pure maths behind the Home story: where the page is between shapes, and when to give up
// quality. No DOM and no three.js, so it can be tested on its own.

// A change of shape takes this much scrolling (share of the viewport height), centred on
// the moment the boundary between two sections passes this far down the screen.
const WIDE = { travel: 0.62, focus: 0.62 };
// Stacked pages give a shape less room, so it changes later and quicker.
const STACKED = { travel: 0.44, focus: 0.5 };

/**
 * Turns measured sections (`{ stop, top, bottom }` in document pixels) into the scroll
 * ranges over which the story moves from one stop to the next. Between ranges it rests.
 */
export function storyRamps(sections, viewport, maxScroll, stacked = false) {
  const { travel, focus } = stacked ? STACKED : WIDE;
  const sorted = [...sections].sort((a, b) => a.top - b.top);
  const list = [];
  // Worked out from the bottom of the page up: on a short page the last shape must still be
  // reached, so each change has to be over before the next one starts.
  let ceiling = maxScroll;
  for (let i = sorted.length - 1; i > 0; i--) {
    const a = sorted[i - 1];
    const b = sorted[i];
    const middle = (a.bottom + b.top) / 2 - focus * viewport;
    const shortest = Math.min(a.bottom - a.top, b.bottom - b.top);
    const half = Math.min((travel / 2) * viewport, shortest * 0.4);
    const end = Math.max(0, Math.min(middle + half, ceiling));
    const start = Math.max(0, Math.min(middle, end) - half);
    list.unshift({ from: a.stop, to: b.stop, start, end });
    ceiling = start;
  }
  return { first: sorted[0]?.stop ?? 0, list };
}

/** The story value (0..4) at a scroll position: whole numbers are shapes at rest. */
export function storyAt(scroll, { first, list }) {
  let value = first;
  for (const { from, to, start, end } of list) {
    if (scroll <= start) break;
    value = scroll >= end ? to : from + ((to - from) * (scroll - start)) / (end - start);
  }
  return value;
}

// The average frame time each level puts up with before dropping to the next: 24 ms costs
// sharpness, 40 ms half the points, and only under about 18 fps does the scene freeze. So a
// browser that caps frames at 30 fps (low power modes) loses one step and no more.
const SLOW_FRAME_MS = [24, 40, 55];
// A single frame longer than this is a gap (a stall, a tab switch), not the frame rate.
const GAP_MS = 250;
const WINDOW_MS = 2000;
/** 0 full quality, 1 one pixel per CSS pixel, 2 half the points, 3 moves on scroll only. */
export const LAST_LEVEL = 3;

export const createWatchdog = () => ({ level: 0, ms: 0, frames: 0, gap: false });

/**
 * Counts one frame. After two seconds that average too slow for the current level, the level
 * drops by one; it never rises again, so the picture cannot flicker between qualities. A long
 * frame on its own is ignored; several in a row count, as GAP_MS each. Updates `state` in
 * place because it runs every frame.
 */
export function stepWatchdog(state, frameMs) {
  const long = frameMs > GAP_MS;
  const alone = long && !state.gap;
  state.gap = long;
  if (alone) return state;
  state.ms += Math.min(frameMs, GAP_MS);
  state.frames += 1;
  if (state.ms < WINDOW_MS) return state;
  // There is no entry for the last level, so nothing is slower than it.
  if (state.ms / state.frames > SLOW_FRAME_MS[state.level]) state.level += 1;
  state.ms = 0;
  state.frames = 0;
  return state;
}
