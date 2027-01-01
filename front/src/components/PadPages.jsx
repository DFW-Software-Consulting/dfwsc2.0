import { useEffect, useLayoutEffect, useRef } from "react";
import { castFrames, STAGGER_MS, STRIPS, stripFrames, TURN_MS } from "./padTurn.js";
import "./PadPages.css";

// The turning pages of WorkspacePad.jsx: pictures of pages, never the real one, so the whole
// layer is inert and hidden from assistive tech. Motion: padTurn.js.

/** A page cut into nested strips, each showing its own slice of the front and the back. */
function Strip({ at = 0, page }) {
  return (
    <div className="pad-strip" data-strip={at} style={{ "--strip": at, "--strips": STRIPS }}>
      <div className="pad-face pad-back">
        <div className="pad-slice studio-window" />
        <div className="pad-shade" />
        <div className="pad-shade pad-shade-low" />
      </div>
      <div className="pad-face pad-front">
        <div className="pad-slice">{page}</div>
        <div className="pad-shade" />
        <div className="pad-shade pad-shade-low" />
      </div>
      {at < STRIPS - 1 ? <Strip at={at + 1} page={page} /> : null}
    </div>
  );
}

/** The pages between two tabs, turning one after the other. Calls `onDone` when the last one lies flat. */
export default function PadPages({ from, to, renderPage, onDone }) {
  const ref = useRef(null);
  const direction = to > from ? "forward" : "back";
  const count = Math.abs(to - from);
  // In the order they turn: 0, 1, 2 on the way to 3, and 2, 1, 0 on the way back.
  const pages = Array.from({ length: count }, (_, k) =>
    direction === "forward" ? from + k : from - 1 - k
  );

  // A timer, not an animation event, so a page can never be left standing.
  useEffect(() => {
    const timer = setTimeout(onDone, TURN_MS + (count - 1) * STAGGER_MS);
    return () => clearTimeout(timer);
  }, [count, onDone]);

  useLayoutEffect(() => {
    const layer = ref.current;
    const running = [];
    layer.querySelectorAll("[data-pad-leaf]").forEach((leaf, k) => {
      const timing = { duration: TURN_MS, delay: k * STAGGER_MS, fill: "both" };
      const play = (element, frames) => running.push(element.animate(frames, timing));
      play(leaf.querySelector(".pad-cast"), castFrames(direction));
      for (const strip of leaf.querySelectorAll(".pad-strip")) {
        const frames = stripFrames(Number(strip.dataset.strip), direction);
        play(strip, frames.strip);
        for (const side of ["front", "back"]) {
          const face = strip.querySelector(`:scope > .pad-${side}`);
          face.querySelectorAll(".pad-shade").forEach((shade, n) => {
            play(shade, frames[side][n]);
          });
        }
      }
    });
    // The pulsing step on a copy must be where it is on the real page.
    const steps = (root) => [...root.querySelectorAll(".studio-flow span")];
    const clock = steps(layer.parentElement)[0]?.getAnimations?.()[0]?.startTime;
    if (clock != null) {
      for (const step of steps(layer)) {
        for (const pulse of step.getAnimations()) pulse.startTime = clock;
      }
    }
    return () => {
      for (const animation of running) animation.cancel();
    };
  }, [direction]);

  return (
    <div className="pad-turn" ref={ref} aria-hidden="true" inert="">
      {direction === "back" ? renderPage(from) : null}
      {pages.map((index, k) => (
        <div
          key={index}
          className="pad-leaf"
          data-pad-leaf={direction}
          style={{ "--lift": direction === "forward" ? count - k : k + 1 }}
        >
          <div className="pad-cast" />
          <Strip page={renderPage(index)} />
        </div>
      ))}
    </div>
  );
}
