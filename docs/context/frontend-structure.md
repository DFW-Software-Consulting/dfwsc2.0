# Frontend structure and data flow

React 18 + Vite 8 + react-router-dom 7 in `front/`. Long guide: [docs/FRONTEND.md](../FRONTEND.md). Backend map: [app-architecture.md](app-architecture.md).

## Entry points
- `front/src/main.jsx`: browser entry. Calls `initVisitContext()` (`utils/visitContext.js`), builds the QueryClient, wraps `<App />` in `Root` and `BrowserRouter`. If `#root` already has children (prerendered page) it preloads the matched route chunk, then `hydrateRoot`; otherwise `createRoot`.
- `front/src/entry-server.jsx`: prerender entry, same `Root` + `App` under `StaticRouter` (see [frontend-prerender-seo.md](frontend-prerender-seo.md)).
- `front/src/Root.jsx`: providers shared by both entries: `ErrorBoundary`, `QueryClientProvider`, `ThemeProvider`, `AuthProvider`.
- `front/src/App.jsx`: `<Seo />`, `Analytics`, `RouteTracker`, `Navbar`, `Footer`, and one `Suspense` around `<Routes>` built from the table.
- `front/src/routes.js`: the only route table (`preloadRoute(pathname)` loads a page chunk). Every page is `lazyPage(() => import(...))`; the last entry `*` is NotFound.

## Pages by kind
- Marketing (prerendered): `Home`, `Pricing`, `Team`, `Privacy`.
- Portal and payment (client-rendered): `OnboardClient`, `PaymentSuccess`, `PaymentCancel`, `OnboardingSuccess`, `RegenerateApiKey`, `RequestApiKeyRegeneration`.
- Admin: `/admin` renders `AdminPage` then `components/admin/AdminDashboard` (login, clients, groups, reports, settings).
- `Demos` is a private sample-sites page, not in the sitemap.

## Data flow
- `front/src/api/*.js`: thin wrappers over `apiFetch` in `api/client.js`. It prefixes `import.meta.env.VITE_API_URL`, sends JSON, adds `Authorization: Bearer <token>` when a `token` option is passed, times out after 15 s, and throws an `Error` with `.status` and `.data`.
- `front/src/hooks/*.js`: TanStack Query hooks, one file per area. Queries read `token` from `useAuth()` and set `enabled: !!token`; mutations invalidate by `queryKey[0]` (see `hooks/useGroups.js`). List responses go through `hooks/withPagination.js`.
- `front/src/contexts/AuthContext.jsx`: admin JWT lives in memory only (React state, no storage). `logout` also clears the query cache. `utils/queryClient.js` calls it on any 401 through `authLogoutRef`.
- `ThemeContext.jsx`: light/dark class on `<html>`; must match `public/theme-init.js`.
- `front/src/content/` (`pricing.js`, `team.js`, `demos.js`): page data; only `pricing.js` and `team.js` feed JSON-LD (`seo/jsonld.js`).
- Config: there is no runtime config in the browser. `VITE_API_URL`, `VITE_ANALYTICS_SRC`, `VITE_ANALYTICS_DOMAIN` are inlined at build (`envDir` is the repo root; Docker passes build args). Changing one means a rebuild.

## Loading and errors
- Route load: the `Suspense` spinner in `App.jsx`. Stale chunks after a deploy: `utils/preloadRecovery.js` and `ErrorBoundary` reload at most once per 30 s (tracked in `sessionStorage`).
- Admin lists take `isLoading` / `isError` into shared components in `components/admin/shared/` (`LoadingSpinner`, `ErrorMessage`).
- Use `utils/logger.js`, not bare `console` (debug/info are dev-only; warn/error always emit).

## Pattern to add an API call
1. `api/<area>.js`: `export const getX = (token, ...) => apiFetch("/x", { token })`.
2. `hooks/use<Area>.js`: `useQuery({ queryKey: ["x", ...], queryFn, enabled: !!token })` or `useMutation` plus invalidation.
3. Test the wrapper by mocking `../../api/client`, the hook by mocking the api file ([testing-frontend.md](testing-frontend.md)).

## Pattern to add a page
Create `pages/Foo.jsx`, add `{ path, Page: lazyPage(...) }` before `*` in `routes.js`, then add its metadata and nginx location (checklist in [frontend-prerender-seo.md](frontend-prerender-seo.md)).
