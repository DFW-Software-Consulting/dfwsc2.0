import { Color, PerspectiveCamera, Scene, WebGLRenderer } from "three";

// Shared three.js plumbing for the page scenes (StoryScene, TeamScene): renderer
// with a capped DPR, theme colors read from the CSS vars, resize, pointer, a render loop
// that pauses when the tab is hidden or the host is offscreen, and full disposal. Only
// imported by the lazy scene chunks, so three.js stays out of every other chunk.

function readTheme() {
  const css = getComputedStyle(document.documentElement);
  const dark = document.documentElement.classList.contains("dark");
  return {
    dark,
    blue: new Color(css.getPropertyValue(dark ? "--link" : "--cta-bg").trim()),
    sand: new Color(css.getPropertyValue("--accent").trim()),
    // Links fade toward black when blended additively (dark) and toward paper otherwise.
    bg: dark ? new Color(0x000000) : new Color(css.getPropertyValue("--bg-main").trim()),
  };
}

/**
 * Mounts a renderer in `host` and runs `setup({ scene, camera, renderer, invalidate })`,
 * which returns `{ frame(pointer, dt), applyTheme(theme), fit(camera, aspect, width, height),
 * dispose() }` (all optional). `pointer` is the eased-by-the-scene target in -1..1 and `dt`
 * the seconds since the last frame (0 on the first one after a pause). A frame that returns
 * `false` lets the loop rest until `invalidate()`. Returns the cleanup function.
 */
export function mountStage(host, { fov, antialias = false, onUnsupported, setup }) {
  let renderer;
  try {
    renderer = new WebGLRenderer({ alpha: true, antialias, powerPreference: "low-power" });
  } catch {
    onUnsupported?.();
    return undefined;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");
  canvas.className = "studio-backdrop-canvas";
  host.appendChild(canvas);

  const scene = new Scene();
  const camera = new PerspectiveCamera(fov, 1, 0.1, 100);

  let raf = 0;
  let onScreen = true;
  let resting = false; // the scene asked to stop until something changes
  let listening = false;
  let ready = false; // set once mounted; a scene may ask for a frame while it is being built
  let gone = false;
  let last = 0;
  const invalidate = () => {
    resting = false;
    if (ready) sync();
  };
  const part = setup({ scene, camera, renderer, invalidate });

  // Other code toggles classes on <html> too (Lenis while scrolling): only a real theme
  // change is worth a style read.
  let dark;
  const applyTheme = () => {
    const next = document.documentElement.classList.contains("dark");
    if (next === dark) return;
    dark = next;
    part.applyTheme?.(readTheme());
    if (resting) invalidate();
  };
  applyTheme();
  const themeObserver = new MutationObserver(applyTheme);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

  const resize = () => {
    const w = host.clientWidth || 1;
    const h = host.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    part.fit?.(camera, camera.aspect, w, h);
    camera.updateProjectionMatrix();
    if (resting) invalidate();
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);
  resize();

  const pointer = { x: 0, y: 0, mouse: false };
  const onPointer = (e) => {
    pointer.mouse = e.pointerType === "mouse";
    pointer.x = (e.clientX / window.innerWidth - 0.5) * 2;
    pointer.y = (e.clientY / window.innerHeight - 0.5) * 2;
  };

  // Run only while the host is on screen and the tab is visible.
  let shown = false;
  const tick = (now) => {
    const dt = last ? (now - last) / 1000 : 0;
    last = now;
    resting = part.frame?.(pointer, dt) === false;
    renderer.render(scene, camera);
    if (!shown) {
      shown = true;
      canvas.classList.add("is-shown");
    }
    raf = resting ? 0 : requestAnimationFrame(tick);
  };
  function sync() {
    const active = onScreen && !document.hidden && !gone;
    if (active !== listening) {
      listening = active;
      if (active) window.addEventListener("pointermove", onPointer, { passive: true });
      else window.removeEventListener("pointermove", onPointer);
    }
    if (active && !resting && !raf) {
      last = 0;
      raf = requestAnimationFrame(tick);
    }
    if (!active && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }
  const visibility = new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1].isIntersecting;
    sync();
  });
  visibility.observe(host);
  document.addEventListener("visibilitychange", sync);

  const onLost = (e) => {
    e.preventDefault();
    onUnsupported?.();
  };
  canvas.addEventListener("webglcontextlost", onLost);
  ready = true;
  sync();

  return () => {
    gone = true;
    sync();
    visibility.disconnect();
    resizeObserver.disconnect();
    themeObserver.disconnect();
    document.removeEventListener("visibilitychange", sync);
    canvas.removeEventListener("webglcontextlost", onLost);
    part.dispose?.();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  };
}
