// Metadata and structured data for the resource directory. It imports the whole catalog, so
// in the browser only the /resources chunk may import it.

import {
  resourceBreadcrumbs,
  resourcePages,
  resources,
  resourcesByCategory,
  toolPath,
} from "../content/resources.js";
import { canonicalUrl, NOT_FOUND_META, normalizePath, publicPage, SITE_NAME } from "./site.js";
import { jsonLdDocument, WEBSITE_ID } from "./staticJsonLd.js";

export const RESOURCE_ROUTES = Object.fromEntries(
  Array.from(resourcePages, ([path, page]) => {
    const label =
      page.kind === "category"
        ? `${page.name} Resources`
        : page.kind === "tool"
          ? `${page.name} Developer Guide`
          : page.name;
    return [
      path,
      {
        ...publicPage(`${label} | ${SITE_NAME}`, page.description),
        indexable: page.indexable,
        ...(page.indexable ? {} : { robots: "noindex,follow" }),
      },
    ];
  })
);

export const resolveResourceMeta = (pathname) =>
  RESOURCE_ROUTES[pathname.replace(/\/+$/, "")] ?? NOT_FOUND_META;

function resourcePage(path) {
  const page = resourcePages.get(path);
  if (!page?.indexable) return undefined;

  const url = canonicalUrl(path);
  const breadcrumb = {
    "@type": "BreadcrumbList",
    "@id": `${url}#breadcrumbs`,
    itemListElement: resourceBreadcrumbs(path, page).map((crumb, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: crumb.name,
      item: canonicalUrl(crumb.path),
    })),
  };
  const common = {
    url,
    name: page.name,
    description: page.description,
    isPartOf: { "@id": WEBSITE_ID },
    breadcrumb: { "@id": breadcrumb["@id"] },
  };
  if (page.kind === "tool") {
    return {
      nodes: [
        breadcrumb,
        {
          "@type": "WebPage",
          ...common,
          about: { "@type": "Thing", name: page.name, url: page.website },
        },
      ],
    };
  }

  const items = page.kind === "category" ? resourcesByCategory.get(page.slug) : resources;
  return {
    nodes: [
      breadcrumb,
      {
        "@type": "CollectionPage",
        ...common,
        mainEntity: {
          "@type": "ItemList",
          itemListElement: items.map((tool, i) => ({
            "@type": "ListItem",
            position: i + 1,
            name: tool.name,
            url: canonicalUrl(toolPath(tool.slug)),
          })),
        },
      },
    ],
  };
}

export const buildResourceJsonLd = (pathname) =>
  jsonLdDocument(resourcePage(normalizePath(pathname)));
