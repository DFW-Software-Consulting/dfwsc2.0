// The motion of one turning page of the workspace pad, as Web Animations keyframes.
// A page is a chain of horizontal strips, each hinged on the one above, so it can bend.
// No DOM here: PadPages.jsx applies the frames.

export const STRIPS = 6;
export const TURN_MS = 720;
export const STAGGER_MS = 120;
const SAMPLES = 30;

// Degrees from lying flat (0), over the wire (180) to pointing straight back (270), where the
// pad hides it. Depth does the hiding: the page never fades.
const SWEEP = 270;
const LEAD = 0.26; // how far the free edge runs ahead of the wire: this is the bend

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => x * x * (3 - 2 * x);
const radians = (degrees) => (degrees * Math.PI) / 180;
// A quick lift and a soft landing.
const ease = (t) => 0.7 * smooth(t) + 0.3 * (1 - (1 - t) ** 2);

/** Angle of a strip against the pad: 0 lying flat, 90 pointing at the reader. */
function stripAngle(strip, p) {
  const behind = LEAD * (1 - strip / (STRIPS - 1));
  return SWEEP * smooth(clamp01(p * (1 + LEAD) - behind));
}

/** The angle right at a fold, half way between the strips it joins. */
const foldAngle = (fold, p) =>
  (stripAngle(Math.max(0, fold - 1), p) + stripAngle(Math.min(STRIPS - 1, fold), p)) / 2;

const frames = (direction, frame) =>
  Array.from({ length: SAMPLES + 1 }, (_, i) => {
    const t = ease(i / SAMPLES);
    return frame(direction === "back" ? 1 - t : t);
  });

const lit = (angle) => smooth(clamp01(angle / 90));

/** `{ strip, front, back }`: keyframes for strip `i`. */
export const stripFrames = (i, direction) => ({
  // Strips are nested, so each one only adds the bend at its own fold.
  strip: frames(direction, (p) => ({
    transform: `rotateX(${(stripAngle(i, p) - (i ? stripAngle(i - 1, p) : 0)).toFixed(2)}deg)`,
  })),
  // The printed side turns away from the light as it rises; the back turns towards it.
  // Each strip blends from the shade at its upper fold to the one at its lower fold.
  front: [i, i + 1].map((fold) =>
    frames(direction, (p) => ({ opacity: 0.34 * lit(foldAngle(fold, p)) }))
  ),
  back: [i, i + 1].map((fold) =>
    frames(direction, (p) => ({ opacity: 0.32 * (1 - lit(foldAngle(fold, p) - 70)) }))
  ),
});

/** The shadow a page throws on the one beneath, drawn in towards the wire as it lifts. */
export const castFrames = (direction) =>
  frames(direction, (p) => {
    const angle = stripAngle(STRIPS - 1, p);
    const reach = Math.max(0.12, Math.cos(radians(Math.min(90, angle * 0.6))));
    return {
      transform: `scaleY(${reach.toFixed(3)})`,
      opacity: smooth(clamp01(angle / 40)) * (1 - smooth(clamp01((angle - 70) / 110))),
    };
  });
