# Frontend prerender and SEO

Marketing pages are rendered to static HTML during `vite build`; everything else is a client-rendered shell. Long guide: [docs/FRONTEND.md](../FRONTEND.md). Nginx and Docker release notes: [deploy-release.md](deploy-release.md).

## Pipeline
1. `front/vite.config.js` plugin `prerender` runs in `closeBundle` of the client build (skipped if the build failed or it is the nested SSR build). It builds `src/entry-server.jsx` into `build-ssr/` and calls `prerender()`.
2. `front/scripts/prerender.mjs` fills `front/index.html` (markers `<!--seo-head-->` and `<div id="root"></div>`; build fails if either is missing). It writes `spa.html` (unrendered shell), `404.html`, one file per `PUBLIC_ROUTES` entry, and `sitemap.xml`, then deletes `.vite/` and calls `verifyBuild`.
3. `front/scripts/page-assets.mjs` reads the Vite manifest and adds each page's lazy-chunk CSS and `modulepreload` links so the first paint is styled (avoids layout shift). A page missing from the manifest fails the build.
4. `front/Dockerfile` runs `node scripts/verify-build.mjs build-dist` again, then bakes `__ANALYTICS_ORIGIN__` into the nginx CSP.

## Source of truth
- `front/src/seo/site.js`: `STATIC_ROUTES` (title, description, indexable) and `PRIVATE_ROUTES`. Adding a public page needs a `routes.js` entry, public metadata, nginx coverage and a Vite page module (`pageKey` maps `/team` to `src/pages/Team.jsx`). Resource metadata and JSON-LD come from the published catalog in `seo/resourceSeo.js`; they use `src/pages/Resources.jsx` and nested paths emit matching nested `.html` files.
- `seo/meta.js` (all routes) and `seo/jsonld.js` are for the build and tests. Browser code imports `site.js` and `staticJsonLd.js`, so the catalog stays in the `/resources` chunk (`__tests__/entryGraph.test.js` and the build check guard this).
- `seo/head.js` builds head tags; `seo/PageHead.jsx` applies them and the JSON-LD in the browser. `seo/Seo.jsx` uses it for every route except `/resources*`, where `pages/Resources.jsx` renders it (head updates once the chunk has loaded). `seo/render.js` serialises the same metadata at build time. Private pages get `noindex,nofollow` and no canonical.
- `front/public/`: static `robots.txt`, `llms.txt`, icons, `theme-init.js`. `sitemap.xml` is generated, no `lastmod`.

## nginx (`front/nginx.conf`)
- Public pages are served at clean URLs. The resource prefix only resolves to emitted directory/category/tool files; those files and the other prerenders are internal. Existing resource slugs with a trailing slash redirect with the query preserved; missing or removed slugs (even with a trailing slash) return 404.
- Directory URLs with a query string have a clean `/resources` canonical and `noindex, follow` (nginx `X-Robots-Tag` and client head). Filters do not add sitemap entries. Empty category guides can be browsed but use `noindex,follow` and stay out of the sitemap.
- Portal routes (`admin`, `demos`, `onboard`, payment and key routes) are served from `spa.html` with `X-Robots-Tag: noindex, nofollow`; `404.html` also carries it.
- Unknown extension-less (or `.html`) paths: real 404 with the not-found page. `/assets/*` misses, unknown paths with any other file extension, dot-segments (only the `.well-known` directory itself is exempt, not dot-files or dot-directories inside it) and direct `.gz`/`.br` requests get a 10-byte plain-text 404, `no-store`. Any non-200 asset response is `no-store`, hashed 200s are immutable; unhashed icons and images are cached for a day.
- `/healthz` answers 204 and is not access-logged.
- Compression is done at image build: `scripts/precompress.mjs` writes `.gz` for text files and `.br` for `assets/*.{js,css}`. `gzip_static` serves `.gz`; brotli is stock nginx, a `try_files $uri$br_suffix` in the JS/CSS locations plus server-level `Content-Encoding`/`Vary` from maps (keep `gzip off` there, or nginx compresses the `.br` again). A new asset type served with brotli needs its own location with the right `default_type`.
- A new regex location must go after the `.gz`/`.br`/dot-segment one and must not capture `/api/`.
- The CSP header in `front/nginx.conf` restricts every fetch directive (`default-src`, `script-src`, `style-src`, `img-src`, `font-src`, `connect-src`) plus `frame-ancestors`, so a new third-party script, style, image, font or API host needs an nginx edit.
- `/docs` redirects to an external guide. Keep nginx paths in step with `meta.js` and `routes.js`; `__tests__/seoMeta.test.js` checks route coverage and `dockerfile.test.js` reads the config.

## What breaks prerender
Server render has no `window`, `matchMedia`, WebGL, or storage. Guards in the code:
- `utils/useIsClient.js` is false on the server and while hydrating; `components/motion/useMotionAllowed.js` builds on it so prerendered HTML is plain, visible markup.
- three.js scenes (`components/story/StoryScene.jsx` on Home, `TeamScene` on Team) load by dynamic import only on motion-allowed, WebGL-capable clients after idle (`useLazyScene`); Team also needs a wide screen.
- Theme comes from `theme-init.js` before paint; `ThemeProvider` takes `hydrating`.
- `lazyPage().preload()` runs before hydrate so Suspense does not fall back over server HTML. Prerender fails after 30 s if a lazy import never settles.

## Size budgets
- `verifyAssets` in `front/scripts/verify-build.mjs` runs inside `npm run build` and in the Docker check. It fails on the `BUDGETS` table at the top of that file (brotli 11: initial transfer per public route without fonts, largest JS chunk, three.js chunk; plus total font bytes), a page missing the font preload, or catalog data in scripts that non-resource pages load.
- To grow a budget on purpose: build, take the size the failure reports, add about 5%, edit the table, and say why in the PR.

## Verify
- `cd front && npm run build` (runs prerender and `verifyBuild`), then `node scripts/verify-build.mjs build-dist`. It verifies page content/style markers, clean canonicals on indexable pages, noindex on thin categories, and the sitemap's exact canonical URL set.
- nginx behaviour: `docker build -t dfwsc-web:ci -f front/Dockerfile front && bash front/scripts/smoke-nginx.sh dfwsc-web:ci` (CI `build` job runs it).
- Unit: `npx vitest run src/__tests__/prerender.test.jsx src/__tests__/verifyBuild.test.js src/__tests__/seoMeta.test.js`.
