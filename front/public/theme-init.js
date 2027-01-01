// Sets the theme class on <html> before first paint (blocking, since CSP forbids inline), so
// dark visitors never see the light page. Mirrors readTheme() in src/contexts/ThemeContext.jsx.
(function () {
  var theme = null;
  try {
    theme = localStorage.getItem("theme");
  } catch (e) {
    // Storage blocked.
  }
  if (!theme) {
    try {
      theme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    } catch (e) {
      theme = "light";
    }
  }
  var root = document.documentElement;
  root.classList.remove("light", "dark");
  root.classList.add(theme);
})();

// Stale-asset rescue: after a deploy a file under /assets/ can fail to load, and if it is the
// main bundle only this unhashed file still runs. Refetch it past the cache and reload once,
// under the same guard as src/utils/preloadRecovery.js. Decorative chunks are left alone.
// Capture phase, because link and script errors do not bubble.
window.addEventListener(
  "error",
  function (event) {
    var el = event.target;
    var url = el && (el.tagName === "SCRIPT" ? el.src : el.tagName === "LINK" ? el.href : "");
    if (!url || url.indexOf(location.origin + "/assets/") !== 0) return;
    if (/(PadPages|StoryScene|sceneStage)-/.test(url)) return;
    try {
      var last = Number(sessionStorage.getItem("preload-reloaded-at")) || 0;
      if (Date.now() - last < 30000) return;
      sessionStorage.setItem("preload-reloaded-at", String(Date.now()));
    } catch (e) {
      return;
    }
    // Keeps the app's ErrorBoundary blank (isRecovering()) until the reload.
    window.__dfwscRecovering = true;
    var reloaded = false;
    var reload = function () {
      if (reloaded) return;
      reloaded = true;
      location.reload();
    };
    fetch(url, { cache: "reload" }).then(reload, reload);
    setTimeout(reload, 5000);
  },
  true
);
