// @vitest-environment node
import { describe, expect, it } from "vitest";
import { resourcePages, resources } from "../content/resources.js";
import { render } from "../entry-server.jsx";
import { buildJsonLd } from "../seo/jsonld.js";
import {
  canonicalUrl,
  INDEXABLE_PATHS,
  NOT_FOUND_META,
  PUBLIC_ROUTES,
  resolveMeta,
} from "../seo/meta.js";
import { renderHead } from "../seo/render.js";

describe("resource discovery on first response", () => {
  it.each([
    ["/resources", "Developer Resources", "/resources/category/databases"],
    ["/resources/category/databases", "Databases", "/resources/tool/postgresql"],
    ["/resources/tool/postgresql", "PostgreSQL", "https://www.postgresql.org/about/"],
  ])("prerenders %s with crawlable links, content and breadcrumbs", async (path, title, link) => {
    const html = await render(path);
    expect(html).not.toContain("animate-spin");
    expect(html).toContain(`<h1>${title}</h1>`);
    expect(html).toContain(`href="${link}"`);
    expect(html).toContain('aria-label="Breadcrumb"');
    const head = renderHead(resolveMeta(path), path, { jsonLd: true });
    expect(head).toContain(`rel="canonical" href="https://dfwsc.com${path}"`);
    expect(head).toContain(`property="og:url" content="https://dfwsc.com${path}"`);
    expect(head).toContain(`name="twitter:url" content="https://dfwsc.com${path}"`);
    expect(head).not.toContain("noindex");
    const graph = buildJsonLd(path)["@graph"];
    const [{ itemListElement }] = graph.filter(({ "@type": type }) => type === "BreadcrumbList");
    expect(itemListElement.at(-1)).toMatchObject({ name: title, item: canonicalUrl(path) });
  });

  it("links category structured data only to the tools it displays", () => {
    const graph = buildJsonLd("/resources/category/databases")["@graph"];
    const list = graph.find(({ "@type": type }) => type === "CollectionPage").mainEntity;
    expect(list.itemListElement.map(({ url }) => url)).toEqual([
      "https://dfwsc.com/resources/tool/pgvector",
      "https://dfwsc.com/resources/tool/postgresql",
      "https://dfwsc.com/resources/tool/supabase",
    ]);
  });

  it.each([
    "/resources/tool/removed-tool",
    "/resources/category/missing",
    "/resources/tool/PostgreSQL",
    "/resources/tool/postgresql.html",
  ])("renders the not-found page instead of indexable catalog content for %s", async (path) => {
    expect(resolveMeta(path)).toBe(NOT_FOUND_META);
    expect(await render(path)).toContain("Page not found.");
    expect(INDEXABLE_PATHS).not.toContain(path);
  });

  it("assigns each resource page distinct metadata and includes no faceted URLs in the sitemap input", () => {
    const paths = [...resourcePages.keys()];
    const metadata = paths.map((path) => PUBLIC_ROUTES[path]);
    expect(new Set(metadata.map(({ title }) => title)).size).toBe(paths.length);
    expect(new Set(metadata.map(({ description }) => description)).size).toBe(paths.length);
    expect(INDEXABLE_PATHS.every((path) => !path.includes("?"))).toBe(true);
  });

  it("requires stable, distinct routes for published entries and safe source links", () => {
    expect(new Set(resources.map(({ id }) => id)).size).toBe(resources.length);
    expect(new Set(resources.map(({ slug }) => slug)).size).toBe(resources.length);
    for (const item of resources) {
      expect(item.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(item.verifiedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(item.sources.length).toBeGreaterThan(0);
      for (const source of item.sources) expect(source.scope).not.toEqual("");
      for (const url of [item.website, item.docs, ...item.sources.map(({ url }) => url)]) {
        expect(new URL(url).protocol).toBe("https:");
        expect(new URL(url).hostname).not.toBe("free-for.dev");
      }
    }
  });
});
