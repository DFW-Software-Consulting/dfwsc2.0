import { useLazyScene } from "./useLazyScene.js";

// Decorative hero background. The static fallback (blue glow + faint blueprint grid)
// always renders. The three.js scene is a separate lazy chunk that is only requested on
// wide screens, and under the conditions in useLazyScene.

const WIDE = "(min-width: 1024px)";

// Scene loader: a dynamic import, so the scene is its own lazy chunk.
export const loadTerrain = () => import("./TeamScene.jsx").then((mod) => mod.default);

/**
 * `progress`: optional MotionValue (0..1) of the hero scrolling out; the scene drifts with it.
 * `load`: resolves to the scene component.
 */
export default function HeroBackdrop({ progress, load }) {
  const { Scene, drop } = useLazyScene({ load, media: WIDE });
  return (
    <div className="studio-backdrop" aria-hidden="true" data-scene={Scene ? "3d" : "static"}>
      <div className="studio-backdrop-grid" />
      {Scene ? <Scene onUnsupported={drop} progress={progress} /> : null}
    </div>
  );
}
