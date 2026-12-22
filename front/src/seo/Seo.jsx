import { useLocation } from "react-router-dom";
import { isResourcePath } from "../content/resourcePaths.js";
import PageHead from "./PageHead.jsx";
import { resolveStaticMeta } from "./site.js";
import { buildStaticJsonLd } from "./staticJsonLd.js";

/**
 * Keeps the document head in step with the current route. Renders nothing. Resource pages
 * set their own head, because their metadata arrives with the catalog chunk.
 */
export default function Seo() {
  const { pathname } = useLocation();
  if (isResourcePath(pathname)) return null;
  return (
    <PageHead
      page={resolveStaticMeta(pathname)}
      pathname={pathname}
      buildJsonLd={buildStaticJsonLd}
    />
  );
}
