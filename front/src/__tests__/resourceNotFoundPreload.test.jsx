import { Suspense } from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { preloadRoute, routes } from "../routes.js";

/** What the first client render shows once the entry has preloaded the route. */
function firstRender(path) {
  return renderToString(
    <MemoryRouter initialEntries={[path]}>
      <Suspense fallback={<p>suspended</p>}>
        <Routes>
          {routes.map((route) => (
            <Route
              key={route.path}
              path={route.path}
              caseSensitive={route.caseSensitive}
              element={<route.Page />}
            />
          ))}
        </Routes>
      </Suspense>
    </MemoryRouter>
  );
}

// The server sends the not-found page for these, so anything that suspends here would leave
// that HTML unhydrated.
describe("unknown resource URLs", () => {
  it.each(["/resources/tool/nope", "/resources/category/nope/"])(
    "renders the not-found page without suspending after preloadRoute(%s)",
    async (path) => {
      await preloadRoute(path);
      const html = firstRender(path);
      expect(html).not.toContain("suspended");
      expect(html).toContain("Page not found.");
    }
  );
});
