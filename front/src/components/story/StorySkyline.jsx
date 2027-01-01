import { ARCH, CABLES, LINES, MASS, NEAR, SKYLINE_BALL, VIEW_BOX } from "./skylinePaths.js";

// The still version of the hero skyline: what the prerendered page shows, and all that
// visitors without the 3D scene ever see. Placed by Home.css on the same spot as the live
// city. The IDs are safe because a page holds one StoryStage.

const [, , WIDTH, HEIGHT] = VIEW_BOX.split(" ").map(Number);
const WATER = 150;

// A few lit windows per tile; the gaps keep the grid from looking stamped.
const WINDOWS =
  "M2 2h3v4h-3zM9 2h3v4h-3zM23 2h3v4h-3zM9 9h3v4h-3zM30 9h3v4h-3zM2 16h3v4h-3zM16 16h3v4h-3zM23 16h3v4h-3zM30 23h3v4h-3zM9 23h3v4h-3zM2 30h3v4h-3zM16 30h3v4h-3z";

const VIEW = `0 0 ${WIDTH} ${HEIGHT + WATER}`;

/** The same picture for the stacked layout, drawn inside the hero's city slot so it follows
    the copy. Reuses the drawing in StorySkyline rather than shipping it twice. */
export function StillCity() {
  return (
    <svg className="still-city" viewBox={VIEW} aria-hidden="true">
      <use href="#sky-scene" />
    </svg>
  );
}

export default function StorySkyline() {
  return (
    <div className="story-skyline">
      <svg viewBox={VIEW} aria-hidden="true">
        <defs>
          <pattern id="sky-windows" width="35" height="37" patternUnits="userSpaceOnUse">
            <path d={WINDOWS} />
          </pattern>
          <linearGradient id="sky-fade" x2="0" y2="1">
            <stop offset="0" stopColor="#fff" stopOpacity=".5" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
          <mask id="sky-water">
            <rect y={HEIGHT} width={WIDTH} height={WATER} fill="url(#sky-fade)" />
          </mask>
        </defs>
        <g id="sky-scene">
          <g id="sky-city">
            <path className="sky-far" d={MASS} />
            <path className="sky-near" d={NEAR} />
            <path fill="url(#sky-windows)" className="sky-windows" d={NEAR} />
            <path className="sky-thin" d={CABLES} />
            <path className="sky-line" d={LINES} />
            <path className="sky-arch" d={ARCH} />
            <circle className="sky-ball" {...SKYLINE_BALL} />
            {[0.96, 0.68, 0.36].map((ring) => (
              <circle
                key={ring}
                className="sky-lights"
                {...SKYLINE_BALL}
                r={SKYLINE_BALL.r * ring}
              />
            ))}
          </g>
          <g mask="url(#sky-water)">
            <use href="#sky-city" transform={`translate(0 ${HEIGHT * 2}) scale(1 -1)`} />
          </g>
        </g>
      </svg>
    </div>
  );
}
