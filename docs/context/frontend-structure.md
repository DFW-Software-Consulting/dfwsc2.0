# Frontend structure and data flow

React 18 + Vite 8 + react-router-dom 7 in `front/`. Long guide: [docs/FRONTEND.md](../FRONTEND.md). Backend map: [app-architecture.md](app-architecture.md).

## Entry points
- `front/src/main.jsx`: browser entry. Calls `initVisitContext()` (`utils/visitContext.js`), builds the QueryClient, wraps `<App />` in `Root` and `BrowserRouter`. If `#root` already has children (prerendered page) it preloads the matched route chunk, then `hydrateRoot`; otherwise `createRoot`.
- `front/src/entry-server.jsx`: prerender entry, same `Root` + `App` under `StaticRouter` (see [frontend-prerender-seo.md](frontend-prerender-seo.md)).
- `front/src/Root.jsx`: providers shared by both entries: `ErrorBoundary`, `QueryClientProvider`, `ThemeProvider`, `AuthProvider`.
- `front/src/App.jsx`: `<Seo />`, `Analytics`, `RouteTracker`, `Navbar`, `Footer`, and one `Suspense` around `<Routes>` built from the table.
- `front/src/routes.js`: the only route table (`preloadRoute(pathname)` loads a page chunk). Every page is `lazyPage(() => import(...))`; the last entry `*` is NotFound. The resource directory is one `/resources/*` route; `pages/Resources.jsx` renders NotFound for a slug the catalog does not have, so the route table (and the entry chunk) does not grow with listings. `Resources.preloadFor` also loads NotFound for unknown slugs, so the server's not-found HTML hydrates without suspending; a page that lazy-loads something its prerendered HTML contains needs the same.

## Pages by kind
- Marketing (prerendered): `Home`, `Pricing`, `Team`, `Privacy`, and the `Resources` directory, category guides and tool pages.
- Portal and payment (client-rendered): `OnboardClient`, `PaymentSuccess`, `PaymentCancel`, `OnboardingSuccess`, `RegenerateApiKey`, `RequestApiKeyRegeneration`.
- Admin: `/admin` renders `AdminPage` then `components/admin/AdminDashboard` (login, clients, groups, reports, settings).
- `Demos` is a private sample-sites page, not in the sitemap.

## Data flow
- `front/src/api/*.js`: thin wrappers over `apiFetch` in `api/client.js`. It prefixes `import.meta.env.VITE_API_URL`, sends JSON, adds `Authorization: Bearer <token>` when a `token` option is passed, times out after 15 s, and throws an `Error` with `.status` and `.data`.
- `front/src/hooks/*.js`: TanStack Query hooks, one file per area. Queries read `token` from `useAuth()` and set `enabled: !!token`; mutations invalidate by `queryKey[0]` (see `hooks/useGroups.js`). List responses go through `hooks/withPagination.js`.
- `front/src/contexts/AuthContext.jsx`: admin JWT lives in memory only (React state, no storage). `logout` also clears the query cache. `utils/queryClient.js` calls it on any 401 through `authLogoutRef`.
- `ThemeContext.jsx`: light/dark class on `<html>`; must match `public/theme-init.js`.
- `front/src/content/`: editorial page data, including `resourceCategories.js` and `resourceEntries.js`. `resources.js` supplies page paths (import it only from the `/resources` chunk or build code; `resourcePaths.js` is the light module for everything else), category membership, and client-side search. Resource filters are shareable through the directory's query string and apply after hydration. Search accepts straight and curly apostrophes; editing in the middle keeps the caret in place, and the query follows Back and Clear. The directory fetches no service and adds no tracking.
- Config: there is no runtime config in the browser. `VITE_API_URL`, `VITE_ANALYTICS_SRC`, `VITE_ANALYTICS_DOMAIN` are inlined at build (`envDir` is the repo root; Docker passes build args). Changing one means a rebuild.

## Editing the developer resource directory
- Add category records with a stable slug and original selection guidance. Add published tool records with a stable ID/slug, primary and additional category slugs, topic tags, original summary and starting advice, official links, review dates, and a source URL and scope for each group of claims. Rebuild to publish; removing or unpublishing a tool removes its route and sitemap entry. Keep old slugs unless there is a deliberate equivalent replacement and redirect.
- Link primary sources rather than copying descriptions, lists, logos or examples. The free-for.dev Markdown catalog informed the directory concept, not the content: its reuse license was not established. Record the specific source and attribution terms before accepting any future third-party entry material.
- Review dates describe the listing and its cited facts, not an endorsement. Leave pricing, tiers, payment-card rules, licenses and commercial-use terms undisplayed unless supported for the exact product and plan. Do not track searches or append their values to outbound links; these live in the visitor's shareable URL.

## Loading and errors
- Route load: the `Suspense` spinner in `App.jsx`. Stale chunks after a deploy: `utils/preloadRecovery.js` and `ErrorBoundary` reload at most once per 30 s (tracked in `sessionStorage`). Decorative chunks imported through `importDecoration` are exempt.
- Admin lists take `isLoading` / `isError` into shared components in `components/admin/shared/` (`LoadingSpinner`, `ErrorMessage`).
- Use `utils/logger.js`, not bare `console` (debug/info are dev-only; warn/error always emit).

## Pattern to add an API call
1. `api/<area>.js`: `export const getX = (token, ...) => apiFetch("/x", { token })`.
2. `hooks/use<Area>.js`: `useQuery({ queryKey: ["x", ...], queryFn, enabled: !!token })` or `useMutation` plus invalidation.
3. Test the wrapper by mocking `../../api/client`, the hook by mocking the api file ([testing-frontend.md](testing-frontend.md)).

## Pattern to add a page
Create `pages/Foo.jsx`, add `{ path, Page: lazyPage(...) }` before `*` in `routes.js`, then add its metadata and nginx location (checklist in [frontend-prerender-seo.md](frontend-prerender-seo.md)).
