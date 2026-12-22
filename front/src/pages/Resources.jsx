import { useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import PageHero from "../components/PageHero.jsx";
import {
  categoriesBySlug,
  categoryPath,
  featuredResources,
  RESOURCE_INDEX,
  recentResources,
  relatedResources,
  resourceBreadcrumbs,
  resourceCategories,
  resourceCategorySlugs,
  resourcePages,
  resourcesByCategory,
  resourceTags,
  searchResources,
  toolPath,
} from "../content/resources.js";
import PageHead from "../seo/PageHead.jsx";
import { buildResourceJsonLd, resolveResourceMeta } from "../seo/resourceSeo.js";
import { lazyPage } from "../utils/lazyPage.js";
import { useIsClient } from "../utils/useIsClient.js";
import "../styles/studio.css";
import "./Resources.css";

// Its own chunk, so its stylesheet stays off the catalog pages.
const NotFound = lazyPage(() => import("./NotFound.jsx"));
const EMPTY_PARAMS = new URLSearchParams();

function Breadcrumbs({ path, page }) {
  return (
    <nav className="page-wrap resource-crumbs" aria-label="Breadcrumb">
      <ol>
        {resourceBreadcrumbs(path, page).map((crumb) => (
          <li key={crumb.path}>
            {crumb.path === path ? (
              <span aria-current="page">{crumb.name}</span>
            ) : (
              <Link to={crumb.path}>{crumb.name}</Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

function ResourceCards({ items, showFeatured = false }) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: Safari drops list semantics for unstyled lists outside nav.
    <ul className="resource-grid" role="list">
      {items.map((tool) => (
        <li className="resource-card" key={tool.id}>
          <p className="studio-mini-label">{categoriesBySlug.get(tool.category).name}</p>
          <h3>
            <Link to={toolPath(tool.slug)}>{tool.name}</Link>
          </h3>
          <p>{tool.description}</p>
          {showFeatured && tool.featured && <p className="resource-tag">Featured</p>}
        </li>
      ))}
    </ul>
  );
}

function CategoryLinks() {
  return (
    <nav aria-labelledby="resource-categories" className="resource-section">
      <h2 id="resource-categories">Browse by category</h2>
      <ul className="resource-grid resource-category-grid">
        {resourceCategories.map(({ slug, name }) => (
          <li key={slug}>
            <Link to={categoryPath(slug)}>{name}</Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function ResourceCollection({ id, heading, items, showFeatured }) {
  return (
    <section className="resource-section" aria-labelledby={id}>
      <h2 id={id}>{heading}</h2>
      <ResourceCards items={items} showFeatured={showFeatured} />
    </section>
  );
}

function Directory() {
  const { key: locationKey } = useLocation();
  const [params, setParams] = useSearchParams();
  // nginx serves the same prerendered HTML for filtered URLs. Apply query state only after
  // hydration so a direct link doesn't replace the HTML or produce a hydration error.
  const isClient = useIsClient();
  const { filters, results, active } = searchResources(isClient ? params : EMPTY_PARAMS);
  // Keep keystrokes urgent, then let the committed location own the query again.
  const [draft, setDraft] = useState(null);
  const query = draft?.locationKey === locationKey ? draft.value : filters.query;
  if (draft && draft.locationKey !== locationKey) setDraft(null);

  const update = (key, value, replace = false) => {
    const next = new URLSearchParams(params);
    if (key !== "q" && query !== filters.query) {
      if (query) next.set("q", query);
      else next.delete("q");
    }
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace });
  };

  const clear = () => {
    if (!query && params.size === 0) return;
    setDraft({ locationKey, value: "" });
    setParams(EMPTY_PARAMS);
  };

  return (
    <div className="page-wrap">
      <section className="resource-section" aria-labelledby="resource-results">
        <h2 id="resource-results">Find a resource</h2>
        <p>
          Combine filters to narrow the list. Share the address in your browser to share these
          results.
        </p>
        <search className="resource-filters" aria-label="Developer resources">
          <label>
            Search resources
            <input
              type="search"
              value={query}
              onChange={(event) => {
                const value = event.target.value;
                setDraft({ locationKey, value });
                update("q", value, true);
              }}
            />
          </label>
          <label>
            Category
            <select
              value={filters.category}
              onChange={(event) => update("category", event.target.value)}
            >
              <option value="">All categories</option>
              {resourceCategories.map(({ slug, name }) => (
                <option key={slug} value={slug}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Topic
            <select value={filters.tag} onChange={(event) => update("tag", event.target.value)}>
              <option value="">All topics</option>
              {resourceTags.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>
          </label>
          <label>
            Sort by
            <select
              value={filters.sort}
              onChange={(event) =>
                update("sort", event.target.value === "name" ? "" : event.target.value)
              }
            >
              <option value="name">Name (A–Z)</option>
              <option value="newest">Newest</option>
              <option value="verified">Recently verified</option>
            </select>
          </label>
        </search>
        <div className="resource-result-line">
          <p role="status" aria-atomic="true">
            {results.length === 0
              ? "No matching resources."
              : `${results.length} ${results.length === 1 ? "resource" : "resources"}`}
          </p>
          <button className="studio-text-link" type="button" onClick={clear}>
            Clear filters
          </button>
        </div>
        {results.length > 0 ? (
          <ResourceCards items={results} showFeatured />
        ) : (
          <p className="resource-empty">Try a shorter search or remove one of the filters.</p>
        )}
      </section>
      <CategoryLinks />
      {!active && (
        <>
          <ResourceCollection
            id="resource-featured"
            heading="Featured resources"
            items={featuredResources}
          />
          <ResourceCollection
            id="resource-recent"
            heading="Recently added"
            items={recentResources}
          />
        </>
      )}
      <aside className="resource-section resource-callout">
        <h2>Need help choosing a stack?</h2>
        <p>We help teams design, build and maintain software.</p>
        <Link className="studio-text-link" to="/#contact" state={{ scrollTo: "contact" }}>
          Talk to DFW Software Consulting
        </Link>
      </aside>
    </div>
  );
}

function Category({ page }) {
  const tools = resourcesByCategory.get(page.slug);
  return (
    <div className="page-wrap">
      <section className="resource-section" aria-labelledby="category-resources">
        <h2 id="category-resources">Resources in this category</h2>
        {tools.length > 0 ? (
          <ResourceCards items={tools} />
        ) : (
          <p>No resources in this category yet.</p>
        )}
        <Link className="studio-text-link" to={RESOURCE_INDEX}>
          Explore the full directory
        </Link>
      </section>
    </div>
  );
}

function Tool({ page }) {
  const related = relatedResources(page);
  const date = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });
  return (
    <div className="page-wrap">
      <section className="resource-section resource-details" aria-labelledby="tool-overview">
        <h2 id="tool-overview">Where to start</h2>
        <p>{page.details}</p>
        <p className="resource-actions">
          <a className="studio-button" href={page.website}>
            Official site <span aria-hidden="true">↗</span>
          </a>
          {page.docs !== page.website && (
            <a className="studio-text-link" href={page.docs}>
              Documentation <span aria-hidden="true">↗</span>
            </a>
          )}
        </p>
        {/* biome-ignore lint/a11y/noRedundantRoles: Safari drops list semantics for unstyled lists outside nav. */}
        <ul className="resource-tag-list" aria-label="Categories" role="list">
          {resourceCategorySlugs(page).map((slug) => (
            <li key={slug}>
              <Link className="resource-tag" to={categoryPath(slug)}>
                {categoriesBySlug.get(slug).name}
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <section className="resource-section resource-details" aria-labelledby="tool-sources">
        <h2 id="tool-sources">Sources</h2>
        {/* biome-ignore lint/a11y/noRedundantRoles: Safari drops list semantics for unstyled lists outside nav. */}
        <ul className="resource-sources" role="list">
          {page.sources.map(({ url, scope }) => (
            <li key={url}>
              <a className="studio-text-link" href={url}>
                {scope}
              </a>
            </li>
          ))}
        </ul>
        <p>
          Listing reviewed:{" "}
          <time dateTime={page.verifiedAt}>{date.format(new Date(page.verifiedAt))}</time>. Check
          the provider’s current terms for pricing, limits and usage rights.
        </p>
      </section>
      {related.length > 0 && (
        <ResourceCollection id="tool-related" heading="Related resources" items={related} />
      )}
    </div>
  );
}

export default function Resources() {
  const { pathname, search } = useLocation();
  const path = pathname.replace(/\/+$/, "");
  const page = resourcePages.get(path);
  const head = (
    <PageHead
      page={resolveResourceMeta(pathname)}
      pathname={pathname}
      buildJsonLd={buildResourceJsonLd}
      filtered={path === RESOURCE_INDEX && Boolean(search)}
    />
  );
  if (!page) {
    return (
      <>
        {head}
        <NotFound />
      </>
    );
  }
  const eyebrow = page.kind === "directory" ? "DFWSC FIELD GUIDE" : "DEVELOPER RESOURCES";
  return (
    <div className="studio resources">
      {head}
      <Breadcrumbs path={path} page={page} />
      <PageHero key={path} eyebrow={eyebrow} title={page.name}>
        {page.description}
      </PageHero>
      {page.kind === "directory" ? (
        <Directory />
      ) : page.kind === "category" ? (
        <Category page={page} />
      ) : (
        <Tool page={page} />
      )}
    </div>
  );
}

/** An unknown slug also needs NotFound before the server's not-found HTML can hydrate. */
Resources.preloadFor = (pathname) =>
  resourcePages.has(pathname.replace(/\/+$/, "")) ? undefined : NotFound.preload();
