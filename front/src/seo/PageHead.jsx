import { useEffect } from "react";
import { applyHead, buildHead } from "./head.js";

/**
 * Keeps the document head in step with one page's metadata. Renders nothing. `filtered`
 * marks a filtered view: kept out of the index and without structured data.
 */
export default function PageHead({ page, pathname, buildJsonLd, filtered = false }) {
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
  }, [page, pathname, filtered, buildJsonLd]);
  return null;
}
