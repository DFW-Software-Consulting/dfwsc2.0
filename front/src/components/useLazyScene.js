import { useCallback, useEffect, useRef, useState } from "react";

// When a three.js scene may load. Every scene is a separate lazy chunk that is only
// requested with motion allowed, with WebGL, and after the page is idle; until then, and
// whenever any of that fails, the caller's static fallback stays.

const REDUCED = "(prefers-reduced-motion: reduce)";

function matches(query) {
  return typeof window.matchMedia === "function" && window.matchMedia(query).matches;
}

function hasWebGL() {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    if (!gl) return false;
    // Intentional probe: stops the ~133 kB three.js chunk downloading on devices without WebGL.
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function whenIdle(callback) {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(callback, { timeout: 2000 });
    return () => window.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(callback, 300);
  return () => window.clearTimeout(id);
}

/**
 * Loads a scene component when the device allows it. `load` resolves to the component;
 * `media` is an extra media query that must match (both follow changes live), and
 * `respectSaveData` also skips visitors who asked their browser to save data.
 *
 * Returns `{ Scene, drop, settled }`: the component or null, a stable callback for a scene
 * that turns out not to work, and whether it is now known that the fallback is staying.
 */
export function useLazyScene({ load, media, respectSaveData = false }) {
  const [Scene, setScene] = useState(null);
  const [settled, setSettled] = useState(false);
  // Held in a ref so an inline `load` neither re-runs the gating effect nor disposes the scene.
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);
  const drop = useCallback(() => {
    setScene(null);
    setSettled(true);
  }, []);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const queries = [media, REDUCED].filter(Boolean).map((query) => window.matchMedia(query));
    const allowed = () => (!media || matches(media)) && !matches(REDUCED);
    let cancelIdle = null;
    let cancelled = false;
    let webgl; // probed once, only when the other conditions pass

    const evaluate = () => {
      cancelIdle?.();
      cancelIdle = null;
      if (!allowed() || (respectSaveData && navigator.connection?.saveData)) {
        drop(); // resized narrow, motion turned off or data saved: unmount and dispose
        return;
      }
      cancelIdle = whenIdle(async () => {
        if (webgl === undefined) webgl = hasWebGL();
        if (!webgl) {
          drop();
          return;
        }
        try {
          const Component = await loadRef.current();
          if (cancelled || !allowed()) return;
          setSettled(false);
          setScene(() => Component);
        } catch {
          // Chunk failed to load: keep the static fallback.
          if (!cancelled) drop();
        }
      });
    };

    evaluate();
    for (const query of queries) query.addEventListener("change", evaluate);
    return () => {
      cancelled = true;
      cancelIdle?.();
      for (const query of queries) query.removeEventListener("change", evaluate);
    };
  }, [media, respectSaveData, drop]);

  return { Scene, drop, settled };
}
