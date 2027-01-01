# Frontend styles and motion

Rules and locations only. Detail and token tables: [docs/STYLES.md](../STYLES.md), hydration notes in [docs/FRONTEND.md](../FRONTEND.md).

## Styling
- Tailwind 4 through `@tailwindcss/vite`; no `tailwind.config.js`. Config lives in `front/src/index.css` (`@import "tailwindcss"`, `@theme` for the `brand-*` scale and fonts, `@theme inline` for semantic colors such as `bg-card`, `text-fg-muted`, `border-line`).
- Runtime theme values are CSS variables on `:root` and `.dark` in `index.css` (`--bg-main`, `--text-main`, `--accent`, `--cta-bg`, ...). Prefer the semantic utilities over raw grays so both themes work.
- Dark mode is a `.dark` class on `<html>` (`@custom-variant dark`), set by `contexts/ThemeContext.jsx` and, before first paint, `public/theme-init.js`. The two must stay in step.
- Marketing pages use plain `studio-*` classes from `front/src/styles/studio.css`, imported by each page, plus a co-located CSS file (`Home.css`, `Pricing.css`, `Team.css`, `Demos.css`, `NotFound.css`). The portal and admin UI use Tailwind utilities.
- Font: Inter, one variable latin woff2 committed at `src/assets/fonts/` for weights 400-800, declared in `src/styles/fonts.css` (family `Inter`). `entry-server.jsx` exports the same file as `FONT_URL` and the prerender preloads it; change the file in both places.
- It is cut from `@fontsource-variable/inter` (dev dependency) by `scripts/build-font.py` (`uv run scripts/build-font.py`), which also writes the manifest `inter-latin-wght-normal.json`; never edit the file or manifest by hand. `__tests__/interFont.test.js` fails on drift, or on a weight or OpenType feature in `src` that the face does not carry. A new feature goes in `FEATURES` there. Dependabot ignores the package: update it by hand and rebuild the font in the same change.
- Two choices in the recipe keep pixels identical: the axis ends at 900 (an 800 end re-rounds bold deltas), and `pnum` stays (without it Linux Chrome drew U+2212 differently). After a recipe or package change, compare screenshots again, including a glyph specimen.

## Images
- Display-sized WebP beside the originals in `src/assets/`, quality 78, with `width`, `height` and a `srcset`/`sizes` pair. Team photos are described in `src/content/teamPhotos.js` (card: 501px wide on desktop, so 504 and 1008; 720 for 2x phones where it saves much). A landscape photo is drawn wider than its card when the card grows, so give it a larger `sizes` slot.
- Regenerate with Python Pillow: `resize` to the target width (LANCZOS), `save(..., "WEBP", quality=78, method=6)`.
- A crop must not change framing: crop around the card's `object-position` (center 30%), i.e. `top = 0.3 * (height - cropHeight)`. `jeremy-ashley-card-*` are cropped to 1.06 x width and are only used where the card is no taller than that (`wide.media`); the uncropped files cover tablet widths, where the card grows taller.
- Biome ignores `*.css`; nothing lints stylesheets.

## Motion
- `front/src/components/motion/`: `Reveal` (and group/item helpers), `ScrollFx`, `SectionHeading`, `HeroHeading`, `useTilt`, `SmoothScroll`, `useMotionAllowed`. Built on `motion` (`LazyMotion`, `domAnimation`); used by marketing pages. `MotionRoot` (in `Reveal.jsx`) mounts `SmoothScroll` and `ScrollProgressBar`; `Reveal` and `CtaStrip` do not. A page gets smooth scroll only by wrapping its content in `MotionRoot`; Home, Pricing and Team do.
- `SmoothScroll` runs Lenis only while a marketing page is mounted and stops under reduced motion. Admin and portal keep native scroll.
- `useMotionAllowed` is false on the server and during hydration, so prerendered HTML has no hidden "initial" state. Content must never be left invisible when motion is off or IntersectionObserver is missing.
- Children of `Reveal` helpers below the fold remount once after hydration, so they must be stateless (no forms or embeds).

## three.js
- `components/useLazyScene.js` gates every scene: dynamic import after idle, no reduced motion, WebGL present, optional media query and Save-Data. `HeroBackdrop.jsx` (Team, `TeamScene.jsx`) adds min-width 1024px; `story/StoryStage.jsx` (Home) runs on phones too. A static fallback always renders.
- The still skyline is drawn twice: `StorySkyline` (stage, wider than 1000px) and `StillCity` in the hero's city slot (stacked), which `<use>`s the first. So the stacked layout hides the stage copy with `visibility`, never `display:none`, and `#sky-windows`/`#sky-water` paint stays `visible`. A "no overlap" check must also check the city is drawn.
- Decorative chunks (`StoryScene`, `PadPages`) are imported through `importDecoration` (`utils/preloadRecovery.js`) and named in `public/theme-init.js`, so a failed one never reloads the page. Rename a chunk and update both.
- `/` has about 1.5 kB left under its size budget (`scripts/verify-build.mjs`). The Docker build sets `VITE_API_URL` and measures a bit larger than a plain local build (see errors.md), so check size with `VITE_API_URL=/api/v1 npm run build`. The build minifies `theme-init.js`, so its comments cost nothing. The skyline paths count twice (HTML and `Home` chunk); `build-skyline.mjs` writes them as short relative steps.
- Home is one fixed canvas with five stops (0 skyline, 1 modules, 2 rings, 3 globe, 4 logo). Adding or moving a section means updating `data-story-stop` / `data-story-slot` in `Home.jsx`, and a shape in `story/shapes.js`; `studioPages.test.jsx` and `storyShapes.test.js` check the numbering.
- The pinned hero is CSS sticky in `Home.css`. An `overflow: hidden` ancestor breaks it. The skyline holds until the hero's bottom edge reaches the bottom of the screen.
- The workspace card is a spiral pad (`WorkspacePad.jsx`; the turning pages in `PadPages.jsx` + `padTurn.js` + `PadPages.css` load after first paint to keep `/` in its size budget): one live page updates at once, inert copies turn over it and a timer removes them. `.studio-workflow-content` min-heights keep all tabs the same height; recheck them if the copy changes. Turning pages stay opaque: they sweep to 270 degrees and the real page hides them by 3D depth (`preserve-3d` on `.pad-scene`), so do not add a z-index or opacity trick that breaks that.
- After editing `story/city.js` run `node scripts/build-skyline.mjs && npx biome check --write src/components/story/skylinePaths.js` from `front/` (the static SVG is generated from it).
- `components/sceneStage.js` owns the renderer: DPR capped at 1.5, pauses when hidden or offscreen, full disposal. Import three only from lazy scene chunks; `vite.config.js` sets `chunkSizeWarningLimit` just above the shared three.js chunk.

## Rules and pitfalls
- Reduced motion: gate JS motion on `useMotionAllowed` or `matchMedia("(prefers-reduced-motion: reduce)")`; gate CSS animation with `@media (prefers-reduced-motion: no-preference)` (`__tests__/pricingHeroCss.test.js` asserts this for Pricing).
- Layout shift: animate only opacity and transform; page CSS must be linked in the prerendered HTML (done by `scripts/page-assets.mjs`); give images and canvases fixed boxes.
- A new page's CSS import means its manifest entry must exist, or the build fails.
