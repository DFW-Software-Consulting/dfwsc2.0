# Frontend styles and motion

Rules and locations only. Detail and token tables: [docs/STYLES.md](../STYLES.md), hydration notes in [docs/FRONTEND.md](../FRONTEND.md).

## Styling
- Tailwind 4 through `@tailwindcss/vite`; no `tailwind.config.js`. Config lives in `front/src/index.css` (`@import "tailwindcss"`, `@theme` for the `brand-*` scale and fonts, `@theme inline` for semantic colors such as `bg-card`, `text-fg-muted`, `border-line`).
- Runtime theme values are CSS variables on `:root` and `.dark` in `index.css` (`--bg-main`, `--text-main`, `--accent`, `--cta-bg`, ...). Prefer the semantic utilities over raw grays so both themes work.
- Dark mode is a `.dark` class on `<html>` (`@custom-variant dark`), set by `contexts/ThemeContext.jsx` and, before first paint, `public/theme-init.js`. The two must stay in step.
- Marketing pages use plain `studio-*` classes from `front/src/styles/studio.css`, imported by each page, plus a co-located CSS file (`Home.css`, `Pricing.css`, `Team.css`, `Demos.css`, `NotFound.css`). The portal and admin UI use Tailwind utilities.
- Font: Inter via `@fontsource/inter`, imported in `main.jsx`.
- Biome ignores `*.css`; nothing lints stylesheets.

## Motion
- `front/src/components/motion/`: `Reveal` (and group/item helpers), `ScrollFx`, `SectionHeading`, `HeroHeading`, `useTilt`, `SmoothScroll`, `useMotionAllowed`. Built on `motion` (`LazyMotion`, `domAnimation`); used by marketing pages. `MotionRoot` (in `Reveal.jsx`) mounts `SmoothScroll` and `ScrollProgressBar`; `Reveal` and `CtaStrip` do not. A page gets smooth scroll only by wrapping its content in `MotionRoot`; Home, Pricing and Team do.
- `SmoothScroll` runs Lenis only while a marketing page is mounted and stops under reduced motion. Admin and portal keep native scroll.
- `useMotionAllowed` is false on the server and during hydration, so prerendered HTML has no hidden "initial" state. Content must never be left invisible when motion is off or IntersectionObserver is missing.
- Children of `Reveal` helpers below the fold remount once after hydration, so they must be stateless (no forms or embeds).

## three.js
- `components/HeroBackdrop.jsx` loads scenes (`HeroScene.jsx`, `TeamScene.jsx`) by dynamic import, only at min-width 1024px, without reduced motion, with WebGL, after idle. The static glow fallback always renders.
- `components/sceneStage.js` owns the renderer: DPR capped at 1.5, pauses when hidden or offscreen, full disposal. Import three only from lazy scene chunks; `vite.config.js` sets `chunkSizeWarningLimit` just above the HeroScene chunk.

## Rules and pitfalls
- Reduced motion: gate JS motion on `useMotionAllowed` or `matchMedia("(prefers-reduced-motion: reduce)")`; gate CSS animation with `@media (prefers-reduced-motion: no-preference)` (`__tests__/pricingHeroCss.test.js` asserts this for Pricing).
- Layout shift: animate only opacity and transform; page CSS must be linked in the prerendered HTML (done by `scripts/page-assets.mjs`); give images and canvases fixed boxes.
- A new page's CSS import means its manifest entry must exist, or the build fails.
