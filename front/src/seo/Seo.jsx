import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { RESOURCE_INDEX } from "../content/resources.js";
import { applyHead, buildHead } from "./head.js";
import { buildJsonLd } from "./jsonld.js";
import { resolveMeta } from "./meta.js";

/** Keeps the document head in step with the current route. Renders nothing. */
export default function Seo() {
  const { pathname, search } = useLocation();
  const page = resolveMeta(pathname);
  const filtered = pathname.replace(/\/+$/, "") === RESOURCE_INDEX && Boolean(search);
  useEffect(() => {
    applyHead(document, buildHead(page, pathname, filtered ? "noindex,follow" : page.robots));
  }, [page, pathname, filtered]);
  useEffect(() => {
    const existing = document.head.querySelector('script[type="application/ld+json"]');
    if (!page.indexable || filtered) {
      existing?.remove();
      return;
    }
    const script = existing ?? document.createElement("script");
    script.type = "application/ld+json";
    script.textContent = JSON.stringify(buildJsonLd(pathname));
    if (!existing) document.head.appendChild(script);
  }, [page, pathname, filtered]);
  return null;
}
