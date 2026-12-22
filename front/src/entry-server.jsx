import { Writable } from "node:stream";
import { QueryClient } from "@tanstack/react-query";
import { renderToPipeableStream } from "react-dom/server";
import { StaticRouter } from "react-router-dom";
import App from "./App.jsx";
// The same file styles/fonts.css loads; exported so the prerender can preload it.
import FONT_URL from "./assets/fonts/inter-latin-wght-normal.woff2?url";
import Root from "./Root.jsx";

export { NOT_FOUND_META, PUBLIC_ROUTES, SHELL_META, SITE_URL } from "./seo/meta.js";
export { renderHead } from "./seo/render.js";
export { FONT_URL };

/**
 * Render the app at `url` to an HTML string. Waits for every lazy route module so the
 * output holds the real page, never a Suspense fallback.
 */
export function render(url, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    // A lazy page whose import never settles would otherwise hang the build forever.
    const timer = setTimeout(() => {
      abort();
      reject(new Error(`Prerender of ${url} did not finish within ${timeoutMs}ms`));
    }, timeoutMs);
    const finish = (settle) => (value) => {
      clearTimeout(timer);
      settle(value);
    };
    const chunks = [];
    const sink = new Writable({
      write(chunk, _encoding, done) {
        chunks.push(chunk);
        done();
      },
      final(done) {
        finish(resolve)(Buffer.concat(chunks).toString("utf8"));
        done();
      },
    });
    const { pipe, abort } = renderToPipeableStream(
      <Root queryClient={new QueryClient()} hydrating>
        <StaticRouter location={url}>
          <App />
        </StaticRouter>
      </Root>,
      {
        onAllReady: () => pipe(sink),
        onShellError: finish(reject),
        onError: finish(reject),
      }
    );
  });
}
