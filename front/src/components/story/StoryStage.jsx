import { importDecoration } from "../../utils/preloadRecovery.js";
import { useLazyScene } from "../useLazyScene.js";
import StorySkyline from "./StorySkyline.jsx";

// The backdrop of the whole Home page. The static skyline always renders, also in the
// prerendered HTML; the three.js world (StoryScene) loads on top of it when it can, on
// phones too. Both sit behind the content and are purely decorative.
//
// Lives in the hero, so the still skyline scrolls with it. (Up to 1000px wide it is drawn in
// the hero's city slot instead, by StillCity.) Never put it inside a Reveal or
// any transformed element: the canvas is fixed to the screen and that would break it.

const loadStory = () =>
  importDecoration(() => import("./StoryScene.jsx")).then((mod) => mod.default);

export default function StoryStage() {
  const { Scene, drop, settled } = useLazyScene({ load: loadStory, respectSaveData: true });
  return (
    <div
      className="story-stage"
      aria-hidden="true"
      data-scene={Scene ? "3d" : "static"}
      data-fallback={settled && !Scene ? "true" : undefined}
    >
      <StorySkyline />
      {Scene ? <Scene onUnsupported={drop} /> : null}
    </div>
  );
}
