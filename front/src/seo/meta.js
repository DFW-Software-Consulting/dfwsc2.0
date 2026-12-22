// Single source of truth for per-route page metadata, all routes included. The build uses
// it (prerender, sitemap, build check). The browser reads the two halves it is made of,
// site.js and resourceSeo.js, so the catalog stays out of the entry chunk; both sides build
// heads from the same data and cannot drift apart.

import { RESOURCE_INDEX } from "../content/resourcePaths.js";
import { RESOURCE_ROUTES, resolveResourceMeta } from "./resourceSeo.js";
import { normalizePath, resolveStaticMeta, STATIC_ROUTES } from "./site.js";

export {
  canonicalUrl,
  fileFor,
  NOT_FOUND_META,
  normalizePath,
  PRIVATE_PATHS,
  SHELL_META,
  SITE_URL,
} from "./site.js";

/** Public, prerendered routes. Only indexable entries appear in the sitemap. */
export const PUBLIC_ROUTES = { ...STATIC_ROUTES, ...RESOURCE_ROUTES };

export const INDEXABLE_PATHS = Object.keys(PUBLIC_ROUTES).filter(
  (path) => PUBLIC_ROUTES[path].indexable
);

/** The metadata for a pathname, or the (noindex) not-found metadata for unknown paths. */
export function resolveMeta(pathname) {
  const path = normalizePath(pathname);
  const resourcePath = path === RESOURCE_INDEX || path.startsWith(`${RESOURCE_INDEX}/`);
  return resourcePath ? resolveResourceMeta(pathname) : resolveStaticMeta(pathname);
}
