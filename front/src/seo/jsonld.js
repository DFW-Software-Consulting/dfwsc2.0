import { isResourcePath } from "../content/resourcePaths.js";
import { buildResourceJsonLd } from "./resourceSeo.js";
import { normalizePath } from "./site.js";
import { buildStaticJsonLd } from "./staticJsonLd.js";

/** The JSON-LD document for any indexable path. Build-time only (see meta.js). */
export function buildJsonLd(pathname) {
  return isResourcePath(normalizePath(pathname))
    ? buildResourceJsonLd(pathname)
    : buildStaticJsonLd(pathname);
}
