# Frontend testing

Vitest 5 + jsdom + Testing Library. Run from `front/`. Backend tests: [dev-workflow.md](dev-workflow.md). Long guide: [docs/FRONTEND.md](../FRONTEND.md), [docs/DEVELOPMENT.md](../DEVELOPMENT.md).

## Setup
- `front/vitest.config.js`: jsdom, `globals: true`, `css: true`, setup file `front/src/test/setup.js` (jest-dom matchers, `cleanup` after each test).
- `front/src/test/renderWithProviders.jsx`: renders with a fresh `QueryClient` (no retries), `AuthProvider` (default token `test-token`, override with `{ token }`) and `MemoryRouter` (`initialEntries`).
- Tests live in `front/src/__tests__/*.test.{js,jsx}`; API wrappers in `__tests__/api/`. No MSW or fetch mock layer: mock the module one level down.
- Files that need Node instead of jsdom start with `// @vitest-environment node` (`prerender.test.jsx`, `verifyBuild.test.js`, `pageAssets.test.js`).

## Run
- `cd front && npm test` (watch), `npx vitest run src/__tests__/footer.test.jsx` (one file), or `make test-front` from the root.
- Lint: `npm run lint` runs `eslint src && biome check src`. ESLint covers react-hooks rules and unused vars; Biome covers format and other lint (CSS excluded). The pre-push hook runs Biome only, CI also runs ESLint, so run the front lint before pushing.

## Guard tests that read the repo
- `dockerfile.test.js` reads `front/Dockerfile` and `front/nginx.conf` (CSP placeholder, production config).
- `seoMeta.test.js` checks `meta.js` covers every route in `routes.js` once.
- `verifyBuild.test.js` and `pageAssets.test.js` exercise the build scripts (including size budgets and the font preload) on temp dirs.
- `entryGraph.test.js` follows static imports from `main.jsx` and fails if the resources catalog becomes part of the entry chunk.
- `interFont.test.js` reads the committed font, its manifest, `fonts.css` and every CSS/JSX file in `src` ([frontend-styles-motion.md](frontend-styles-motion.md)). Tailwind also scans `__tests__`, so a utility class name written in a test ends up in the site's CSS.
- `prerender.test.jsx` calls `render()` from `entry-server.jsx` for each public path: no spinner, no inline script, an `<h1`. It does not run the Vite build. The build check itself is `node scripts/verify-build.mjs build-dist` after `npm run build` ([frontend-prerender-seo.md](frontend-prerender-seo.md)).

- A test that needs a file from an installed package reads it from disk (`require.resolve` plus `readFileSync`, as in `interFont.test.js`), not through a `?raw` or other query import: the dead-code job runs without installed packages and cannot resolve one ([errors.md](errors.md), "Dead-code gate fails on GitHub but passes locally").

## Patterns to copy
- API wrapper: `__tests__/api/groups.test.js`. `vi.mock("../../api/client", () => ({ apiFetch: vi.fn() }))`, import after the mock, assert the path and options.
- Hook: `__tests__/useApiKey.test.jsx`. `vi.mock` the api module, `renderHook` with a `QueryClientProvider` wrapper (`mutations: { retry: false }`), drive with `act` and `waitFor`, assert idle, pending, success and error.
- Component: `__tests__/footer.test.jsx` (plain `render` in `MemoryRouter`, `vi.mock` of utils, fake timers) or any admin test using `renderWithProviders`.
- Always include a rejected case (error message shown, mutation error state).
- Browser APIs that jsdom lacks (`matchMedia`, IntersectionObserver) are stubbed per test; see `scrollToSection.test.js` and `revealHydration.test.jsx`.
